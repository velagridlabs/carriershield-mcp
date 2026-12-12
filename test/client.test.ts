import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { type TestContext, test } from "node:test";

import {
  CarrierShieldClient,
  CarrierShieldError,
  ConfigError,
  MAX_RESPONSE_BYTES,
  VERSION,
  loadConfig,
  parseBaseUrl,
} from "../src/client.js";
import { CONFIG, carrierFixture, json, mockFetch } from "./helpers.js";

test("base URL allows https and local http only", () => {
  assert.equal(parseBaseUrl("https://carriershield.velagridlabs.com"), "https://carriershield.velagridlabs.com");
  assert.equal(parseBaseUrl("https://carriershield.velagridlabs.com/"), "https://carriershield.velagridlabs.com");
  assert.equal(parseBaseUrl("https://example.com/proxy/"), "https://example.com/proxy");
  assert.equal(parseBaseUrl("http://127.0.0.1:8000"), "http://127.0.0.1:8000");
  assert.equal(parseBaseUrl("http://localhost:8000"), "http://localhost:8000");
});

test("base URL rejects unsafe values", () => {
  for (const bad of [
    "file:///etc/passwd",
    "ftp://carriershield.velagridlabs.com",
    "javascript:alert(1)",
    "data:text/plain,x",
    "http://evil.com",
    "http://localhost.evil.com",
    "http://127.0.0.1.evil.com",
    "http://localhost@evil.com",
    "http://0.0.0.0",
    "https://user:secret@carriershield.velagridlabs.com",
    "https://carriershield.velagridlabs.com/?x=1",
    "https://carriershield.velagridlabs.com/#x",
    "not a url",
  ]) {
    assert.throws(() => parseBaseUrl(bad), ConfigError, bad);
  }
  assert.throws(
    () => parseBaseUrl("https://user:hunter2@carriershield.velagridlabs.com"),
    (error: Error) => !error.message.includes("hunter2"),
  );
});

test("configuration defaults and timeout bounds", () => {
  assert.deepEqual(loadConfig({}), {
    baseUrl: "https://carriershield.velagridlabs.com",
    apiKey: undefined,
    timeoutMs: 15000,
  });
  const timeout = (value: string) => loadConfig({ CARRIERSHIELD_TIMEOUT_MS: value }).timeoutMs;
  assert.equal(timeout("5000"), 5000);
  assert.equal(timeout("1"), 1000);
  assert.equal(timeout("999999"), 60000);
  assert.equal(timeout("abc"), 15000);
  assert.equal(timeout("-5"), 15000);
});

test("a malformed API key is rejected without being echoed", () => {
  assert.throws(
    () => loadConfig({ CARRIERSHIELD_API_KEY: "sekret\nX-Evil: 1" }),
    (error: Error) => error instanceof ConfigError && !error.message.includes("sekret"),
  );
});

test("API key is sent as X-API-Key and never appears in errors", async () => {
  const { impl, calls } = mockFetch(() => json({ detail: "denied" }, 403));
  const config = loadConfig({ CARRIERSHIELD_API_KEY: "cs_test_key" });
  await assert.rejects(
    new CarrierShieldClient(config, impl).getCarrier("1"),
    (error: Error) => !error.message.includes("cs_test_key"),
  );
  assert.equal((calls[0]?.init.headers as Record<string, string>)["X-API-Key"], "cs_test_key");
});

async function failure(response: () => Response | Promise<Response>): Promise<CarrierShieldError> {
  const client = new CarrierShieldClient(CONFIG, mockFetch(response).impl);
  try {
    await client.getCarrier("264184");
  } catch (error) {
    assert.ok(error instanceof CarrierShieldError);
    return error;
  }
  return assert.fail("expected the request to fail");
}

test("maps 400 and 422 validation errors", async () => {
  const bad = await failure(() => json({ detail: "Bad digits." }, 400));
  assert.equal(bad.kind, "validation");
  assert.ok(bad.message.includes("Bad digits."));

  const list = await failure(() => json({ detail: [{ msg: "Field required" }] }, 422));
  assert.equal(list.kind, "validation");
  assert.ok(list.message.includes("Field required"));
});

test("maps 404 to carrier not found", async () => {
  const error = await failure(() => json({ detail: "missing" }, 404));
  assert.equal(error.kind, "not_found");
  assert.equal(error.message, "USDOT 264184 was not found in FMCSA public records.");
});

test("a 404 outside carrier lookup points at the base URL", async () => {
  const client = new CarrierShieldClient(CONFIG, mockFetch(() => json({}, 404)).impl);
  await assert.rejects(client.search("acme"), /CARRIERSHIELD_BASE_URL/);
});

test("maps 429 and passes on Retry-After", async () => {
  const error = await failure(() => json({}, 429, { "retry-after": "42" }));
  assert.equal(error.kind, "rate_limited");
  assert.equal(error.retryAfterSeconds, 42);
  assert.ok(error.message.includes("Wait 42 second(s)"));

  const without = await failure(() => json({}, 429));
  assert.ok(without.message.includes("about a minute"));

  const date = new Date(Date.now() + 30_000).toUTCString();
  const dated = await failure(() => json({}, 429, { "retry-after": date }));
  assert.ok(dated.retryAfterSeconds !== undefined && dated.retryAfterSeconds <= 31);
});

test("maps 503 and other 5xx to an upstream outage", async () => {
  for (const status of [500, 502, 503]) {
    const error = await failure(() => json({ detail: "down" }, status));
    assert.equal(error.kind, "upstream");
    assert.equal(error.status, status);
    assert.ok(error.message.includes("temporarily unavailable"));
  }
});

test("does not follow redirects", async () => {
  const error = await failure(
    () => new Response(null, { status: 302, headers: { location: "https://evil.com" } }),
  );
  assert.equal(error.kind, "upstream");
  assert.equal(error.status, 302);
});

test("rejects invalid JSON and unexpected shapes", async () => {
  const html = await failure(() => new Response("<html>challenge</html>", { status: 200 }));
  assert.equal(html.kind, "invalid_response");
  assert.equal((await failure(() => json({ hello: "world" }))).kind, "invalid_response");
  assert.equal((await failure(() => json(null))).kind, "invalid_response");
});

test("rejects oversized responses, declared or streamed", async () => {
  const declared = await failure(
    () => new Response("{}", { headers: { "content-length": String(MAX_RESPONSE_BYTES + 1) } }),
  );
  assert.ok(declared.message.includes("size limit"));

  const streamed = await failure(() => new Response(new Uint8Array(MAX_RESPONSE_BYTES + 1)));
  assert.ok(streamed.message.includes("size limit"));
});

test("maps network failures", async () => {
  const error = await failure(async () => {
    throw new TypeError("fetch failed");
  });
  assert.equal(error.kind, "network");
});

/** Local server, so real fetch and AbortSignal behaviour is exercised offline. */
async function localServer(t: TestContext, handler: RequestListener): Promise<string> {
  const server = createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

test("times out when headers never arrive", async (t) => {
  const baseUrl = await localServer(t, () => {});
  const client = new CarrierShieldClient({ baseUrl, timeoutMs: 100 });
  await assert.rejects(client.getCarrier("1"), { kind: "timeout" });
});

test("times out when the body stalls", async (t) => {
  const baseUrl = await localServer(t, (_request, response) => {
    response.writeHead(200, { "content-type": "application/json" });
    response.write('{"carrier":');
  });
  const client = new CarrierShieldClient({ baseUrl, timeoutMs: 200 });
  await assert.rejects(client.getCarrier("1"), { kind: "timeout" });
});

test("works end to end over real fetch against a local server", async (t) => {
  const baseUrl = await localServer(t, (request, response) => {
    assert.equal(request.url, "/api/v1/carrier/264184");
    response.end(JSON.stringify(carrierFixture()));
  });
  const client = new CarrierShieldClient({ baseUrl, timeoutMs: 2000 });
  assert.equal((await client.getCarrier("264184")).carrier.dot_number, "264184");
});

test("release metadata agrees across package.json, server.json, Dockerfile and README", () => {
  const read = (name: string) => readFileSync(new URL(`../../${name}`, import.meta.url), "utf8");
  const pkg = JSON.parse(read("package.json"));
  const manifest = JSON.parse(read("server.json"));
  const image = `ghcr.io/velagridlabs/${pkg.name}`;
  assert.equal(pkg.version, VERSION);
  assert.equal(JSON.parse(read("package-lock.json")).version, VERSION);
  assert.equal(manifest.version, VERSION);
  assert.equal(manifest.name, pkg.mcpName);

  // The registry rejects OCI packages that carry a separate version or registryBaseUrl.
  const [oci] = manifest.packages;
  assert.equal(oci.registryType, "oci");
  assert.equal(oci.identifier, `${image}:${VERSION}`);
  assert.equal(oci.version, undefined);
  assert.equal(oci.registryBaseUrl, undefined);

  const label = /io\.modelcontextprotocol\.server\.name="([^"]+)"/.exec(read("Dockerfile"));
  assert.equal(label?.[1], manifest.name);

  const documented = read("README.md").match(new RegExp(`${image}:[\\w.-]+`, "g")) ?? [];
  assert.ok(documented.length > 0, "README documents the image");
  assert.deepEqual([...new Set(documented)], [`${image}:${VERSION}`]);
});
