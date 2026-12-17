# Practice prospects (data only)

Setter Desk reads `practice/setter-prospects.json` from this branch at run time, so new practice prospects go live without a redeploy. Nothing here deploys anything.

Weekly (Sunday) update: append new entries to `prospects`, each with a new unique `id`, `difficulty` (easy, medium or hard), `added` (YYYY-MM-DD) and `sourceWeek`, plus the same fields as the others (name, gender, age, city, tz, card, persona, facts, a, o, fit). Made-up names only. Never delete an entry: the newest `pool[difficulty]` active entries of each difficulty are used and older ones retire on their own, keeping their scores. Set `"retired": true` to retire one early.
