// Checks a built image the way an MCP client uses it: `docker run -i --rm <image>`.
// Usage: node scripts/docker-smoke.mjs <image> [--live]
// --live adds one real tool call against the hosted API. No npm install needed.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";

const TOOLS = ["batch_screen_usdots", "search_fmcsa_carriers", "verify_usdot"];
const INVALID_CALL = { name: "verify_usdot", arguments: { dot_number: "not-a-number" } };
const LIVE_CALL = { name: "verify_usdot", arguments: { dot_number: "264184" } };
const TIMEOUT_MS = 60_000;

const [image, flag] = process.argv.slice(2);
if (!image || (flag !== undefined && flag !== "--live")) {
  console.error("usage: node scripts/docker-smoke.mjs <image> [--live]");
  process.exit(2);
}

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const docker = (...args) => execFileSync("docker", args, { encoding: "utf8" }).trim();

const label = docker(
  "inspect",
  "--format",
  '{{index .Config.Labels "io.modelcontextprotocol.server.name"}}',
  image,
);
assert.equal(label, pkg.mcpName, "registry ownership label must match mcpName");

const containerName = `mcp-smoke-${process.pid}-${Date.now()}`;
const child = spawn("docker", ["run", "-i", "--rm", "--name", containerName, image], {
  stdio: ["pipe", "pipe", "inherit"],
});
const closed = once(child, "close");
const timer = setTimeout(() => {
  console.error(`timed out after ${TIMEOUT_MS} ms`);
  try {
    docker("rm", "-f", containerName);
  } catch {
    // The container is already gone.
  }
  process.exit(1);
}, TIMEOUT_MS);

// Every stdout line has to be a JSON-RPC message; anything else breaks real clients.
const pending = new Map();
createInterface({ input: child.stdout }).on("line", (line) => {
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    assert.fail(`non-protocol output on stdout: ${line}`);
  }
  assert.equal(message.jsonrpc, "2.0", `not a JSON-RPC message: ${line}`);
  pending.get(message.id)?.(message);
  pending.delete(message.id);
});

let nextId = 1;
const send = (message) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
const exitedEarly = closed.then(([code]) => {
  throw new Error(`container exited early with code ${code}`);
});
exitedEarly.catch(() => {}); // Also settles on the normal exit at the end.

async function request(method, params) {
  const id = nextId++;
  const reply = new Promise((resolve) => pending.set(id, resolve));
  send({ id, method, params });
  const message = await Promise.race([reply, exitedEarly]);
  assert.ok(!message.error, `${method} failed: ${JSON.stringify(message.error)}`);
  return message.result;
}

const init = await request("initialize", {
  protocolVersion: "2025-06-18",
  capabilities: {},
  clientInfo: { name: "docker-smoke", version: pkg.version },
});
assert.equal(init.serverInfo.name, pkg.name);
assert.equal(init.serverInfo.version, pkg.version);
send({ method: "notifications/initialized" });
console.log("initialize:", JSON.stringify(init.serverInfo));

const uid = docker("exec", containerName, "sh", "-c", "awk '/^Uid:/{print $2}' /proc/1/status");
assert.match(uid, /^[1-9]\d*$/, `server process must not run as root (uid ${uid})`);
console.log("server process uid:", uid);

const { tools } = await request("tools/list", {});
assert.deepEqual(tools.map((tool) => tool.name).sort(), TOOLS);
console.log("tools/list:", TOOLS.join(", "));

const rejected = await request("tools/call", INVALID_CALL);
assert.equal(rejected.isError, true);
console.log("tools/call (invalid input):", rejected.content[0].text);

if (flag === "--live") {
  const result = await request("tools/call", LIVE_CALL);
  assert.ok(!result.isError, `live call failed: ${result.content[0].text}`);
  console.log("tools/call (live):", result.content[0].text.split("\n").slice(0, 2).join(" | "));
}

child.stdin.end();
const [code] = await closed;
clearTimeout(timer);
assert.equal(code, 0, "container must exit cleanly when stdin closes");
console.log("exited 0 after stdin closed");
console.log("DOCKER SMOKE TEST PASSED");
