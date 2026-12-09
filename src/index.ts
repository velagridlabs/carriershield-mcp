#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { CarrierShieldClient, ConfigError, loadConfig } from "./client.js";
import { createServer } from "./server.js";

async function main(): Promise<void> {
  const server = createServer(new CarrierShieldClient(loadConfig()));
  await server.connect(new StdioServerTransport());
}

main().catch((error: unknown) => {
  console.error(
    "carriershield-mcp failed to start:",
    error instanceof ConfigError ? error.message : error,
  );
  process.exit(1);
});
