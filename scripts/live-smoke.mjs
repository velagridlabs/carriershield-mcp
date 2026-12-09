// Live end-to-end check: spawns the built server and talks to it over real MCP stdio.
// Run with `npm run test:live`. Not part of `npm test`, because it needs the network.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

// The transport passes only a safe default environment, so forward our settings explicitly.
const env = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => key.startsWith("CARRIERSHIELD_")),
);
const entry = fileURLToPath(new URL("../dist/index.js", import.meta.url));
const client = new Client({ name: "live-smoke", version: "1.0.0" });

const firstLines = (text, n) => text.split("\n").slice(0, n).join("\n");

async function call(name, args) {
  const result = await client.callTool({ name, arguments: args });
  console.log(`\n=== ${name} ${JSON.stringify(args)}`);
  console.log(firstLines(result.content[0].text, 14));
  assert.ok(!result.isError, `${name} failed: ${result.content[0].text}`);
  return result.structuredContent;
}

try {
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [entry],
      env: { ...env, PATH: process.env.PATH ?? "" },
    }),
  );
  console.log("server:", JSON.stringify(client.getServerVersion()));

  const { tools } = await client.listTools();
  console.log("\n=== listTools");
  for (const tool of tools) {
    console.log(tool.name, JSON.stringify(tool.inputSchema));
    assert.equal(tool.inputSchema.type, "object");
  }
  assert.deepEqual(tools.map((tool) => tool.name).sort(), [
    "batch_screen_usdots",
    "search_fmcsa_carriers",
    "verify_usdot",
  ]);

  const carrier = await call("verify_usdot", { dot_number: "264184" });
  assert.equal(carrier.carrier.dot_number, "264184");
  assert.match(carrier.carrier.legal_name, /SCHNEIDER NATIONAL/);

  const search = await call("search_fmcsa_carriers", { query: "SCHNEIDER", state: "WI", limit: 3 });
  assert.ok(search.results.length >= 1 && search.results.length <= 3);
  assert.ok(search.results.every((item) => item.phy_state === "WI"));

  const batch = await call("batch_screen_usdots", { dot_numbers: ["264184", "999999999"] });
  assert.equal(batch.found, 1);
  assert.deepEqual(batch.not_found, ["999999999"]);

  console.log("\nLIVE SMOKE TEST PASSED");
} finally {
  await client.close();
}
