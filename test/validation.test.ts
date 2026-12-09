import assert from "node:assert/strict";
import { test } from "node:test";

import {
  ValidationError,
  normalizeLimit,
  normalizeSearchQuery,
  normalizeState,
  normalizeUsdot,
  normalizeUsdotBatch,
} from "../src/validation.js";

test("USDOT numbers are trimmed and stripped of leading zeros", () => {
  assert.equal(normalizeUsdot("264184"), "264184");
  assert.equal(normalizeUsdot("  000264184\n"), "264184");
  assert.equal(normalizeUsdot("999999999"), "999999999");
});

test("USDOT rejects zero, non-digits, traversal and injection", () => {
  for (const bad of [
    "",
    "   ",
    "0",
    "000000000",
    "1234567890",
    "-1",
    "1.5",
    "1e5",
    "264 184",
    "../health",
    "264184/../../health",
    "%2e%2e%2f",
    "264184?x=1",
    "264184#",
    "1;DROP TABLE x",
    "１２３", // full-width digits
    "١٢٣", // Arabic-Indic digits
    "USDOT 264184",
    "1".repeat(10_000),
    264184,
    null,
    undefined,
  ]) {
    assert.throws(() => normalizeUsdot(bad), ValidationError, String(bad).slice(0, 40));
  }
});

test("search query length and characters", () => {
  assert.equal(normalizeSearchQuery("  O\u2019Reilly   Auto "), "O'Reilly Auto");
  assert.equal(normalizeSearchQuery("ab"), "ab");
  assert.equal(normalizeSearchQuery("a".repeat(80)).length, 80);
  for (const bad of ["", "a", "  a  ", "a".repeat(81), "acme%", "<script>", "a;b", "a\u0000b", 12]) {
    assert.throws(() => normalizeSearchQuery(bad), ValidationError, String(bad));
  }
});

test("state codes cover US, Canada and Mexico", () => {
  assert.equal(normalizeState("wi"), "WI");
  assert.equal(normalizeState(" ON "), "ON");
  assert.equal(normalizeState("MX"), "MX");
  assert.equal(normalizeState(undefined), undefined);
  assert.equal(normalizeState(""), undefined);
  for (const bad of ["ZZ", "WIS", "W", "1A", "ß", "../", 7]) {
    assert.throws(() => normalizeState(bad), ValidationError, String(bad));
  }
});

test("search limit is a whole number from 1 to 50", () => {
  assert.equal(normalizeLimit(undefined), undefined);
  assert.equal(normalizeLimit(1), 1);
  assert.equal(normalizeLimit(50), 50);
  for (const bad of [0, 51, 1.5, Number.NaN, "5"]) {
    assert.throws(() => normalizeLimit(bad), ValidationError, String(bad));
  }
});

test("batch accepts 1-20 numbers and dedupes after normalizing", () => {
  assert.deepEqual(normalizeUsdotBatch(["2", " 1", "002", "1"]), ["2", "1"]);
  const twenty = Array.from({ length: 20 }, (_, i) => String(i + 1));
  assert.equal(normalizeUsdotBatch(twenty).length, 20);
  for (const bad of [[], [...twenty, "21"], ["1", "0"], ["1", "../health"], "264184"]) {
    assert.throws(() => normalizeUsdotBatch(bad), ValidationError);
  }
});
