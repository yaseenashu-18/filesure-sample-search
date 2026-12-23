"use strict";
/* DOM smoke test for the as-is uploaded design wired to real CSV data.
   Requires jsdom:  NODE_PATH=/tmp/filesure-test/node_modules node tests/dom.test.js
   Skips gracefully when jsdom is not installed. */
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

let JSDOM;
try { ({ JSDOM } = require("jsdom")); }
catch { console.log("jsdom not installed — skipping DOM test."); process.exit(0); }

const root = path.join(__dirname, "..");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
const css = fs.readFileSync(path.join(root, "styles.css"), "utf8");
const js = fs.readFileSync(path.join(root, "app.js"), "utf8");
const csv = fs.readFileSync(path.join(root, "data", "companies.csv"), "utf8");
const vercel = fs.readFileSync(path.join(root, "vercel.json"), "utf8");

let passed = 0;
function check(label, fn) { fn(); passed++; console.log(`  ✓ ${label}`); }
const tick = () => new Promise((resolve) => setTimeout(resolve, 30));

(async () => {
  const errors = [];
  const dom = new JSDOM(html, {
    url: "https://example.test/",
    runScripts: "outside-only",
    virtualConsole: new (require("jsdom").VirtualConsole)().on("jsdomError", (e) => errors.push(e)),
  });
  const { window } = dom;
  window.fetch = async () => ({ ok: true, status: 200, text: async () => csv });
  window.eval(js);
  window.document.dispatchEvent(new window.Event("DOMContentLoaded"));
  await tick();
  const doc = window.document;
  const input = doc.getElementById("search-input");
  const type = async (value) => {
    input.value = value;
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
    await tick();
  };

  console.log("Uploaded design as-is");
  check("Tailwind CDN + config tokens from uploaded file", () => {
    assert.match(html, /cdn\.tailwindcss\.com\?plugins=forms,container-queries/);
    assert.match(html, /'emerald-accent': '#0E9F6E'/);
    assert.match(html, /'light-primary': '#00422E'/);
    assert.match(html, /Archivo/);
    assert.match(html, /Material\+Symbols\+Outlined/);
  });
  check("no embedded hero image / fake data; cache-busted assets", () => {
    assert.doesNotMatch(html, /data:image/);
    assert.doesNotMatch(html, /COMPANIES = \[/);
    assert.match(html, /app\.js\?v=20261223-24/);
    assert.match(html, /styles\.css\?v=20261223-24/);
    assert.match(vercel, /must-revalidate/);
  });
  check("header, banner, footer exact; no theme toggle, no Resources", () => {
    assert.doesNotMatch(html, /lh3\.googleusercontent\.com/);
    const logos = [...doc.querySelectorAll('img[src^="assets/logo-mark.png"]')];
    assert.equal(logos.length, 2, "logo mark in header and footer only");
    assert.ok(logos.every((img) => img.alt === "FileSure"), "logo alt text");
    const wordmarks = [...doc.querySelectorAll(".brand-wordmark")];
    assert.equal(wordmarks.length, 2, "filesure. wordmark in header and footer");
    assert.ok(wordmarks.every((w) => w.textContent === "filesure."), "wordmark text filesure.");
    assert.ok(wordmarks.every((w) => w.previousElementSibling === logos[wordmarks.indexOf(w)]),
      "wordmark beside logo icon");
    assert.ok(doc.querySelector("header .brand-wordmark"), "header wordmark");
    assert.ok(doc.querySelector("footer .brand-wordmark"), "footer wordmark");
    assert.match(css, /\.brand-wordmark\{[\s\S]*?font-size:19px;font-weight:700;[\s\S]*?color:#10222B/);
    assert.match(css, /\.brand-wordmark-dot \{ color: #0E9F6E; \}/);
    assert.match(css, /\.brand-wordmark \{ font-size: 17px; \}/);
    const brandRows = [...doc.querySelectorAll(".brand-row")];
    assert.equal(brandRows.length, 2, "brand row in header and footer");
    assert.ok(brandRows.every((r) => r.querySelector(".brand-logo") && r.querySelector(".brand-wordmark")),
      "logo and filesure. text in same brand row");
    assert.match(css, /\.brand-row \{[\s\S]*?display: inline-flex; align-items: center; gap: 8px;[\s\S]*?line-height: 1;/);
    assert.match(css, /\.brand-row \.brand-logo \{[\s\S]*?display: block; height: 26px;[\s\S]*?margin: 0; padding: 0;/);
    assert.match(css, /\.brand-wordmark\{[\s\S]*?display:block;margin:0;padding:0;[\s\S]*?line-height:1;/);
    assert.match(css, /footer \.brand-logo \{ height: 22px; \}/);
    assert.match(doc.querySelector("header").textContent, /INDIA/);
    const hero = doc.querySelector(".hero-banner").textContent;
    assert.match(hero, /COMPANY REGISTRY/);
    assert.match(hero, /Find the company/);
    assert.match(hero, /behind the name\./);
    assert.match(hero, /Search Indian company records by registered name, previous name, or CIN\./);
    const footer = doc.querySelector("footer").textContent;
    for (const text of ["REGISTRY", "Company Directory", "Search by CIN", "Previous Names",
      "Status Filters", "Showing records from the supplied company dataset. This is a search demo, not an official MCA portal.",
      "© 2026 FileSure concept", "build by yaseenashu18"]) {
      assert.ok(footer.includes(text), `footer missing: ${text}`);
    }
    const gh = doc.querySelector("footer .github-link");
    assert.ok(gh, "footer GitHub link");
    assert.strictEqual(gh.textContent.trim(), "yaseenashu18");
    assert.strictEqual(gh.href, "https://github.com/yaseenashu-18");
    assert.strictEqual(gh.target, "_blank");
    assert.match(gh.rel, /noopener/);
    assert.match(css, /\.github-link\{text-decoration:underline;text-underline-offset:2px\}/);
    assert.match(css, /\.github-link:hover\{color:#0E9F6E\}/);
    assert.ok(!footer.includes("RESOURCES"));
    assert.doesNotMatch(html, /theme-toggle|darkMode|prefers-color-scheme/);
    assert.doesNotMatch(js, /theme-toggle|initTheme|applyTheme/);
  });
  check("new screen ratio: edge-to-edge header bar, hero flush (no -mt-2)", () => {
    const header = doc.querySelector("header");
    assert.match(header.className, /site-header w-full bg-light-surface-container-lowest border-b border-light-outline-variant/);
    assert.match(css, /\.site-header\{position:static;background:#fff\}/);
    assert.doesNotMatch(css, /\.site-header\{[^}]*position:(?:sticky|fixed)/);
    assert.doesNotMatch(css, /scroll-padding-top/);
    assert.doesNotMatch(header.className, /max-w-7xl|pt-gutter-md/);
    const inner = header.firstElementChild;
    assert.match(inner.className, /page-container w-full/);
    assert.doesNotMatch(inner.className, /rounded-md|border-t-4|shadow-sm|px-gutter-lg/);
    assert.doesNotMatch(doc.querySelector(".hero-banner").className, /-mt-2/);
  });
  check("search card, Try chips, directory heading exact", () => {
    assert.strictEqual(input.placeholder, "Try a company name, old name or CIN...");
    assert.match(doc.getElementById("search-status-text").textContent, /Search across 600 company records/);
    assert.match(doc.getElementById("toggle-filters-btn").textContent, /Filters/);
    assert.deepStrictEqual(
      [...doc.querySelectorAll("[data-try-query]")].map((b) => b.textContent.trim()),
      ["Bluepeak", "Everline Foods Pvt Ltd", "U63241UP2023PTC100000"]);
    assert.strictEqual(doc.getElementById("directory-heading").textContent.trim(), "Company directory");
    assert.strictEqual(doc.getElementById("sort-select").value, "best");
  });

  console.log("Real data load");
  check("600 count, first 20 cards, show-more, loading hidden", () => {
    assert.strictEqual(doc.getElementById("directory-count-badge").textContent, "600");
    assert.strictEqual(doc.querySelectorAll("#company-list [data-open]").length, 20);
    assert.strictEqual(doc.getElementById("show-more-wrap").hidden, false);
    assert.strictEqual(doc.getElementById("loading-state").hidden, true);
    assert.match(doc.getElementById("showing-count").textContent, /Showing 20 of 600/);
  });
  check("filters built from CSV with counts (10 states, 4 statuses)", () => {
    assert.strictEqual(doc.querySelectorAll("#state-filter option").length, 11);
    assert.strictEqual(doc.querySelectorAll("#status-filter option").length, 5);
    assert.match(doc.getElementById("status-filter").textContent, /Active \(339\)/);
    assert.match(doc.getElementById("state-filter").textContent, /Maharashtra/);
  });
  check("card view: icon, name, status, CIN, state, Mon YYYY, arrow", () => {
    const card = doc.querySelector("#company-list [data-open]");
    assert.match(card.textContent, /apartment/);
    assert.match(card.textContent, /CIN U\d{5}[A-Z]{2}\d{4}/);
    assert.match(card.textContent, /north_east/);
    assert.match(card.textContent, /(Active|Strike Off|Amalgamated|Under Liquidation)/);
  });

  console.log("Search / filters / modal");
  await type("Chandkia Textiles");
  check("typo search finds Chandika companies", () => {
    const cards = [...doc.querySelectorAll("#company-list [data-open]")];
    assert.ok(cards.length >= 1 && cards.length <= 20);
    assert.ok(cards.some((c) => /Chandika Textiles/.test(c.textContent)));
    assert.match(doc.getElementById("search-status-text").textContent, /Showing \d+ matching/);
  });
  await type("Everline Foods Pvt Ltd");
  check("old-name search labels matched old name", () => {
    const card = doc.querySelector("#company-list [data-open]");
    assert.match(card.textContent, /Previously/);
    assert.match(card.textContent, /Matched old name/);
  });
  await type("");
  const stateSel = doc.getElementById("state-filter");
  const statusSel = doc.getElementById("status-filter");
  stateSel.value = "Maharashtra";
  stateSel.dispatchEvent(new window.Event("change", { bubbles: true }));
  statusSel.value = "Active";
  statusSel.dispatchEvent(new window.Event("change", { bubbles: true }));
  await tick();
  check("state + status filters combine with chips/badge", () => {
    const cards = [...doc.querySelectorAll("#company-list [data-open]")];
    assert.ok(cards.length >= 1);
    assert.ok(cards.every((c) => /Maharashtra/.test(c.textContent) && /Active/.test(c.textContent)));
    assert.strictEqual(doc.getElementById("filters-badge").hidden, false);
    assert.strictEqual(doc.getElementById("filters-badge").textContent, "2");
    assert.strictEqual(doc.getElementById("active-filters").hidden, false);
  });
  doc.getElementById("reset-filters-btn").dispatchEvent(new window.Event("click", { bubbles: true }));
  await tick();
  check("reset restores 600", () => {
    assert.strictEqual(doc.getElementById("directory-count-badge").textContent, "600");
    assert.strictEqual(input.value, "");
  });
  await type("Manthan Logistics");
  const manthan = [...doc.querySelectorAll("#company-list [data-open]")]
    .find((c) => c.dataset.open === "U16488TG1997PTC100685");
  assert.ok(manthan, "Manthan card present");
  manthan.dispatchEvent(new window.Event("click", { bubbles: true }));
  await tick();
  check("company record modal exact fields + Done closes", () => {
    const modal = doc.getElementById("company-modal");
    assert.strictEqual(modal.open, true);
    assert.match(modal.textContent, /COMPANY RECORD/);
    assert.strictEqual(doc.getElementById("modal-company-name").textContent, "Manthan Logistics Private Limited");
    assert.match(doc.getElementById("modal-company-prev").textContent, /Harbourly Electricals/);
    assert.strictEqual(doc.getElementById("modal-company-cin").textContent, "U16488TG1997PTC100685");
    assert.strictEqual(doc.getElementById("modal-company-state").textContent, "Telangana");
    assert.match(doc.getElementById("modal-company-date").textContent, /October 1997/);
    assert.match(doc.getElementById("modal-company-capital").textContent, /₹4,29,00,000/);
    doc.getElementById("modal-done-btn").dispatchEvent(new window.Event("click", { bubbles: true }));
  });
  await tick();
  check("modal closed after Done", () => {
    assert.strictEqual(doc.getElementById("company-modal").open, false);
  });
  await type("Zxqwvbnm Enterprises");
  check("no-match state with reset", () => {
    assert.strictEqual(doc.getElementById("empty-state").hidden, false);
    assert.match(doc.getElementById("empty-heading").textContent, /No companies found/);
    assert.strictEqual(doc.querySelectorAll("#company-list [data-open]").length, 0);
  });
  doc.getElementById("empty-reset-btn").dispatchEvent(new window.Event("click", { bubbles: true }));
  await tick();
  check("empty reset restores directory", () => {
    assert.strictEqual(doc.getElementById("directory-count-badge").textContent, "600");
    assert.ok(doc.querySelectorAll("#company-list [data-open]").length > 0);
  });
  check("keyboard / focuses search, Esc clears", async () => {});
  doc.dispatchEvent(new window.KeyboardEvent("keydown", { key: "/", bubbles: true }));
  assert.strictEqual(doc.activeElement, input);
  await type("Bluepeak");
  input.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await tick();
  assert.strictEqual(input.value, "");
  passed++; console.log("  ✓ keyboard / and Esc work");

  check("no jsdom console errors", () => assert.deepStrictEqual(errors.map(String), []));
  check("styles carry hero/modal/highlight only, small file", () => {
    assert.match(css, /\.hero-stripes/);
    assert.match(css, /#company-modal::backdrop/);
    assert.ok(css.length < 12000);
    assert.ok(html.length < 40000);
  });

  console.log("Smaller reference view: compact readable layout, no scaling");
  check("no fixed canvas / transform scaling anywhere", () => {
    assert.doesNotMatch(html, /webview-scale|webview-canvas/);
    assert.doesNotMatch(css, /webview|transform: scale|scale\(var/);
    assert.doesNotMatch(js, /fitWebView|DESIGN_WIDTH|scaleFor|FileSureWebView/);
    assert.doesNotMatch(css, /#1a1d21|radial-gradient\(circle|page-sheet/);
    assert.match(css, /body \{[\s\S]*?background-color: #F8FAF6/);
    assert.match(css, /overflow-x: clip/);
  });
  check("responsive container: centred max 1024, fluid gutters", () => {
    assert.match(css, /\.page-container \{[\s\S]*?width: min\(1024px, 100%\);[\s\S]*?margin-inline: auto;[\s\S]*?padding-inline: clamp\(14px, 3\.2vw, 32px\)/);
    assert.ok(doc.querySelectorAll(".page-container").length >= 5);
  });
  check("smaller reference search/Try sizes", () => {
    assert.match(css, /\.search-card \{ padding: 16px; border-radius: 16px/);
    assert.match(css, /\.search-icon \{ font-size: 22px; \}/);
    assert.match(css, /#search-input \{[^}]*font-size: 14\.5px/);
    assert.match(css, /\.search-status \{ font-size: 13\.5px/);
    assert.match(css, /#toggle-filters-btn \{[\s\S]*?border: 0; background: transparent/);
    assert.match(css, /\.try-row \{ width: 100%; max-width: 100%; flex-wrap: nowrap; overflow: visible; gap: 5px; \}/);
    assert.doesNotMatch(css, /\.try-row \{[^}]*overflow-x: auto/);
    assert.match(css, /\.try-label \{ font-size: 11px; flex: none; \}/);
    assert.match(css, /\.try-chip \{[\s\S]*?flex: 0 0 auto; min-width: max-content;[\s\S]*?font-size: 11px !important; padding: 3px 8px !important; min-height: 26px; height: 26px/);
    assert.match(css, /\.try-chip > span \{ overflow: visible; text-overflow: clip; white-space: nowrap; \}/);
    assert.doesNotMatch(css, /\.try-chip[^}]*text-overflow: ellipsis/);
    assert.match(css, /\.try-chip-cin \{ flex: 0 0 auto; font-size: 10px !important; \}/);
    assert.ok(doc.querySelector(".try-chip-cin"), "small CIN Try chip");
    assert.match(css, /#toggle-filters-btn \{[\s\S]*?font-size: 13\.5px; min-height: 32px;/);
  });
  check("smaller reference directory/card sizes", () => {
    assert.match(css, /\.directory-head \{[\s\S]*?align-items: flex-start/);
    assert.match(css, /#directory-heading \{ font-size: 24px !important;[^}]*font-weight: 700/);
    assert.match(css, /\.count-badge \{ font-size: 12px/);
    assert.match(css, /\.directory-subtitle \{ font-size: 13px/);
    assert.match(css, /\.sort-control\{width:170px;flex-shrink:0;display:flex;flex-direction:column;align-items:flex-start;gap:4px!important\}/);
    assert.match(css, /\.sort-label\{font-size:10px;text-align:left;padding:0;margin:0\}/);
    assert.match(css, /#sort-select\{width:170px;height:36px;font-size:12\.5px/);
    assert.match(css, /\.company-card \{[^}]*padding: 16px; border-radius: 14px/);
    assert.match(css, /\.card-icon \{ width: 38px; height: 38px/);
    assert.match(css, /\.company-name \{ display: inline; font-size: 15px; font-weight: 600/);
    assert.match(css, /\.company-title-row \.status-pill \{ margin-left: 7px/);
    assert.match(css, /\.status-pill \{ font-size: 11\.5px/);
    assert.match(css, /\.company-prev \{ font-size: 12\.5px/);
    assert.match(css, /\.company-cin \{ font-size: 12px/);
    assert.match(css, /\.company-meta \{ font-size: 12\.5px/);
    assert.match(css, /\.card-arrow \{ width: 34px; height: 34px/);
    assert.match(css, /#show-more \{ font-size: 13px; min-height: 40px;/);
    assert.match(css, /#modal-done-btn \{ min-height: 44px; font-size: 14px; \}/);
    assert.match(css, /\.company-list \{ gap: 10px; \}/);
    assert.match(js, /company-title-row/);
  });
  check("phone smaller ratio: sort beside heading, compact cards", () => {
    assert.match(css, /@media \(max-width: 640px\)/);
    assert.match(css, /\.search-card \{ padding: 14px; border-radius: 14px; \}/);
    assert.match(css, /\.try-chip \{ font-size: clamp\(8\.5px, 2\.65vw, 11px\) !important; padding: 3px 5px !important; height: 25px; min-height: 25px; \}/);
    assert.match(css, /\.try-chip-cin \{ font-size: clamp\(8px, 2\.5vw, 10px\) !important; letter-spacing: -0\.02em; \}/);
    assert.doesNotMatch(css, /\.try-row \.try-chip:nth-child/);
    assert.match(css, /\.directory-head \{[\s\S]*?display:grid;grid-template-columns:minmax\(0,1fr\) 108px;/);
    assert.match(css, /column-gap: 10px;[\s\S]*?padding-right: 8px; box-sizing: border-box;/);
    assert.match(css, /\.sort-control\{grid-column:2;grid-row:1\/span 2;width:108px\}/);
    assert.match(css, /#sort-select\{width:108px!important;box-sizing:border-box;height:32px;font-size:11\.5px/);
    
    assert.match(css, /\.directory-head\{grid-template-columns:minmax\(0,1fr\) 104px\}/);
    assert.match(css, /\.sort-control\{width:104px\}/);
    assert.match(css, /#sort-select\{width:104px!important\}/);
    assert.match(css, /\.directory-heading-row \{ grid-column: 1; grid-row: 2; flex-wrap: nowrap;/);
    assert.match(css, /\.directory-subtitle \{ grid-column: 1 \/ -1; grid-row: 3; white-space: nowrap; \}/);
    assert.match(css, /#directory-heading \{ font-size: clamp\(15px, 4\.8vw, 19px\) !important; letter-spacing: -0\.6px; white-space: nowrap; \}/);
    assert.match(css, /\.company-card \{ padding: 14px; border-radius: 13px; gap: 10px; \}/);
    assert.match(css, /\.card-icon \{ width: 36px; height: 36px; border-radius: 9px; \}/);
    assert.match(css, /\.company-name \{ font-size: 14px; \}/);
    assert.match(css, /\.status-pill \{ font-size: 11px; padding: 1\.5px 7px; \}/);
    assert.match(css, /\.company-prev, \.company-meta \{ font-size: 12\.5px; \}/);
    assert.match(css, /\.company-cin \{ font-size: 12px; \}/);
    assert.match(css, /\.card-arrow \{ width: 32px; height: 32px; border-radius: 8px; \}/);
    assert.match(css, /\.footer-grid \{ grid-template-columns: minmax\(0, 1fr\) auto; gap: 12px; \}/);
    assert.doesNotMatch(css, /\.footer-grid \{ grid-template-columns: 1fr;/);
  });
  check("hero/footer/modal smaller ratio, fluid modal", () => {
    assert.match(css, /\.hero-headline \{[\s\S]*?font-size: clamp\(24px, 3vw, 32px\)/);
    assert.match(css, /\.hero-banner \{[\s\S]*?border-top: 3px solid #0E9F6E/);
    assert.match(css, /\.hero-banner \{[\s\S]*?min-height: clamp\(290px, 30vw, 320px\)/);
    assert.match(css, /\.hero-grid \{[\s\S]*?mask-image: linear-gradient\(to left, black 42%, transparent 86%\)/);
    assert.match(css, /\.hero-stripes \{[\s\S]*?width: min\(680px, 66%\)/);
    assert.match(css, /\.hero-subtitle \{[^}]*max-width: 420px/);
    assert.match(css, /\.hero-subtitle \{ font-size: 12\.5px; max-width: 62%/);
    assert.match(css, /\.hero-stripes \{ width: 56%;/);
    assert.equal(doc.querySelectorAll(".hero-stripe").length, 3, "three banner stripes");
    assert.ok(doc.querySelector(".hero-stripe-emerald"), "emerald stripe");
    assert.ok(doc.querySelector(".hero-stripe-dark"), "dark green stripe");
    assert.ok(doc.querySelector(".hero-stripe-black"), "near-black stripe");
    assert.match(html, /hero-stripe-emerald" d="M640 0 L380 150 V340/);
    assert.match(html, /hero-stripe-dark" d="M640 72 L320 257 V340/);
    assert.match(html, /hero-stripe-black" d="M640 144 L480 236 V340/);
    assert.match(html, /hero-stripes" viewBox="0 0 640 340"/);
    assert.match(css, /\.hero-inner \{ width: min\(1160px, 100%\);/);
    assert.match(css, /\.hero-banner \{ min-height: 235px; \}/);
    assert.match(css, /\.hero-headline \{ font-size: 23\.5px !important;/);
    assert.match(css, /\.footer-inner \{ padding-block: 14px; gap: 10px; \}/);
    assert.match(css, /\.footer-grid \{[\s\S]*?grid-template-columns: minmax\(0, 1fr\) auto;/);
    assert.match(css, /footer \.brand-logo \{ height: 22px; \}/);
    assert.match(css, /footer \.brand-wordmark \{ font-size: 15px; \}/);
    assert.match(css, /\.footer-description \{ font-size: 12px; line-height: 1\.45; \}/);
    assert.match(css, /\.footer-india-pill \{ gap: 5px; padding: 2px 8px;/);
    assert.match(css, /\.footer-grid \.footer-nav \{ gap: 1px; justify-self: end; min-width: 132px; \}/);
    assert.match(css, /\.footer-registry-heading \{ font-size: 10px; letter-spacing: 0\.16em;/);
    assert.match(css, /\.footer-registry-link \{ font-size: 12px; line-height: 1\.3; padding-block: 2\.5px; \}/);
    assert.match(css, /#footer-disclaimer p \{ font-size: 11px; line-height: 1\.4; \}/);
    assert.match(css, /\.footer-bottom span,\.github-link\{font-size:11px;/);
    assert.ok(doc.querySelector(".footer-grid .footer-brand"), "footer brand left column");
    assert.ok(doc.querySelector(".footer-grid .footer-nav"), "footer Registry side column");
    assert.equal(doc.querySelectorAll(".footer-registry-link").length, 4, "Registry links");
    assert.match(css, /#company-modal \{[\s\S]*?width: min\(480px, calc\(100vw - 28px\)\)/);
    assert.match(css, /#modal-company-name \{ font-size: 20px/);
    assert.match(css, /#modal-company-cin, #modal-company-state, #modal-company-date, #modal-company-capital \{ font-size: 14px/);
  });
  await (async () => { // functionality intact in smaller reference view
    await type("Chandkia Textiles");
    assert.strictEqual(doc.querySelectorAll(".company-card").length, 5);
    const card = doc.querySelector(".company-card");
    assert.ok(card.querySelector(".company-name"), "smaller reference name class");
    assert.ok(card.querySelector(".card-icon"), "icon tile class");
    assert.ok(card.querySelector(".status-pill"), "status pill class");
    await type("");
    assert.strictEqual(doc.querySelectorAll(".company-card").length, 20);
  })();
  passed++; console.log("  \u2713 search/cards intact in smaller reference view");

  console.log(`\nAll ${passed} DOM checks passed.`);
})().catch((error) => { console.error(error); process.exit(1); });
