# CB Recap

Login-protected app for the per-Doctor-Code CB recap. This repository holds only the app page (`index.html`); all data lives in a Supabase database and can be read only by users the admin has added.

- `index.html`: the built app (libraries inlined).
- `source/`: app.html + core.js (recap logic), schema.sql (database and access rules), manage-users.ts (Supabase edge function), build.py.
