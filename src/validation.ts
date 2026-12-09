/**
 * Input validators. Every pattern here is anchored with no nested quantifiers, and raw
 * input length is capped before any pattern runs, so none of them can backtrack badly.
 * The rules mirror the CarrierShield API so bad input fails before a request is made.
 */

export const MAX_BATCH_SIZE = 20;
export const MIN_QUERY_LENGTH = 2;
export const MAX_QUERY_LENGTH = 80;
export const MIN_SEARCH_LIMIT = 1;
export const MAX_SEARCH_LIMIT = 50;

const MAX_RAW_INPUT_LENGTH = 200;
const DOT_RE = /^[0-9]{1,9}$/;
const STATE_SHAPE_RE = /^[A-Za-z]{2}$/;
const QUERY_RE = /^[A-Za-z0-9 &.,\-/']+$/;

/** US states, DC, territories, Canadian provinces and Mexican states used in the FMCSA census. */
const STATE_CODES: ReadonlySet<string> = new Set(
  (
    "AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH " +
    "NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY PR VI GU AS MP " +
    "AB BC MB NB NL NS NT NU ON PE QC SK YT " +
    "AG BN BS CH CI CL CP CS DF DG EM GJ GR HG JA MX NA OA PU QE QI SI SL SO TA TB TL VC YU ZA"
  ).split(" "),
);

export class ValidationError extends Error {
  override name = "ValidationError";
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== "string") {
    throw new ValidationError(`${field} must be a string.`);
  }
  if (value.length > MAX_RAW_INPUT_LENGTH) {
    throw new ValidationError(`${field} is too long.`);
  }
  return value;
}

/** Returns the canonical USDOT number: 1-9 ASCII digits, non-zero, no leading zeros. */
export function normalizeUsdot(value: unknown): string {
  const cleaned = requireString(value, "USDOT number").trim();
  if (!DOT_RE.test(cleaned)) {
    throw new ValidationError("Invalid USDOT number. Use digits only (1 to 9 digits, e.g. 264184).");
  }
  const normalized = cleaned.replace(/^0+/, "");
  if (!normalized) {
    throw new ValidationError("USDOT number must be greater than zero.");
  }
  return normalized;
}

export function normalizeSearchQuery(value: unknown): string {
  const cleaned = requireString(value, "Search query")
    .replace(/[\u2018\u2019]/g, "'")
    .split(/\s+/)
    .filter(Boolean)
    .join(" ");
  if (cleaned.length < MIN_QUERY_LENGTH || cleaned.length > MAX_QUERY_LENGTH) {
    throw new ValidationError(
      `Search query must be between ${MIN_QUERY_LENGTH} and ${MAX_QUERY_LENGTH} characters.`,
    );
  }
  if (!QUERY_RE.test(cleaned)) {
    throw new ValidationError(
      "Search query contains unsupported characters. Use letters, numbers, spaces, and & . , - / '.",
    );
  }
  return cleaned;
}

/** Returns an uppercased state/province code, or undefined when none was given. */
export function normalizeState(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  const cleaned = requireString(value, "State").trim();
  if (!cleaned) return undefined;
  // Check the shape before uppercasing: some characters (e.g. "ß") expand when uppercased.
  const upper = STATE_SHAPE_RE.test(cleaned) ? cleaned.toUpperCase() : "";
  if (!STATE_CODES.has(upper)) {
    throw new ValidationError("Invalid state code. Use a 2-letter US/CA/MX code (e.g. TX, WI, ON).");
  }
  return upper;
}

export function normalizeLimit(value: unknown): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < MIN_SEARCH_LIMIT ||
    value > MAX_SEARCH_LIMIT
  ) {
    throw new ValidationError(
      `limit must be a whole number from ${MIN_SEARCH_LIMIT} to ${MAX_SEARCH_LIMIT}.`,
    );
  }
  return value;
}

/** Validates 1-20 USDOT numbers and removes duplicates, keeping first-seen order. */
export function normalizeUsdotBatch(value: unknown): string[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_BATCH_SIZE) {
    throw new ValidationError(`Provide between 1 and ${MAX_BATCH_SIZE} USDOT numbers.`);
  }
  return [...new Set(value.map(normalizeUsdot))];
}
