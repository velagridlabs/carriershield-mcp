/** MCP server definition: three read-only tools over the CarrierShield API. */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

import { CarrierShieldClient, CarrierShieldError, VERSION } from "./client.js";
import { type Formatted, formatBatch, formatCarrier, formatSearch } from "./formatters.js";
import {
  MAX_BATCH_SIZE,
  MAX_QUERY_LENGTH,
  MAX_SEARCH_LIMIT,
  MIN_QUERY_LENGTH,
  MIN_SEARCH_LIMIT,
  ValidationError,
  normalizeLimit,
  normalizeSearchQuery,
  normalizeState,
  normalizeUsdot,
  normalizeUsdotBatch,
} from "./validation.js";

const ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
};

const usdot = z.string().min(1).max(32);

async function runTool(produce: () => Promise<Formatted>): Promise<CallToolResult> {
  try {
    const { summary, data } = await produce();
    return {
      content: [
        { type: "text", text: summary },
        { type: "text", text: JSON.stringify(data) },
      ],
      structuredContent: data,
    };
  } catch (error) {
    let message: string;
    if (error instanceof ValidationError || error instanceof CarrierShieldError) {
      message = error.message;
    } else {
      // stdout carries the MCP protocol, so diagnostics go to stderr.
      console.error("carriershield-mcp: unexpected tool error:", error);
      message = "Unexpected error while handling the CarrierShield request.";
    }
    return { isError: true, content: [{ type: "text", text: message }] };
  }
}

export function createServer(client: CarrierShieldClient): McpServer {
  const server = new McpServer({ name: "carriershield-mcp", version: VERSION });

  server.registerTool(
    "verify_usdot",
    {
      title: "Verify USDOT number",
      description:
        "Verify one motor carrier by USDOT number against public FMCSA data. Returns legal/DBA " +
        "name, operating status, fleet size, a 0-100 CarrierShield risk score with its factors, " +
        "and a report link. Use before tendering freight to a carrier. Does not verify insurance " +
        "certificates.",
      inputSchema: {
        dot_number: usdot.describe("USDOT number, digits only (1-9 digits), e.g. \"264184\""),
      },
      annotations: ANNOTATIONS,
    },
    ({ dot_number }) =>
      runTool(async () => formatCarrier(await client.getCarrier(normalizeUsdot(dot_number)))),
  );

  server.registerTool(
    "search_fmcsa_carriers",
    {
      title: "Search FMCSA carriers",
      description:
        "Find motor carriers by company name (legal or DBA) or USDOT number, optionally within " +
        "one state. Returns matches with USDOT, status, location, fleet size and risk score. " +
        "Use when you do not know the USDOT number.",
      inputSchema: {
        query: z
          .string()
          .min(MIN_QUERY_LENGTH)
          .max(MAX_QUERY_LENGTH)
          .describe("Company name prefix or USDOT number, e.g. \"SCHNEIDER\""),
        state: z
          .string()
          .min(2)
          .max(2)
          .optional()
          .describe("2-letter US/CA/MX state or province code, e.g. \"WI\""),
        limit: z
          .number()
          .int()
          .min(MIN_SEARCH_LIMIT)
          .max(MAX_SEARCH_LIMIT)
          .optional()
          .describe("Maximum results (default 20)"),
      },
      annotations: ANNOTATIONS,
    },
    ({ query, state, limit }) =>
      runTool(async () =>
        formatSearch(
          await client.search(
            normalizeSearchQuery(query),
            normalizeState(state),
            normalizeLimit(limit),
          ),
        ),
      ),
  );

  server.registerTool(
    "batch_screen_usdots",
    {
      title: "Batch screen USDOT numbers",
      description:
        `Screen up to ${MAX_BATCH_SIZE} USDOT numbers in one call. Returns each carrier's risk ` +
        "score, status and flags (highest risk first) and lists numbers not found in FMCSA records.",
      inputSchema: {
        dot_numbers: z
          .array(usdot)
          .min(1)
          .max(MAX_BATCH_SIZE)
          .describe("USDOT numbers, digits only; duplicates are removed"),
      },
      annotations: ANNOTATIONS,
    },
    ({ dot_numbers }) =>
      runTool(async () => formatBatch(await client.batch(normalizeUsdotBatch(dot_numbers)))),
  );

  return server;
}
