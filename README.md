# Web GIS (rewrite)

Ground-up rewrite of the wind farm prospecting Web GIS (Victoria, Australia).
Old app (v6.12, Python/QGIS) keeps running at http://127.0.0.1:8796/ until this one is approved.

- `docs/decisions.md` – what the owner decided (read first)
- `docs/architecture.md` – structure and contracts between parts
- `docs/spec/` – what the app must do, area by area
- `docs/history/` – extracted request history (local only, not committed)
- `app/` – TypeScript app (MapLibre front end + small local server)
- `tools/` – Python data preparation (GIS data -> map tiles)
- `catalog/` – layer catalogue the app reads

All outputs are preliminary prospecting information only.
