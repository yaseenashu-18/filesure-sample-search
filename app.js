"use strict";
/*
 * FileSure Company Search
 * Data: data/companies.csv — FileSure's list of 600 sample companies.
 * Columns: company_number, name, old_name, state, incorporated, status, paid_up_capital_inr
 * Search is typo-tolerant: exact/prefix matches rank above fuzzy (edit-distance) matches.
 */

const PAGE_SIZE = 20;

/* ---------------- Pure helpers (also unit-tested in Node) ---------------- */

function normalizeText(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function tokenize(value) {
  const normalized = normalizeText(value);
  return normalized ? normalized.split(" ") : [];
}

/* Damerau–Levenshtein distance with an early-exit cap (transpositions count as 1,
   so "Chandkia" is distance 1 from "Chandika"). */
function editDistance(a, b, cap) {
  const limit = cap === undefined ? Infinity : cap;
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  const rows = a.length + 1;
  const cols = b.length + 1;
  const dist = Array.from({ length: rows }, () => new Array(cols).fill(0));
  for (let i = 0; i < rows; i++) dist[i][0] = i;
  for (let j = 0; j < cols; j++) dist[0][j] = j;
  for (let i = 1; i < rows; i++) {
    let rowMin = Infinity;
    for (let j = 1; j < cols; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dist[i][j] = Math.min(
        dist[i - 1][j] + 1,        // deletion
        dist[i][j - 1] + 1,        // insertion
        dist[i - 1][j - 1] + cost  // substitution / match
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        dist[i][j] = Math.min(dist[i][j], dist[i - 2][j - 2] + 1); // transposition
      }
      rowMin = Math.min(rowMin, dist[i][j]);
    }
    if (rowMin > limit) return limit + 1;
  }
  return dist[a.length][b.length];
}

/* Score one query token against one candidate token.
   Exact > prefix > substring > 1-edit typo > 2-edit typo (long words only). */
function tokenScore(queryToken, candidateToken) {
  if (!queryToken || !candidateToken) return 0;
  if (queryToken === candidateToken) return 100;
  if (queryToken.length >= 2 && candidateToken.startsWith(queryToken)) return 85;
  if (candidateToken.length >= 3 && queryToken.startsWith(candidateToken)) return 78;
  if (queryToken.length >= 3 && candidateToken.includes(queryToken)) return 70;
  if (queryToken.length < 4) return 0; // too short to fuzzy-match safely
  const maxEdits = queryToken.length >= 8 ? 2 : 1;
  const distance = editDistance(queryToken, candidateToken, maxEdits);
  if (distance === 1) return 58;
  if (distance === 2 && maxEdits === 2) return 42;
  return 0;
}

function bestTokenScore(queryToken, candidateTokens) {
  let best = 0;
  for (const token of candidateTokens) {
    const score = tokenScore(queryToken, token);
    if (score > best) best = score;
    if (best === 100) break;
  }
  return best;
}

/* Generic words that appear in almost every name; they still match, but a match
   on a distinctive word should outrank a match on "Private Limited". */
const GENERIC_TOKENS = new Set([
  "private", "limited", "pvt", "ltd", "india", "indian", "company", "co",
]);

/* Precomputed normalised index: each company is tokenised once, not per keystroke. */
const companyIndex = new WeakMap();
function indexCompany(company) {
  let index = companyIndex.get(company);
  if (!index) {
    index = {
      nameTokens: tokenize(company.name),
      namePhrase: normalizeText(company.name),
      oldTokens: tokenize(company.old_name),
      oldPhrase: normalizeText(company.old_name),
      number: String(company.company_number || "").toUpperCase().replace(/[^A-Z0-9]/g, ""),
    };
    index.allTokens = [...index.nameTokens, ...index.oldTokens];
    companyIndex.set(company, index);
  }
  return index;
}
function prepareCompanies(companies) { companies.forEach(indexCompany); return companies; }

function scoreNameField(queryTokens, queryPhrase, fieldTokens, fieldPhrase, weight) {
  if (!fieldTokens.length) return null;
  let total = 0;
  let usedFuzzy = false;
  for (const queryToken of queryTokens) {
    const score = bestTokenScore(queryToken, fieldTokens);
    if (score === 0) return null; // every query word must match something
    if (score < 70) usedFuzzy = true; // only an edit-distance (typo) match scored
    total += GENERIC_TOKENS.has(queryToken) ? score * 0.35 : score;
  }
  let phraseBonus = 0;
  if (queryPhrase && fieldPhrase === queryPhrase) phraseBonus = 260;
  else if (queryPhrase && fieldPhrase.startsWith(queryPhrase)) phraseBonus = 150;
  else if (queryPhrase && fieldPhrase.includes(queryPhrase)) phraseBonus = 90;
  return { score: (total + phraseBonus) * weight, usedFuzzy };
}

function cleanCompanyNumber(value) {
  return String(value || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}
function scoreCompanyNumber(rawQuery, companyNumber) {
  const query = cleanCompanyNumber(rawQuery);
  const number = cleanCompanyNumber(companyNumber);
  if (query.length < 3 || !number) return null;
  if (number === query) return 1200;
  if (number.startsWith(query)) return 950;
  if (number.includes(query)) return 760;
  // One wrong character in a long partial number still finds it, ranked lower.
  if (query.length >= 8) {
    const head = number.slice(0, query.length);
    if (editDistance(query, head, 1) === 1) return 520;
  }
  return null;
}

/* Returns { score, matchedOn } or null when the company does not match. */
function scoreCompany(company, rawQuery) {
  const query = String(rawQuery || "").trim();
  if (!query) return { score: 0, matchedOn: null };
  const queryTokens = tokenize(query);
  const queryPhrase = normalizeText(query);

  const index = indexCompany(company);
  const candidates = [];
  const numberScore = scoreCompanyNumber(query, index.number);
  if (numberScore !== null) candidates.push({ score: numberScore, matchedOn: "Matched company number" });

  const nameResult = scoreNameField(queryTokens, queryPhrase, index.nameTokens, index.namePhrase, 1);
  if (nameResult !== null) {
    candidates.push({
      score: nameResult.score,
      matchedOn: nameResult.usedFuzzy ? "Matched despite spelling difference" : null,
    });
  }

  if (company.old_name) {
    const oldResult = scoreNameField(queryTokens, queryPhrase, index.oldTokens, index.oldPhrase, 0.94);
    if (oldResult !== null) candidates.push({ score: oldResult.score, matchedOn: "Matched old name" });
  }

  if (!candidates.length) return null;
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0];
}

function searchCompanies(companies, rawQuery) {
  const query = String(rawQuery || "").trim();
  if (!query) return companies.map((company) => ({ company, score: 0, matchedOn: null }));
  const results = [];
  for (const company of companies) {
    const scored = scoreCompany(company, query);
    if (scored) results.push({ company, score: scored.score, matchedOn: scored.matchedOn });
  }
  results.sort((a, b) =>
    b.score - a.score ||
    a.company.name.localeCompare(b.company.name) ||
    a.company.company_number.localeCompare(b.company.company_number)
  );
  return results;
}

/* Relaxed ranking for the no-match state: unlike search, not every query word
   has to match, so we can still suggest the closest company names. */
function closestCompanies(companies, rawQuery, limit = 5) {
  const queryTokens = tokenize(rawQuery).filter((token) => !GENERIC_TOKENS.has(token));
  if (!queryTokens.length) return [];
  const scored = [];
  for (const company of companies) {
    const tokens = indexCompany(company).allTokens;
    let total = 0;
    let matchedWords = 0;
    for (const queryToken of queryTokens) {
      const score = bestTokenScore(queryToken, tokens);
      total += score;
      if (score > 0) matchedWords++;
    }
    // Require a genuinely close distinctive word, not just a generic overlap.
    if (total >= 42) scored.push({ company, score: total, matchedWords });
  }
  scored.sort((a, b) =>
    b.matchedWords - a.matchedWords ||
    b.score - a.score ||
    a.company.name.localeCompare(b.company.name)
  );
  const seen = new Set();
  const suggestions = [];
  for (const { company } of scored) {
    const key = indexCompany(company).namePhrase;
    if (seen.has(key)) continue;
    seen.add(key);
    suggestions.push(company);
    if (suggestions.length >= limit) break;
  }
  return suggestions;
}

function applyFilters(results, selectedStates, selectedStatuses) {
  return results.filter(({ company }) =>
    (selectedStates.size === 0 || selectedStates.has(company.state)) &&
    (selectedStatuses.size === 0 || selectedStatuses.has(company.status))
  );
}

function sortResults(results, sortKey, hasQuery) {
  const sorted = [...results];
  const byName = (a, b) => a.company.name.localeCompare(b.company.name);
  switch (sortKey) {
    case "name": sorted.sort(byName); break;
    case "newest": sorted.sort((a, b) => b.company.incorporated.localeCompare(a.company.incorporated) || byName(a, b)); break;
    case "oldest": sorted.sort((a, b) => a.company.incorporated.localeCompare(b.company.incorporated) || byName(a, b)); break;
    case "capital-desc": sorted.sort((a, b) => b.company.paid_up_capital_inr - a.company.paid_up_capital_inr || byName(a, b)); break;
    case "capital-asc": sorted.sort((a, b) => a.company.paid_up_capital_inr - b.company.paid_up_capital_inr || byName(a, b)); break;
    default: // relevance; with no query, browse A–Z
      if (!hasQuery) sorted.sort(byName);
      else sorted.sort((a, b) => b.score - a.score || byName(a, b));
  }
  return sorted;
}

/* Minimal RFC-4180-style CSV parser: quoted fields, escaped quotes, CRLF. */
function parseCSV(text) {
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  const source = String(text).replace(/^\uFEFF/, "");
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (inQuotes) {
      if (ch === '"') {
        if (source[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += ch;
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field); field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && source[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((cell) => cell.trim() !== "")) rows.push(row);
      row = [];
    } else field += ch;
  }
  if (field !== "" || row.length) {
    row.push(field);
    if (row.some((cell) => cell.trim() !== "")) rows.push(row);
  }
  if (!rows.length) return [];
  const headers = rows[0].map((header) => header.trim());
  return rows.slice(1).map((cells) => {
    const record = {};
    headers.forEach((header, index) => { record[header] = (cells[index] || "").trim(); });
    record.paid_up_capital_inr = Number(record.paid_up_capital_inr) || 0;
    return record;
  });
}

function formatCapitalShort(amount) {
  const value = Number(amount) || 0;
  if (value >= 10000000) return `₹${trimNumber(value / 10000000)} crore`;
  if (value >= 100000) return `₹${trimNumber(value / 100000)} lakh`;
  return `₹${value.toLocaleString("en-IN")}`;
}
function trimNumber(value) {
  return Number(value.toFixed(2)).toLocaleString("en-IN", { maximumFractionDigits: 2 });
}
function formatCapitalExact(amount) {
  return `₹${(Number(amount) || 0).toLocaleString("en-IN")}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function formatDate(isoDate) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || ""));
  if (!match) return isoDate || "—";
  return `${Number(match[3])} ${MONTHS[Number(match[2]) - 1]} ${match[1]}`;
}
function incorporationYear(isoDate) {
  const match = /^(\d{4})/.exec(String(isoDate || ""));
  return match ? match[1] : "";
}


const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
function formatDateLong(isoDate) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || ""));
  if (!match) return isoDate || "—";
  return `${Number(match[3])} ${MONTHS_LONG[Number(match[2]) - 1]} ${match[1]}`;
}
function formatMonthYear(isoDate) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || ""));
  if (!match) return isoDate || "—";
  return `${MONTHS[Number(match[2]) - 1]} ${match[1]}`;
}

function statusClass(status) {
  const slug = normalizeText(status).replace(/\s+/g, "-");
  return ["active", "strike-off", "amalgamated", "under-liquidation"].includes(slug)
    ? `status-${slug}` : "status-other";
}

function escapeHTML(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/* Wrap matched text in <mark>. Exact/prefix/substring matches highlight the
   matched characters; a typo match highlights the whole word in green. */
function highlightText(text, rawQuery) {
  const source = String(text || "");
  const queryTokens = tokenize(rawQuery);
  if (!queryTokens.length) return escapeHTML(source);
  return source.split(/(\s+)/).map((part) => {
    if (!part.trim()) return escapeHTML(part);
    const normalizedPart = normalizeText(part);
    for (const queryToken of queryTokens) {
      if (!normalizedPart || queryToken.length < 2) continue;
      const index = normalizedPart.indexOf(queryToken);
      if (index !== -1) {
        // Map the normalized match back onto the original characters.
        const clean = part.replace(/[^A-Za-z0-9]/g, "");
        const start = clean.toLowerCase().indexOf(queryToken);
        if (start === -1) return `<mark>${escapeHTML(part)}</mark>`;
        let seen = -1, from = 0, to = part.length;
        for (let i = 0; i < part.length; i++) {
          if (/[A-Za-z0-9]/.test(part[i])) {
            seen++;
            if (seen === start) from = i;
            if (seen === start + queryToken.length - 1) { to = i + 1; break; }
          }
        }
        return `${escapeHTML(part.slice(0, from))}<mark>${escapeHTML(part.slice(from, to))}</mark>${escapeHTML(part.slice(to))}`;
      }
      const fuzzyScore = tokenScore(queryToken, normalizedPart);
      if (fuzzyScore > 0 && fuzzyScore < 70) {
        return `<mark class="fuzzy">${escapeHTML(part)}</mark>`;
      }
    }
    return escapeHTML(part);
  }).join("");
}

function highlightCompanyNumber(companyNumber, rawQuery) {
  const source = String(companyNumber || "");
  const query = String(rawQuery || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (query.length < 3) return escapeHTML(source);
  const index = source.toUpperCase().indexOf(query);
  if (index === -1) return escapeHTML(source);
  return `${escapeHTML(source.slice(0, index))}<mark>${escapeHTML(source.slice(index, index + query.length))}</mark>${escapeHTML(source.slice(index + query.length))}`;
}

/* ---------------- Browser UI ----------------
   Markup/classes are as-is from filesure_company_registry.html; this wires
   that design to the real 600-company CSV with typo-tolerant search. */

if (typeof document !== "undefined") {
  const state = {
    companies: [],
    query: "",
    selectedState: "",
    selectedStatus: "",
    sort: "best",
    visibleCount: PAGE_SIZE,
    lastFocused: null,
    resultsCache: { key: "", results: null },
  };

  const els = {};
  let initialized = false;
  // Script is deferred, but also handle evaluation after DOMContentLoaded
  // (cached page/script mix) so loading never stalls.
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }



  function init() {
    if (initialized) return;
    initialized = true;
    ["search-input", "clear-search", "search-status-text",
     "toggle-filters-btn", "filters-badge", "filters-panel",
     "state-filter", "status-filter", "reset-filters-btn",
     "active-filters", "directory-heading", "directory-count-badge",
     "sort-select", "company-list", "empty-state", "empty-heading",
     "empty-suggestions", "empty-reset-btn", "loading-state", "error-state",
     "show-more-wrap", "show-more", "showing-count",
     "company-modal", "modal-company-name", "modal-company-status",
     "modal-company-prev", "modal-company-cin", "modal-company-state",
     "modal-company-date", "modal-company-capital",
     "modal-close-x", "modal-done-btn",
     "footer-cin-link", "footer-prev-link", "footer-filter-link",
    ].forEach((id) => { els[id] = document.getElementById(id); });

    els["search-input"]?.addEventListener("input", () => {
      state.query = els["search-input"].value;
      state.visibleCount = PAGE_SIZE;
      if (els["clear-search"]) els["clear-search"].hidden = !state.query;
      render();
    });
    els["clear-search"]?.addEventListener("click", clearSearch);
    document.addEventListener("keydown", onGlobalKeydown);

    document.querySelectorAll("[data-try-query]").forEach((chip) => {
      chip.addEventListener("click", () => {
        setQuery(chip.getAttribute("data-try-query") || "");
        els["directory-heading"]?.scrollIntoView?.({ behavior: "smooth", block: "start" });
      });
    });

    els["toggle-filters-btn"]?.addEventListener("click", () => {
      const open = els["filters-panel"].hidden;
      els["filters-panel"].hidden = !open;
      els["toggle-filters-btn"].setAttribute("aria-expanded", String(open));
      if (open) els["state-filter"]?.focus();
    });
    els["state-filter"]?.addEventListener("change", () => {
      state.selectedState = els["state-filter"].value;
      state.visibleCount = PAGE_SIZE;
      render();
    });
    els["status-filter"]?.addEventListener("change", () => {
      state.selectedStatus = els["status-filter"].value;
      state.visibleCount = PAGE_SIZE;
      render();
    });
    els["reset-filters-btn"]?.addEventListener("click", resetAll);
    els["empty-reset-btn"]?.addEventListener("click", resetAll);
    els["sort-select"]?.addEventListener("change", () => {
      state.sort = els["sort-select"].value;
      state.visibleCount = PAGE_SIZE;
      render();
    });
    els["company-list"]?.addEventListener("click", onCardActivate);
    els["company-list"]?.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") onCardActivate(event);
    });
    els["active-filters"]?.addEventListener("click", onRemoveFilter);
    els["empty-suggestions"]?.addEventListener("click", onSuggestionClick);
    els["show-more"]?.addEventListener("click", () => {
      state.visibleCount += PAGE_SIZE;
      render();
    });

    els["modal-close-x"]?.addEventListener("click", closeModal);
    els["modal-done-btn"]?.addEventListener("click", closeModal);
    els["company-modal"]?.addEventListener("click", (event) => {
      if (event.target === els["company-modal"]) closeModal();
    });
    els["company-modal"]?.addEventListener("close", () => {
      if (state.lastFocused && document.contains(state.lastFocused)) state.lastFocused.focus();
      state.lastFocused = null;
    });

    els["footer-cin-link"]?.addEventListener("click", () => els["search-input"]?.focus());
    els["footer-prev-link"]?.addEventListener("click", () => setQuery("Everline Foods Pvt Ltd"));
    els["footer-filter-link"]?.addEventListener("click", () => {
      if (els["filters-panel"]) els["filters-panel"].hidden = false;
      els["toggle-filters-btn"]?.setAttribute("aria-expanded", "true");
    });

    loadCompanies();
  }

  function setQuery(value) {
    if (els["search-input"]) els["search-input"].value = value;
    state.query = value;
    state.visibleCount = PAGE_SIZE;
    if (els["clear-search"]) els["clear-search"].hidden = !value;
    render();
  }

  function clearSearch() {
    setQuery("");
    els["search-input"]?.focus();
  }

  function resetAll() {
    state.selectedState = "";
    state.selectedStatus = "";
    state.sort = "best";
    if (els["state-filter"]) els["state-filter"].value = "";
    if (els["status-filter"]) els["status-filter"].value = "";
    if (els["sort-select"]) els["sort-select"].value = "best";
    setQuery("");
  }

  function onGlobalKeydown(event) {
    const modalOpen = els["company-modal"]?.open;
    if (event.key === "Escape") {
      if (modalOpen) { closeModal(); return; }
      if (state.query && document.activeElement === els["search-input"]) clearSearch();
      return;
    }
    const target = event.target;
    const typing = target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT");
    if (event.key === "/" && !typing && !modalOpen) {
      event.preventDefault();
      els["search-input"]?.focus();
      els["search-input"]?.select();
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    if (modalOpen) return;
    const cards = [...(els["company-list"]?.querySelectorAll("[data-open]") || [])];
    if (!cards.length) return;
    if (document.activeElement === els["search-input"] && event.key === "ArrowDown") {
      event.preventDefault(); cards[0].focus(); return;
    }
    const current = cards.indexOf(document.activeElement);
    if (current === -1) return;
    event.preventDefault();
    const next = event.key === "ArrowDown"
      ? cards[Math.min(current + 1, cards.length - 1)]
      : cards[Math.max(current - 1, 0)];
    next.focus();
    next.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
  }

  async function loadCompanies() {
    try {
      const response = await fetch("data/companies.csv");
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const text = await response.text();
      state.companies = prepareCompanies(parseCSV(text));
      if (!state.companies.length) throw new Error("No companies found in CSV");
      buildFilters();
      if (els["loading-state"]) els["loading-state"].hidden = true;
      render();
    } catch (error) {
      if (els["loading-state"]) els["loading-state"].hidden = true;
      if (els["error-state"]) {
        els["error-state"].hidden = false;
        els["error-state"].innerHTML = `
          <span class="material-symbols-outlined text-headline-lg text-light-on-surface-variant" aria-hidden="true">search_off</span>
          <h3 class="company-name font-title text-light-on-surface">We couldn’t load the company list</h3>
          <p class="font-body text-body-md text-light-on-surface-variant">The data file (<code>data/companies.csv</code>) could not be read. If you opened this page as a local file, please run it through a local server or the live link instead.</p>
          <button type="button" id="retry-load" class="mt-gutter-xs px-gutter-md py-gutter-xs rounded bg-light-primary-container text-light-on-primary-container font-label text-label-lg hover:bg-light-primary">Try again</button>`;
        document.getElementById("retry-load")?.addEventListener("click", () => window.location.reload());
      }
      if (els["search-status-text"]) els["search-status-text"].textContent = "Company list unavailable.";
    }
  }

  function countBy(key) {
    const counts = new Map();
    for (const company of state.companies) {
      const value = company[key];
      if (value) counts.set(value, (counts.get(value) || 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }

  function buildFilters() {
    const statusOrder = ["Active", "Strike Off", "Amalgamated", "Under Liquidation"];
    const statuses = countBy("status").sort((a, b) => {
      const ai = statusOrder.indexOf(a[0]); const bi = statusOrder.indexOf(b[0]);
      return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
    });
    if (els["state-filter"]) {
      els["state-filter"].innerHTML =
        `<option value="">All states</option>` +
        countBy("state").map(([name, count]) =>
          `<option value="${escapeHTML(name)}">${escapeHTML(name)} (${count})</option>`).join("");
    }
    if (els["status-filter"]) {
      els["status-filter"].innerHTML =
        `<option value="">All statuses</option>` +
        statuses.map(([status, count]) =>
          `<option value="${escapeHTML(status)}">${escapeHTML(status)} (${count})</option>`).join("");
    }
  }

  function currentResults() {
    const cacheKey = [state.query, state.selectedState, state.selectedStatus, state.sort].join("\u0000");
    if (state.resultsCache.key === cacheKey && state.resultsCache.results) {
      return state.resultsCache.results;
    }
    const searched = searchCompanies(state.companies, state.query);
    const filtered = applyFilters(
      searched,
      state.selectedState ? new Set([state.selectedState]) : new Set(),
      state.selectedStatus ? new Set([state.selectedStatus]) : new Set()
    );
    const sortKey = state.sort === "best" ? "relevance" : state.sort;
    const results = sortResults(filtered, sortKey, Boolean(state.query.trim()));
    state.resultsCache = { key: cacheKey, results };
    return results;
  }

  function render() {
    if (!state.companies.length) return;
    const results = currentResults();
    const visible = results.slice(0, state.visibleCount);
    const isFiltered = Boolean(state.query.trim() || state.selectedState || state.selectedStatus);
    const filterCount = (state.selectedState ? 1 : 0) + (state.selectedStatus ? 1 : 0);

    if (els["directory-count-badge"]) {
      els["directory-count-badge"].textContent = isFiltered
        ? String(results.length)
        : String(state.companies.length);
    }
    if (els["search-status-text"]) {
      els["search-status-text"].textContent = isFiltered
        ? `Showing ${results.length} matching ${results.length === 1 ? "record" : "records"}`
        : `Search across ${state.companies.length} company records`;
    }
    if (els["filters-badge"]) {
      els["filters-badge"].hidden = filterCount === 0;
      els["filters-badge"].textContent = String(filterCount);
    }
    renderActiveChips();

    if (els["company-list"]) {
      els["company-list"].innerHTML = visible.map((result) => companyCardHTML(result)).join("");
    }

    if (els["empty-state"]) {
      if (results.length === 0) {
        els["empty-state"].hidden = false;
        if (els["empty-heading"]) {
          els["empty-heading"].textContent = state.query.trim()
            ? `No companies found for “${state.query.trim()}”`
            : "No matching companies found";
        }
        const suggestions = state.query.trim() ? closestCompanies(state.companies, state.query) : [];
        if (els["empty-suggestions"]) {
          els["empty-suggestions"].innerHTML = suggestions.length
            ? `<span class="font-body text-body-sm text-light-on-surface-variant w-full">Closest company names:</span>` +
              suggestions.map((company) =>
                `<button type="button" data-suggestion="${escapeHTML(company.name)}" class="rounded-full border border-light-outline-variant bg-light-surface-container-lowest px-gutter-md py-gutter-xs font-body text-body-sm text-light-on-surface hover:border-light-primary hover:text-light-primary transition-colors duration-state-change">${escapeHTML(company.name)}</button>`).join("")
            : "";
        }
      } else {
        els["empty-state"].hidden = true;
      }
    }

    const hasMore = results.length > visible.length;
    if (els["show-more-wrap"]) els["show-more-wrap"].hidden = !hasMore;
    if (hasMore && els["showing-count"]) {
      els["showing-count"].textContent =
        `Showing ${visible.length} of ${results.length.toLocaleString("en-IN")} companies`;
    }
  }

  function renderActiveChips() {
    if (!els["active-filters"]) return;
    const chips = [];
    if (state.selectedState) chips.push({ kind: "state", value: state.selectedState });
    if (state.selectedStatus) chips.push({ kind: "status", value: state.selectedStatus });
    els["active-filters"].hidden = chips.length === 0;
    els["active-filters"].innerHTML = chips.map(({ kind, value }) =>
      `<span class="inline-flex items-center gap-gutter-xs rounded-full bg-light-secondary-container text-light-on-secondary-container px-gutter-md py-gutter-xs font-body text-body-sm">${escapeHTML(value)}
        <button type="button" data-remove-filter="${kind}" aria-label="Remove ${escapeHTML(value)} filter" class="inline-flex items-center justify-center w-4 h-4 rounded-full hover:bg-light-surface-container-lowest">×</button>
      </span>`).join("");
  }

  function onRemoveFilter(event) {
    const button = event.target.closest("[data-remove-filter]");
    if (!button) return;
    if (button.dataset.removeFilter === "state") {
      state.selectedState = ""; if (els["state-filter"]) els["state-filter"].value = "";
    } else {
      state.selectedStatus = ""; if (els["status-filter"]) els["status-filter"].value = "";
    }
    state.visibleCount = PAGE_SIZE;
    render();
  }

  function onSuggestionClick(event) {
    const button = event.target.closest("[data-suggestion]");
    if (!button) return;
    state.selectedState = "";
    state.selectedStatus = "";
    if (els["state-filter"]) els["state-filter"].value = "";
    if (els["status-filter"]) els["status-filter"].value = "";
    setQuery(button.dataset.suggestion);
  }

  function statusBadgeHTML(status) {
    const styles = {
      "Active": "bg-light-secondary-container text-light-on-secondary-container",
      "Strike Off": "bg-light-error-container text-light-on-error-container",
      "Amalgamated": "bg-[#ECE7F7] text-[#4B2E83]",
      "Under Liquidation": "bg-[#FFF3D6] text-[#7A4A00]",
    };
    const dots = {
      "Active": "bg-emerald-accent",
      "Strike Off": "bg-light-error",
      "Amalgamated": "bg-[#7C5CD6]",
      "Under Liquidation": "bg-[#D98E00]",
    };
    const cls = styles[status] || "bg-light-surface-container-high text-light-on-surface-variant";
    const dot = dots[status] || "bg-light-outline";
    return `<span class="status-pill inline-flex items-center gap-gutter-xs rounded-full ${cls} font-label shrink-0"><span class="w-1.5 h-1.5 rounded-full ${dot}" aria-hidden="true"></span>${escapeHTML(status)}</span>`;
  }

  function companyCardHTML({ company, matchedOn }) {
    const prevLine = company.old_name
      ? `<p class="company-prev font-body text-light-on-surface-variant text-balance">Previously <span class="font-semibold">${highlightText(company.old_name, state.query)}</span></p>`
      : "";
    const matchNote = matchedOn && state.query.trim()
      ? `<p class="company-match font-body text-light-primary">${escapeHTML(matchedOn)}</p>`
      : "";
    return `<div role="button" tabindex="0" data-open="${escapeHTML(company.company_number)}"
        aria-label="View record for ${escapeHTML(company.name)}"
        class="company-card w-full rounded-md bg-light-surface-container-lowest border border-light-outline-variant flex items-center justify-between gap-gutter-md cursor-pointer transition-colors duration-state-change ease-state-change hover:border-light-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary">
      <div class="card-main flex items-center min-w-0 flex-1">
        <div class="card-icon rounded bg-light-secondary-container text-light-on-secondary-container flex items-center justify-center shrink-0">
          <span class="material-symbols-outlined text-title-lg" aria-hidden="true">apartment</span>
        </div>
        <div class="card-body flex flex-col min-w-0 flex-1">
          <div class="company-title-row">
            <h3 class="company-name font-title text-light-on-surface">${highlightText(company.name, state.query)}</h3>
            ${statusBadgeHTML(company.status)}
          </div>
          ${prevLine}
          <p class="company-cin font-mono text-light-on-surface-variant">CIN ${highlightCompanyNumber(company.company_number, state.query)}</p>
          <div class="company-meta-row flex flex-wrap items-center text-light-on-surface-variant">
            <span class="company-meta inline-flex items-center gap-gutter-xs font-body">
              <span class="material-symbols-outlined text-body-md" aria-hidden="true">location_on</span>${escapeHTML(company.state)}
            </span>
            <span class="company-meta inline-flex items-center gap-gutter-xs font-body tabular-nums">
              <span class="material-symbols-outlined text-body-md" aria-hidden="true">calendar_today</span>${escapeHTML(formatMonthYear(company.incorporated))}
            </span>
          </div>
          ${matchNote}
        </div>
      </div>
      <span class="card-arrow rounded border border-light-outline-variant bg-light-surface-container-low text-light-on-surface-variant inline-flex items-center justify-center shrink-0" aria-hidden="true">
        <span class="material-symbols-outlined text-title-md">north_east</span>
      </span>
    </div>`;
  }

  function onCardActivate(event) {
    const card = event.target.closest("[data-open]");
    if (!card) return;
    if (event.type === "keydown") event.preventDefault();
    const company = state.companies.find((c) => c.company_number === card.dataset.open);
    if (company) openModal(company, card);
  }

  function openModal(company, trigger) {
    state.lastFocused = trigger || document.activeElement;
    if (els["modal-company-name"]) els["modal-company-name"].textContent = company.name;
    if (els["modal-company-status"]) els["modal-company-status"].innerHTML = statusBadgeHTML(company.status);
    if (els["modal-company-prev"]) {
      if (company.old_name) {
        els["modal-company-prev"].textContent = "Previous name: " + company.old_name;
        els["modal-company-prev"].hidden = false;
      } else {
        els["modal-company-prev"].textContent = "";
        els["modal-company-prev"].hidden = true;
      }
    }
    if (els["modal-company-cin"]) els["modal-company-cin"].textContent = company.company_number;
    if (els["modal-company-state"]) els["modal-company-state"].textContent = company.state;
    if (els["modal-company-date"]) els["modal-company-date"].textContent = formatDateLong(company.incorporated);
    if (els["modal-company-capital"]) els["modal-company-capital"].textContent = formatCapitalExact(company.paid_up_capital_inr);
    const modal = els["company-modal"];
    if (modal) {
      try {
        if (typeof modal.showModal === "function") { if (!modal.open) modal.showModal(); }
        else modal.setAttribute("open", "");
      } catch { modal.setAttribute("open", ""); }
      els["modal-close-x"]?.focus();
    }
  }

  function closeModal() {
    const modal = els["company-modal"];
    if (!modal || !modal.open) return;
    try {
      if (typeof modal.close === "function") { modal.close(); return; }
      throw new Error("no dialog close");
    } catch {
      modal.removeAttribute("open");
      if (state.lastFocused && document.contains(state.lastFocused)) state.lastFocused.focus();
      state.lastFocused = null;
    }
  }
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    normalizeText, tokenize, editDistance, tokenScore, scoreCompany,
    searchCompanies, closestCompanies, applyFilters, sortResults, parseCSV,
    formatCapitalShort, formatCapitalExact, formatDate, formatDateLong, formatMonthYear, statusClass,
    highlightText, highlightCompanyNumber, prepareCompanies, PAGE_SIZE,
  };
}
