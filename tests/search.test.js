"use strict";
/* Run: node tests/search.test.js */
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const app = require("../app.js");

const csv = fs.readFileSync(path.join(__dirname, "..", "data", "companies.csv"), "utf8");
const companies = app.parseCSV(csv);
let passed = 0;
function check(label, fn) {
  fn();
  passed++;
  console.log(`  ✓ ${label}`);
}

console.log("CSV parsing");
check("parses exactly 600 companies", () => assert.strictEqual(companies.length, 600));
check("headers/fields present on every row", () => {
  for (const c of companies) {
    assert.ok(c.company_number && c.name && c.state && c.incorporated && c.status);
    assert.strictEqual(typeof c.paid_up_capital_inr, "number");
    assert.ok(c.paid_up_capital_inr > 0);
  }
});
check("company numbers are unique", () =>
  assert.strictEqual(new Set(companies.map((c) => c.company_number)).size, 600));
check("statuses come from data", () =>
  assert.deepStrictEqual(
    [...new Set(companies.map((c) => c.status))].sort(),
    ["Active", "Amalgamated", "Strike Off", "Under Liquidation"]
  ));
check("quoted commas / CRLF parse correctly", () => {
  const rows = app.parseCSV('a,b\r\n"Hello, World","Say ""hi"""\r\n');
  assert.strictEqual(rows[0].a, "Hello, World");
  assert.strictEqual(rows[0].b, 'Say "hi"');
});

console.log("Search");
const first = companies[0]; // Chandika Textiles Private Limited, U63241UP2023PTC100000
check("exact name search finds it first", () => {
  const results = app.searchCompanies(companies, "Chandika Textiles Private Limited");
  assert.ok(results.length >= 1);
  assert.strictEqual(results[0].company.name, "Chandika Textiles Private Limited");
});
check("partial name search works", () => {
  const results = app.searchCompanies(companies, "Chandika");
  assert.ok(results.length >= 2);
  assert.ok(results.every((r) => /chandika/i.test(r.company.name) || /chandika/i.test(r.company.old_name)));
});
check("old-name search finds renamed company and labels it", () => {
  const results = app.searchCompanies(companies, "Everline Foods");
  assert.ok(results.length >= 1);
  assert.strictEqual(results[0].company.old_name, "Everline Foods Pvt Ltd");
  assert.strictEqual(results[0].matchedOn, "Matched old name");
});
check("company-number partial search (prefix)", () => {
  const results = app.searchCompanies(companies, "U63241UP");
  assert.ok(results.length >= 1);
  assert.strictEqual(results[0].company.company_number, first.company_number);
  assert.strictEqual(results[0].matchedOn, "Matched company number");
});
check("company-number substring search", () => {
  const results = app.searchCompanies(companies, "PTC100000");
  assert.ok(results.some((r) => r.company.company_number === first.company_number));
});
check("typo search: transposed letters still find it", () => {
  const results = app.searchCompanies(companies, "Chandkia Textiles");
  assert.ok(results.length >= 1, "expected at least one result");
  assert.ok(results.slice(0, 3).some((r) => r.company.name.startsWith("Chandika Textiles")));
});
check("typo search: deleted letter still finds it", () => {
  const results = app.searchCompanies(companies, "Chandka Textiles");
  assert.ok(results.slice(0, 3).some((r) => r.company.name.startsWith("Chandika Textiles")));
});
check("typo search: substituted letter in long word (2-edit tolerance)", () => {
  const results = app.searchCompanies(companies, "Sahyadrya Healthcare");
  assert.ok(results.length >= 1);
});
check("exact match ranks above fuzzy match", () => {
  const exact = app.scoreCompany(first, "Chandika Textiles").score;
  const fuzzy = app.scoreCompany(first, "Chandkia Textiles").score;
  assert.ok(exact > fuzzy, `${exact} should beat ${fuzzy}`);
});
check("typo match explains the spelling difference", () => {
  const results = app.searchCompanies(companies, "Chandkia Textiles");
  assert.ok(results.some((r) => r.matchedOn === "Matched despite spelling difference"));
});
check("closest suggestions survive a no-match query", () => {
  assert.strictEqual(app.searchCompanies(companies, "Chandkia Zxqwvbnm").length, 0);
  const suggestions = app.closestCompanies(companies, "Chandkia Zxqwvbnm");
  assert.ok(suggestions.length >= 1 && suggestions.length <= 5);
  assert.match(suggestions[0].name, /Chandika/);
  assert.strictEqual(new Set(suggestions.map((c) => c.name)).size, suggestions.length);
});
check("no-match query returns empty", () =>
  assert.strictEqual(app.searchCompanies(companies, "Zxqwvbnm Enterprises").length, 0));
check("empty query returns all 600 for browsing", () =>
  assert.strictEqual(app.searchCompanies(companies, "").length, 600));

console.log("Filters");
check("state filter", () => {
  const all = app.searchCompanies(companies, "");
  const filtered = app.applyFilters(all, new Set(["Delhi"]), new Set());
  assert.ok(filtered.length > 0 && filtered.every((r) => r.company.state === "Delhi"));
});
check("status filter", () => {
  const all = app.searchCompanies(companies, "");
  const filtered = app.applyFilters(all, new Set(), new Set(["Strike Off"]));
  assert.strictEqual(filtered.length, 85);
  assert.ok(filtered.every((r) => r.company.status === "Strike Off"));
});
check("state + status + search combine", () => {
  const searched = app.searchCompanies(companies, "Textiles");
  const filtered = app.applyFilters(searched, new Set(["Uttar Pradesh"]), new Set(["Strike Off"]));
  assert.ok(filtered.some((r) => r.company.company_number === first.company_number));
  assert.ok(filtered.every((r) => r.company.state === "Uttar Pradesh" && r.company.status === "Strike Off"));
});
check("clearing filters restores full set", () => {
  const all = app.searchCompanies(companies, "");
  assert.strictEqual(app.applyFilters(all, new Set(), new Set()).length, 600);
});

console.log("Formatting & highlighting");
check("capital lakh/crore formatting", () => {
  assert.strictEqual(app.formatCapitalShort(14200000), "₹1.42 crore");
  assert.strictEqual(app.formatCapitalShort(1500000), "₹15 lakh");
  assert.strictEqual(app.formatCapitalShort(200000), "₹2 lakh");
  assert.strictEqual(app.formatCapitalExact(14200000), "₹1,42,00,000");
});
check("date formatting", () => assert.strictEqual(app.formatDate("2023-07-22"), "22 Jul 2023"));
check("status badge classes distinguish Active vs Strike Off", () => {
  assert.strictEqual(app.statusClass("Active"), "status-active");
  assert.strictEqual(app.statusClass("Strike Off"), "status-strike-off");
});
check("highlight wraps exact match, escapes HTML", () => {
  assert.ok(app.highlightText("Chandika Textiles", "Chandika").includes("<mark>Chandika</mark>"));
  assert.ok(!app.highlightText("<script>", "script").includes("<script>"));
});
check("highlight marks typo word as fuzzy", () =>
  assert.ok(app.highlightText("Chandika Textiles", "Chandkia").includes('class="fuzzy"')));
check("company-number highlight", () =>
  assert.ok(app.highlightCompanyNumber("U63241UP2023PTC100000", "U63241").includes("<mark>U63241</mark>")));

console.log("Sorting");
check("capital sort descending", () => {
  const sorted = app.sortResults(app.searchCompanies(companies, ""), "capital-desc", false);
  assert.ok(sorted[0].company.paid_up_capital_inr >= sorted[1].company.paid_up_capital_inr);
});
check("browse sort is A–Z without query", () => {
  const sorted = app.sortResults(app.searchCompanies(companies, ""), "relevance", false);
  assert.ok(sorted[0].company.name <= sorted[1].company.name);
});

console.log(`\nAll ${passed} checks passed.`);
