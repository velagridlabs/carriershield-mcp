#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { CarrierShieldClient, ConfigError, loadConfig } from "./client.js";
import { createServer } from "./server.js";

// As PID 1 in a container, Node gets no default signal handling, so `docker stop` would hang.
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => process.exit(0));
}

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
