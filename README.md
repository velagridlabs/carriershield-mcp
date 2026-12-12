# carriershield-mcp

[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-velagridlabs-carriershield-mcp-62355685/badge.svg)](https://www.tensorblock.co/mcp/servers/github-velagridlabs-carriershield-mcp-62355685)

[![carriershield-mcp MCP server](https://glama.ai/mcp/servers/velagridlabs/carriershield-mcp/badges/score.svg)](https://glama.ai/mcp/servers/velagridlabs/carriershield-mcp)

> **Public Beta:** Verify critical outputs independently while active hardening is underway.

Official open-source MCP server for CarrierShield by VelaGrid Labs (`https://carriershield.velagridlabs.com`).

Connect Claude, Cursor, and autonomous logistics workflows to CarrierShield's hosted U.S. DOT / FMCSA verification and deterministic 0–100 double-brokering risk engine in 30 seconds: verify a USDOT number, search by company name, and batch-screen up to 20 carriers at once. Grounded in authoritative federal FMCSA compliance registries for auditable verdicts with zero LLM hallucinations and zero infrastructure to maintain. All three tools are read-only.

CarrierShield scores are an automated aid built from public FMCSA registration records. They are
not legal advice or insurance verification. Verify operating authority and the Certificate of
Insurance directly before tendering freight.

## Quickstart

The `npx` snippets install straight from GitHub and require Node.js 20 or newer. To run without
Node.js, use the [Docker image](#docker).

### Claude Code

```bash
claude mcp add carriershield -- npx -y github:velagridlabs/carriershield-mcp
```

### Claude Desktop

Add this to `claude_desktop_config.json` (Settings > Developer > Edit Config), then restart:

```json
{
  "mcpServers": {
    "carriershield": {
      "command": "npx",
      "args": ["-y", "github:velagridlabs/carriershield-mcp"]
    }
  }
}
```

### Cursor

Add this to `~/.cursor/mcp.json` (or `.cursor/mcp.json` in a project):

```json
{
  "mcpServers": {
    "carriershield": {
      "command": "npx",
      "args": ["-y", "github:velagridlabs/carriershield-mcp"]
    }
  }
}
```

### From a local clone

```bash
git clone https://github.com/velagridlabs/carriershield-mcp.git
cd carriershield-mcp
npm install
npm run build
```

Then use `"command": "node"` with `"args": ["/absolute/path/to/carriershield-mcp/dist/index.js"]`.

### Docker

The image is published to the GitHub Container Registry and runs the server as a non-root user.

```bash
claude mcp add carriershield -- docker run -i --rm ghcr.io/velagridlabs/carriershield-mcp:1.0.0
```

For Claude Desktop and Cursor:

```json
{
  "mcpServers": {
    "carriershield": {
      "command": "docker",
      "args": ["run", "-i", "--rm", "ghcr.io/velagridlabs/carriershield-mcp:1.0.0"]
    }
  }
}
```

To set a [configuration variable](#configuration), add `"-e", "NAME=value"` before the image name.

## Tools

Each successful call returns a Markdown summary, the same data as JSON text, and
`structuredContent`. The data is the API response as received, plus a `report_url` for each
carrier. Fields the API adds later (for example insurance, revocations or crashes) are passed
through unchanged. Failures return `isError: true` with a plain message.

### `verify_usdot`

| Parameter    | Type   | Required | Rules |
| ------------ | ------ | -------- | ----- |
| `dot_number` | string | yes      | 1-9 digits, not zero. Leading zeros and surrounding spaces are removed. |

`{ "dot_number": "184013" }` returned (shortened; live data changes):

```text
## SCHNEIDER LOGISTICS INC (USDOT 184013)
**Risk: HIGH (67/100)**. Elevated compliance or double-brokering risk. Require manual authority, identity, and insurance verification.

- DBA: none listed
- Status: Inactive
- Fleet: 58 power units, 55 drivers
- Location: GREEN BAY, WI
...

Top risk factors:
- [critical +45] Inactive FMCSA Operating Status: ...
- [moderate +12] Missing MCS-150 Biennial Filing Date: ...
- [moderate +10] Physical Address or Contact Phone Anomaly: ...

Report: https://carriershield.velagridlabs.com/carrier/184013
```

JSON shape (shortened):

```json
{
  "report_url": "https://carriershield.velagridlabs.com/carrier/184013",
  "carrier": { "dot_number": "184013", "legal_name": "SCHNEIDER LOGISTICS INC", "status_label": "Inactive", "power_units": 58 },
  "risk": { "score": 67, "level": "HIGH", "summary": "...", "factors": [], "disclaimer": "..." },
  "cached": true,
  "stale": false,
  "fetched_at": "2026-12-08T21:06:35.439104+00:00",
  "source": "US DOT / FMCSA (data.transportation.gov)"
}
```

### `search_fmcsa_carriers`

| Parameter | Type    | Required | Rules |
| --------- | ------- | -------- | ----- |
| `query`   | string  | yes      | 2-80 characters: letters, digits, spaces and `& . , - / '`. A name prefix or a USDOT number. |
| `state`   | string  | no       | 2-letter US, Canadian or Mexican state/province code. |
| `limit`   | integer | no       | 1-50 (the API default is 20). |

`{ "query": "SCHNEIDER", "state": "WI", "limit": 3 }` returned:

```text
## 3 carrier(s) matching "SCHNEIDER" in WI
1. **SCHNEIDER LOGISTICS INC**, USDOT 184013
   Inactive | risk HIGH (67/100) | 58 power units, 55 drivers | GREEN BAY, WI
   https://carriershield.velagridlabs.com/carrier/184013
2. **SCHNEIDER NATIONAL CARRIERS INC**, USDOT 264184
   Active | risk LOW (0/100) | 9,866 power units, 11,335 drivers | GREEN BAY, WI
   https://carriershield.velagridlabs.com/carrier/264184
3. **SCHNEIDER AUTO SALES & PARTS INC**, USDOT 860309
   Active | risk LOW (4/100) | 1 power units, 1 drivers | KENOSHA, WI
   https://carriershield.velagridlabs.com/carrier/860309
```

### `batch_screen_usdots`

| Parameter     | Type     | Required | Rules |
| ------------- | -------- | -------- | ----- |
| `dot_numbers` | string[] | yes      | 1-20 USDOT numbers. Duplicates are removed. |

`{ "dot_numbers": ["264184", "999999999"] }` returned:

```text
## Batch screen: 1 found, 1 not found (2 requested)

Highest risk first:
- **LOW (0/100)** SCHNEIDER NATIONAL CARRIERS INC, USDOT 264184
  Active | 9,866 power units, 11,335 drivers | flags: none
  https://carriershield.velagridlabs.com/carrier/264184

Not found in FMCSA public records: 999999999. Confirm these numbers before tendering freight.
```

## Configuration

All variables are optional.

| Variable                   | Default             | Meaning |
| -------------------------- | ------------------- | ------- |
| `CARRIERSHIELD_BASE_URL`   | `https://carriershield.velagridlabs.com` | API origin. Must be `https://`; `http://` is accepted only for `localhost` and `127.0.0.1`. |
| `CARRIERSHIELD_API_KEY`    | unset               | Sent as `X-API-Key` and never logged. The public API does not require a key today. |
| `CARRIERSHIELD_TIMEOUT_MS` | `15000`             | Request timeout, clamped to 1000-60000. |

Your queries (USDOT numbers, company names, state filters) are sent to the configured API.

## Rate limits

The API limits requests per client IP, with a tighter limit for batch screening. When you hit it,
the tool returns an error that includes the `Retry-After` wait. This server does not retry on its
own. To check many carriers, use `batch_screen_usdots` instead of repeated single lookups.

## Development

```bash
npm install        # also builds dist/
npm run typecheck
npm test           # offline unit tests
npm run test:live  # builds, then drives the server over MCP stdio against the live API
npm run test:docker  # builds the image and checks it over `docker run -i`
```

## Glama MCP Directory

You can inspect `carriershield-mcp` on [Glama](https://glama.ai/mcp/servers/velagridlabs/carriershield-mcp) before installing to:

- Browse the server's tools (`verify_usdot`, `search_fmcsa_carriers`, `batch_screen_usdots`) and view its quality score
- Test the server online with [Glama MCP Inspector](https://glama.ai/mcp/inspector)

## Links

- CarrierShield: <https://carriershield.velagridlabs.com>
- REST API docs: <https://carriershield.velagridlabs.com/docs>
- Glama listing: <https://glama.ai/mcp/servers/velagridlabs/carriershield-mcp>

## License

MIT, VelaGrid Labs. See [LICENSE](LICENSE).
