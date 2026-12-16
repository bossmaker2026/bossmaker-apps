# Study Desk source (v3.1.0, Dec 15, 2026)

study-desk/index.html is the whole app. It was built from v2.2.2 plus the modules below.
The build script and base file are not stored here. For later changes, edit study-desk/index.html directly and bump the version.

- src/geo_a.js, geo_b.js, geo_c.js: geometry engine (drawing, questions, lessons, theorem journal)
- src/chem_add.js: Chemistry Test 3 units
- src/wh3.py: History unit 3 bank
- tests/check_geo.js: re-derives every geometry answer from the drawn coordinates (`node tests/check_geo.js geo.js 300`, where geo.js is the three geo files joined)
- tests/check_chem.js: recounts electrons, atoms and charges
- tests/audit_pictures.js: renders every geometry type in Chrome and looks for labels touching lines or each other
- tests/smoke3.js: runs whole lessons in Chrome

Sign-in: study-desk/_worker.js lets in only Cloudflare Access users listed in the ALLOWED_EMAILS setting. Settings live in Cloudflare, not here.

## v3.1.0
- Progress is saved to Cloudflare KV (binding STUDY, namespace bm-study-desk) through /api/state in _worker.js, so it follows the student to any device and a parent sees it from theirs. A stale device gets the newer copy instead of overwriting it. One backup is kept per day for 30 days (keys backup:YYYY-MM-DD).
- Two-minute start, lab/support log, skip-and-return on readiness tests with blanks counted, matching-corner colors after answers (src/v310.js).
- tests/sync.mjs runs the real worker with signed test tokens and two browsers: `node tests/sync.mjs <path to _worker.js copied as .mjs> ../study-desk/index.html`
- tests/features.js covers the v3.1.0 features.
