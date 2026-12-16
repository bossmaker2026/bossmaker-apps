# Study Desk source (v3.0.0, Dec 15, 2026)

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
