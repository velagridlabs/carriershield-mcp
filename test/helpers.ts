import type { TestContext } from "node:test";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

import { CarrierShieldClient, type ClientConfig } from "../src/client.js";
import { createServer } from "../src/server.js";

export const CONFIG: ClientConfig = { baseUrl: "https://carriershield.velagridlabs.com", timeoutMs: 5000 };

export interface Call {
  url: string;
  init: RequestInit;
}

/** A fetch replacement that records every call and never touches the network. */
export function mockFetch(respond: (call: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const impl = (async (input: unknown, init: RequestInit = {}) => {
    const call = { url: String(input), init };
    calls.push(call);
    return respond(call);
  }) as typeof fetch;
  return { impl, calls };
}

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

/** Connects a real MCP client to the server in memory. */
export async function connect(t: TestContext, impl: typeof fetch) {
  const server = createServer(new CarrierShieldClient(CONFIG, impl));
  const client = new Client({ name: "test", version: "0.0.0" });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  await client.connect(clientSide);
  t.after(() => client.close());

  const call = async (name: string, args: Record<string, unknown>) => {
    const result = (await client.callTool({ name, arguments: args })) as CallToolResult;
    const text = result.content.map((block) => (block.type === "text" ? block.text : ""));
    return { ...result, text };
  };
  return { client, call };
}

export function carrierFixture(overrides: Record<string, unknown> = {}) {
  return {
    carrier: {
      dot_number: "264184",
      legal_name: "SCHNEIDER NATIONAL CARRIERS INC",
      dba_name: null,
      status_code: "A",
      status_label: "Active",
      carrier_operation_label: "Interstate",
      docket_number: "MC-133655",
      docket_status_code: "A",
      phy_city: "GREEN BAY",
      phy_state: "WI",
      power_units: 9866,
      total_drivers: 11335,
      add_date: "1985-08-30",
      mcs150_date: "2026-01-30",
      safety_rating_label: "Satisfactory",
      prior_revoke_flag: false,
    },
    risk: {
      score: 0,
      level: "LOW",
      summary: "No elevated flags.",
      factors: [
        {
          code: "ESTABLISHED_AUTHORITY",
          severity: "positive",
          points: -8,
          label: "Established Operating History",
          detail: "41+ years.",
        },
      ],
      disclaimer: "Verification aid only.",
    },
    cached: true,
    stale: false,
    fetched_at: "2026-12-08T15:28:27+00:00",
    source: "US DOT / FMCSA (data.transportation.gov)",
    ...overrides,
  };
}

export function riskyFixture() {
  const base = carrierFixture();
  return {
    ...base,
    carrier: { ...base.carrier, dot_number: "184013", legal_name: "RISKY HAULING LLC" },
    risk: {
      score: 67,
      level: "HIGH",
      summary: "Elevated risk.",
      factors: [
        { code: "MISSING_MCS150", severity: "moderate", points: 12, label: "Missing MCS-150", detail: "d" },
        { code: "INACTIVE_STATUS", severity: "critical", points: 45, label: "Inactive Status", detail: "d" },
      ],
      disclaimer: "Verification aid only.",
    },
  };
}
