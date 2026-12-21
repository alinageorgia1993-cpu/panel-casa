# Project instructions

* This repository is a static Spanish-language household dashboard with its Cloudflare Worker API in `worker.js`.
* Preserve the Atardecer visual design and iPad Air 1 / iOS 12.5.7 compatibility. Prefer ES5-compatible JavaScript and CSS that avoids unsupported modern APIs.
* Keep application logic in `index.html` unless a change belongs at the external API boundary in `worker.js`.
* Keep all HTTP handling in `worker.js`: `/api/hermes` proxies Hermes, `/api/tasks` uses D1, and `/api/tapo/monthly` prepares Tapo monthly energy data.
* Preserve existing API response shapes for dashboard consumers. Use explicit JSON error objects for task API failures.
* Validate user input in both the browser and the Worker; never trust IDs, categories, dates, priorities, recurrence values, or JSON arrays.
* Do not change production D1 data or deploy automatically. Use preview/local configuration for validation.
* Do not add secrets to source. CORS origins and API credentials must come from configuration or environment bindings.
* Add or update migrations when changing the D1 schema; keep migrations forward-only and ordered.
* There is no package manifest or configured test suite. Run `node --check worker.js` and inspect `index.html` for syntax/structure before committing.
* For a Cloudflare check, use `npx wrangler dev --local` when Wrangler is available; do not apply migrations to production databases.
* Offers in `data/ofertas.json`: always write product names, descriptions, sources and offer text in Spanish. Translate Dutch or other-language retailer wording before saving; keep only proper brand and store names unchanged.
