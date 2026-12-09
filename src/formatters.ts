/**
 * Turns API responses into a short Markdown summary plus structured data.
 * The structured data is the API response unchanged, with `report_url` added.
 */
import type { BatchResponse, CarrierResponse, SearchResponse } from "./client.js";

const REPORT_BASE_URL = "https://carriershield.velagridlabs.com/carrier/";
const MAX_FIELD_LENGTH = 300;
const MAX_DISCLAIMER_LENGTH = 1000;
const MAX_TOP_FACTORS = 5;
const KNOWN_CARRIER_KEYS = new Set(["carrier", "risk", "cached", "stale", "fetched_at", "source"]);

export interface Formatted {
  summary: string;
  data: Record<string, unknown>;
}

/**
 * Registry fields are filed by the carriers themselves. Flatten them to one line and
 * escape Markdown so a name cannot pose as a heading, link, or extra instruction block.
 */
function clean(value: unknown, maxLength = MAX_FIELD_LENGTH): string {
  return String(value ?? "")
    .replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength)
    .replace(/[\\`*_[\]<>|#]/g, "\\$&");
}

function count(value: unknown): string {
  return typeof value === "number" ? value.toLocaleString("en-US") : "unknown";
}

function reportUrl(dotNumber: unknown): string | undefined {
  return typeof dotNumber === "string" && /^[0-9]{1,9}$/.test(dotNumber)
    ? REPORT_BASE_URL + dotNumber
    : undefined;
}

function location(city: unknown, state: unknown): string {
  return [city, state].map((value) => clean(value)).filter(Boolean).join(", ") || "unknown";
}

function withReportUrl(item: CarrierResponse): Record<string, unknown> {
  return { report_url: reportUrl(item.carrier.dot_number), ...item };
}

function elevatedFactors(item: CarrierResponse) {
  return (item.risk.factors ?? [])
    .filter((factor) => factor.points > 0)
    .sort((a, b) => b.points - a.points);
}

export function formatCarrier(response: CarrierResponse): Formatted {
  const { carrier, risk } = response;
  const url = reportUrl(carrier.dot_number);
  const factors = elevatedFactors(response);
  const positives = (risk.factors ?? []).filter((factor) => factor.points < 0);
  const supplemental = Object.keys(response).filter(
    (key) => !KNOWN_CARRIER_KEYS.has(key) && response[key] != null,
  );

  const lines = [
    `## ${clean(carrier.legal_name)} (USDOT ${clean(carrier.dot_number)})`,
    `**Risk: ${clean(risk.level)} (${risk.score}/100)**. ${clean(risk.summary)}`,
    "",
    `- DBA: ${clean(carrier.dba_name) || "none listed"}`,
    `- Status: ${clean(carrier.status_label) || "unknown"}`,
    `- Fleet: ${count(carrier.power_units)} power units, ${count(carrier.total_drivers)} drivers`,
    `- Location: ${location(carrier.phy_city, carrier.phy_state)}`,
    `- Operation: ${clean(carrier.carrier_operation_label) || "unknown"}`,
    `- Docket: ${clean(carrier.docket_number) || "none listed"}` +
      (carrier.docket_status_code ? ` (status ${clean(carrier.docket_status_code)})` : ""),
    `- Safety rating: ${clean(carrier.safety_rating_label) || "not rated"}`,
    `- Registered: ${clean(carrier.add_date) || "unknown"}; last MCS-150: ${clean(carrier.mcs150_date) || "unknown"}`,
  ];
  if (carrier.prior_revoke_flag) lines.push("- Prior revocation flag: YES");

  lines.push("", "Top risk factors:");
  if (factors.length === 0) lines.push("- None flagged");
  for (const factor of factors.slice(0, MAX_TOP_FACTORS)) {
    lines.push(
      `- [${clean(factor.severity)} +${factor.points}] ${clean(factor.label)}: ${clean(factor.detail)}`,
    );
  }
  if (positives.length > 0) {
    lines.push(`Positive signals: ${positives.map((factor) => clean(factor.label)).join("; ")}`);
  }
  if (supplemental.length > 0) {
    lines.push("", `Additional data in the JSON: ${supplemental.map((value) => clean(value)).join(", ")}`);
  }

  lines.push("");
  if (response.stale) {
    lines.push("WARNING: stale cached record; the live FMCSA source was unavailable.");
  }
  if (url) lines.push(`Report: ${url}`);
  lines.push(
    `Source: ${clean(response.source) || "CarrierShield"}` +
      (response.fetched_at ? `, fetched ${clean(response.fetched_at)}` : ""),
  );
  if (risk.disclaimer) lines.push(`Disclaimer: ${clean(risk.disclaimer, MAX_DISCLAIMER_LENGTH)}`);

  return { summary: lines.join("\n"), data: withReportUrl(response) };
}

export function formatSearch(response: SearchResponse): Formatted {
  const { results } = response;
  const scope = response.state ? ` in ${clean(response.state)}` : "";
  const lines = [`## ${results.length} carrier(s) matching "${clean(response.query)}"${scope}`];

  if (results.length === 0) {
    lines.push("No matches. Try a shorter name prefix, drop the state filter, or use the USDOT number.");
  }
  results.forEach((item, index) => {
    const url = reportUrl(item.dot_number);
    const dba = item.dba_name ? ` (DBA ${clean(item.dba_name)})` : "";
    lines.push(
      `${index + 1}. **${clean(item.legal_name)}**${dba}, USDOT ${clean(item.dot_number)}`,
      `   ${clean(item.status_label) || "unknown status"} | risk ${clean(item.risk_level)} (${item.risk_score}/100) | ` +
        `${count(item.power_units)} power units, ${count(item.total_drivers)} drivers | ` +
        location(item.phy_city, item.phy_state),
    );
    if (url) lines.push(`   ${url}`);
  });
  if (results.length > 0) {
    lines.push("", "Run verify_usdot on a USDOT number for the full profile and risk factors.");
  }
  if (response.disclaimer) lines.push(`Disclaimer: ${clean(response.disclaimer, MAX_DISCLAIMER_LENGTH)}`);

  return {
    summary: lines.join("\n"),
    data: {
      ...response,
      results: results.map((item) => ({ report_url: reportUrl(item.dot_number), ...item })),
    },
  };
}

export function formatBatch(response: BatchResponse): Formatted {
  const lines = [
    `## Batch screen: ${response.found} found, ${response.not_found.length} not found ` +
      `(${response.requested} requested)`,
  ];

  if (response.results.length > 0) {
    lines.push("", "Highest risk first:");
  }
  for (const item of [...response.results].sort((a, b) => b.risk.score - a.risk.score)) {
    const { carrier, risk } = item;
    const url = reportUrl(carrier.dot_number);
    const dba = carrier.dba_name ? ` (DBA ${clean(carrier.dba_name)})` : "";
    const top = elevatedFactors(item)
      .slice(0, 3)
      .map((factor) => clean(factor.label));
    lines.push(
      `- **${clean(risk.level)} (${risk.score}/100)** ${clean(carrier.legal_name)}${dba}, USDOT ${clean(carrier.dot_number)}`,
      `  ${clean(carrier.status_label) || "unknown status"} | ${count(carrier.power_units)} power units, ` +
        `${count(carrier.total_drivers)} drivers | flags: ${top.join("; ") || "none"}` +
        (item.stale ? " | STALE cached record" : ""),
    );
    if (url) lines.push(`  ${url}`);
  }
  if (response.not_found.length > 0) {
    lines.push(
      "",
      `Not found in FMCSA public records: ${response.not_found.map((value) => clean(value)).join(", ")}. ` +
        "Confirm these numbers before tendering freight.",
    );
  }
  if (response.disclaimer) lines.push("", `Disclaimer: ${clean(response.disclaimer, MAX_DISCLAIMER_LENGTH)}`);

  return {
    summary: lines.join("\n"),
    data: { ...response, results: response.results.map(withReportUrl) },
  };
}
