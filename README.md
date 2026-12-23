# FileSure — Company Search

A fast, typo-tolerant company search page over FileSure's 600-company sample dataset, built for the **FileSure AI Builder Intern** assignment. Designed for chartered accountants, lawyers, and business owners to find and distinguish similar companies at a glance on both desktop and mobile.

**[Live Demo](https://filesure-company-search-yaseen.vercel.app/)** · **[Repository](https://github.com/yaseenashu-18/filesure-sample-search)**

## Features

- **Typo-tolerant search** across company names, previous names, and company numbers (CIN) in memory.
- **Match highlighting** in yellow for exact/partial matches and green for typo matches, with labels for old-name matches.
- **Filters & sorting** by state and status (with counts), removable active-filter chips, and sorting by best match, name, date, or paid-up capital.
- **Clear result cards & modal** showing status label, CIN, state, incorporation date, previous name, and paid-up capital.
- **Responsive & accessible** with 20-at-a-time pagination, keyboard shortcuts (`/` to focus, `Esc` to clear or close), `aria-live` updates, and reduced-motion support.

## Search Ranking

Matches are ranked from strongest to weakest:

1. **Company number** — Exact, prefix, then substring (tolerates one wrong character in long partial numbers).
2. **Full phrase** — Exact, prefix, then substring across current and old names.
3. **Per-word matching** — Uses Damerau–Levenshtein distance (e.g., `Chandkia` → `Chandika` counts as one edit): exact (`100`) > prefix (`85`) > substring (`70`) > 1-edit typo (`58`) > 2-edit typo for long words (`42`).

Generic words (`Private`, `Limited`, `India`, etc.) carry reduced weight, short words are not fuzzy-matched to limit false positives, and old-name matches rank slightly below current names.

## Dataset

Powered directly by `data/companies.csv` (600 sample records, no external APIs):

| Detail | Value |
| --- | --- |
| **Records** | 600 companies across 10 states (90 with previous names) |
| **Statuses** | Active (339), Amalgamated (91), Strike Off (85), Under Liquidation (85) |
| **Columns** | `company_number`, `name`, `old_name`, `state`, `incorporated`, `status`, `paid_up_capital_inr` |

## Tech Stack

- **Vanilla HTML, CSS, and JavaScript** — No build step or framework overhead. The CSV is parsed once into a normalized in-memory index, with event delegation, cached results, and 20-item pagination keeping search and scrolling responsive.
- **Tailwind CSS (Play CDN) & Google Fonts** — Preserves the design tokens (`Archivo`, `Lato`, `Source Code Pro`, and `Material Symbols`) without a local build step.

## Project Structure

```text
├── data/companies.csv   # 600-company sample dataset
├── tests/
│   ├── search.test.js   # Search, ranking, filter & parser checks
│   └── dom.test.js      # UI & end-to-end DOM checks (jsdom)
├── index.html
├── styles.css
├── app.js
└── vercel.json          # Cache headers
```

## Run Locally & Test

Serve the folder locally (opening `index.html` via `file://` blocks CSV fetching in most browsers):

```bash
python3 -m http.server 8000
# Open http://localhost:8000
```

Run the tests:

```bash
node tests/search.test.js   # 30 checks: CSV, search, ranking, filters, highlight, sort
npm install jsdom           # One-time setup for DOM tests
node tests/dom.test.js      # 23 checks: layout, CSV load, search, filters, modal, keyboard
```

## Future Improvements

- Search-as-you-type suggestions dropdown with keyboard navigation
- Shareable URL state (`?q=…&state=…`)
- Phonetic matching and Hindi transliteration support
- Side-by-side comparison tray for near-duplicate companies
- Server-side search for larger datasets

---

Built by [yaseenashu18](https://github.com/yaseenashu-18)
