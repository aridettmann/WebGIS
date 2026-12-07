# Running the app

Node 26 lives at `C:\Users\ari.dettmann_bec\code\tools\node` and is not on PATH. In Git Bash, prefix commands:

```bash
cd /c/Users/ari.dettmann_bec/code/web-gis
export PATH="/c/Users/ari.dettmann_bec/code/tools/node:$PATH"
npm install          # once
```

## The code: GitHub (private)

The code is on GitHub (private): https://github.com/aridettmann/WebGIS, branch `main`. Run `git pull` before work
and `git push` after. Only the laptop publishes to coworkers (`Send update to coworkers.cmd`), and only after the
owner's OK. Not in git (each computer keeps its own): `webgis.config.json` (start from `webgis.config.example.json`),
`*.local.json` (this computer's AOI ids for the check scripts and starting editor layers) and `docs/data/`.
Check every diff for AOI names, ids, areas, PFIs, landowner details, e-mails, phone numbers and tokens before pushing.

## Production (what the owner uses)

```bash
npm run build        # type-checks and builds app/web/dist
npm start            # serves app + tiles + API on http://127.0.0.1:8800
```

To leave it running in the background on Windows (PowerShell):

```powershell
Start-Process -FilePath "C:\Users\ari.dettmann_bec\code\tools\node\node.exe" `
  -ArgumentList "app/server/src/main.ts" `
  -WorkingDirectory "C:\Users\ari.dettmann_bec\code\web-gis" -WindowStyle Hidden `
  -RedirectStandardOutput "C:\Users\ari.dettmann_bec\code\web-gis\logs\server.out.log" `
  -RedirectStandardError  "C:\Users\ari.dettmann_bec\code\web-gis\logs\server.err.log"
```

Stop it with `node tools/keep_running.mjs stop` (see below). Without the watchdog,
`Get-NetTCPConnection -LocalPort 8800 -State Listen | % { Stop-Process -Id $_.OwningProcess }` also works, but the
watchdog would start it again a few minutes later.

### Opening it like an app (Start menu and Desktop, no black window)

Owner, 3 Dec 2026: the same way in as coworkers. `tools/owner-shortcuts.ps1` (run once from the main checkout:
`powershell -NoProfile -ExecutionPolicy Bypass -File tools\owner-shortcuts.ps1`, `-DryRun` to only see what it would do)
makes `Desktop\Web GIS.lnk` (the old one is copied to `logs\shortcut-backup\` first) and
`Start menu\Programs\WebGIS.lnk` (Windows key, type `webgis`), both with the Web GIS icon
(`tools/coworker/icon/webgis.ico`). They run `tools/owner-open.vbs` through `wscript.exe`: if 8800 answers it opens the
app in its own Edge app window (`msedge --app`; the default browser without Edge); otherwise it shows the "Starting Web
GIS" page (`tools/coworker/starting.html`, which goes to the app when it answers) and runs `Start Web GIS.cmd` hidden
(`WEBGIS_NOBROWSER=1`, `WEBGIS_HIDDEN=1`: it never waits for a key); if that fails a message window names
`logs\server.err.log`.

### Keeping it running (starts at sign-in, restarts if it stops)

Added 30 Nov 2026 after a reboot left "127.0.0.1 refused to connect". `tools/keep_running.mjs` (run by the portable
Node) is a small watchdog; the logic is `tools/coworker/watchdog.mjs`, shared with coworker installs
(docs/dev/coworker-setup.md).

```powershell
cd C:\Users\ari.dettmann_bec\code\web-gis
..\tools\node\node.exe tools\keep_running.mjs install   # make the sign-in task and start the watchdog now
..\tools\node\node.exe tools\keep_running.mjs status    # task, watchdog, server
..\tools\node\node.exe tools\keep_running.mjs stop      # stop the server; the watchdog pauses
..\tools\node\node.exe tools\keep_running.mjs remove    # turn it all off (the server is left running)
```

- **The sign-in item** is a Task Scheduler task for this Windows user only, **"Web GIS (keep running)"** (no
  administrator rights: a task with an "any user" sign-in trigger is refused on this laptop, one for this user is
  not). Triggers: at sign-in, and every 5 minutes (which brings back a watchdog that ended; a second watchdog exits at
  once). It runs `wscript.exe tools\coworker\run-hidden.vbs <node.exe> tools\keep_running.mjs run`, so no window
  appears; if VBScript is ever switched off, `conhost.exe --headless` is used instead, and if Task Scheduler refuses, a
  shortcut in the user's Startup folder (sign-in only). Battery does not stop it; normal priority.
- **How a restart is decided**: `GET /api/health` every minute with a 10 s limit. One missed answer does nothing (a big
  request can hold the server 10-20 s). After **3 missed answers in a row** (about 2-3 minutes) the watchdog looks at
  what listens on 8800: nothing → start the server; this repo's server (command line contains `app/server/src/main.ts`
  or `web-gis\app\server\src\main.ts`) → stop it, then start it; anything else → left alone and noted in the log.
  When the watchdog itself starts (at sign-in) and nothing listens on 8800, the server is started at once. Only port
  8800 is watched: the old app (8796) and test servers are never touched. It never opens a browser.
- **Starting** is done as `Start Web GIS.cmd` does: hidden, `logs\server.out.log` / `server.err.log`, the last run's
  logs kept as `*.previous.log`.
- **Stopping on purpose**: `keep_running.mjs stop` writes `logs\watchdog.paused` and stops the server. The watchdog
  leaves it stopped until `Start Web GIS.cmd` is opened (it deletes the file) or the laptop restarts (a pause written
  before the last start-up is ignored).
- **One watchdog**: it holds a named pipe (`\\.\pipe\webgis-keep-running-<id of the repo folder>`), which Windows frees
  when the process ends, so there is no stale lock file. `status` and `remove` talk to it through that pipe.
- **Log**: `logs\watchdog.log` (starts, missed answers, restarts, pauses; healthy checks are not logged), at most about
  1 MB, then it becomes `logs\watchdog.previous.log`.
- **Turning it off**: `node tools\keep_running.mjs remove` deletes the task (and any Startup shortcut) and ends the
  watchdog. Or delete "Web GIS (keep running)" in Task Scheduler and end the `node.exe ... keep_running.mjs run` process.

### Publishing an update (owner's copy, then coworkers)

1. Add a line at the top of `app/web/src/whatsNew/updates.ts` for each change a user would notice ("What's new"
   button at the bottom of the map; plain words, no file names or personal details; details in
   docs/dev/coworker-setup.md, "Add a line to What's new first").
2. `npm run build` (the owner's copy picks it up on the next page load).
3. "Send update to coworkers.cmd" (`python tools/make_coworker_package.py --publish`). It reminds you, without
   stopping, when What's new is older than the newest commit.

A rebuild (`npm run build`) is picked up by a running server on the next page load; no restart needed.
The catalogue (`catalog/layers.json`) is re-read on every `/api/catalog` request, so newly built tiles appear on reload.

## Development

```bash
npm run dev          # server on 8800 + Vite on http://127.0.0.1:5173 (proxies /api and /tiles)
npm test             # Vitest: server routes and the pure map/legend/state logic
npm run typecheck
```

## Configuration: `webgis.config.json`

| Key | Meaning |
|---|---|
| `port`, `host` | Where the server listens (127.0.0.1 only). |
| `tilesDir` | Folder of `*.pmtiles` (outside the repo and OneDrive). |
| `catalogPath` | Layer catalogue written by `tools/build_tiles.py`. |
| `webDistDir` | Built web app. |
| `sharedDataDir` | SharePoint-synced folder for shared work. Not used yet. |
| `landIndexPath` | Land index (`tools/build_land_index.py`). |
| `dwellingIndexPath` | Dwelling candidate index (`tools/build_dwelling_index.py`). Optional: without the file the server starts and the dwelling features say they are unavailable. |
| `addressIndexPath` | Optional. Address index (`tools/build_address_index.py`). Without it the address search box is hidden and properties show no street addresses. |
| `faunaIndexPath` | Optional. Bird and bat records index (`tools/build_fauna.py`). Without it the Birds & bats tile stays greyed. |
| `referenceDir` | Optional. Local copies of the reference layers (`tools/build_reference_copies.py`); default `web-gis-data/reference`. With them the reference sections, category rules, parcel listings and the export do not need the OneDrive data folders. |
| `cacheDir` | Optional. Raw answers from outside services (Global Wind Atlas), default `<sharedDataDir>/../cache`. |
| `windRosesPath` | Optional. 150 m wind roses built by `node tools/download_barra_wind.ts --build`; default `<folder of landIndexPath>/wind-roses.json`. Without it the Wind section works as before (no automatic rose). |
| `activityPublicKeyPath` | Optional. The owner's public key for Team activity; without it nothing is written to the team's Activity folder (docs/dev/team-activity.md). |
| `teamActivityViewer` | Owner's computer only: `{ "enabled": true, "login": "<Windows login>", "privateKeyPath": "<outside OneDrive and the repo>" }` shows "Team activity" in the initials menu. Never in git. |
| `activityDir` | Optional (tests): the Activity folder; default `Activity` beside the shared store. |
| `outside.globalWindAtlas` | `true` lets the server ask Global Wind Atlas for wind roses (owner approved 21 Nov 2026). Off when missing. |

## Endpoints

- `GET /api/health` – `{ ok, tilesDir, catalog, webApp }` (booleans: do they exist).
- `GET /api/catalog` – the catalogue; each layer's `built` is true only if the catalogue says so and its tile file exists. 503 if the catalogue is missing.
- `GET /tiles/<file>.pmtiles` – static file with HTTP Range support (206).
- AOI, land, draft and dwelling endpoints: `docs/aoi-model.md` (`GET /api/dwelling-candidates?bbox=…`,
  `POST /api/aois/:id/variations/:vid/dwellings`). New routes need a server restart.
- `POST /api/aois/:id/variations/:vid/wind/bom { replace? }` – saves the Bureau of Meteorology rose of the nearest
  square from `windRosesPath` (no outside request). Tool: `node tools/download_barra_wind.ts --probe | --dry-run`,
  the download (resumable, into web-gis-data/downloads/barra-wind), then `--build`.
- `POST /api/terrain/grid { boundary }` – ground elevations (and mean 150 m wind) around an AOI for terrain screening,
  from `<tilesDir>/ground-elevation.values`; 503 `no-elevation` when that file is missing.

## Where things live in `app/web/src`

- `catalog/` – catalogue types; `tree.ts` = nested layer tree, saved-order merge, and list order = draw order.
- `state/` – `view.ts` (saved per-user view and its pure rules), `store.ts` (Zustand), `persist.ts` (the only storage access).
- `map/` – `layerSpecs.ts` (catalogue → MapLibre, pure), `shading.ts` (old-app per-feature colours), `layerSync.ts` (adds/updates layers and enforces draw order), `MapController.ts` (the map and its events), basemaps.
- `layers/` – layer panel, category list, Edit appearance and colour wheel.
- `legend/`, `identify/`, `tools/` – legend, Identify, Google Earth.
- `aoi/` – AOI list, AOI view, AOI map styling, AOI actions.
- `editor/` – Create AOI and Edit layout (one selection mode):
  - `draft.ts` – the draft (docs/aoi-model.md shape) and the pure click / undo rules;
  - `preview.ts` – keeps one `LayoutSession` of `@webgis/geometry` equal to the draft (only the change is recalculated); `engine.ts` is the only import of the geometry module;
  - `draftSync.ts` – debounced, strictly ordered `PUT/DELETE /api/draft` (a late save can never bring back a deleted draft);
  - `editorActions.ts` – start/resume, clicks, shape loading from `/api/land/properties`, Finish/Cancel and saving;
  - `editorMap.ts` – the selection-mode map layers (pure): selection, drawing sketch and rubber band, split
    preview, hovered "other land"; `MapController` hides every other layer while editing without touching the saved layer choices;
  - `editorState.ts` – editor state incl. the tool (`select` / `draw` / `split`), the sketch, the split step and "other land" rows;
  - `sketchCursor.ts` – the mouse position while drawing (only the hint box re-renders on mouse moves);
  - `EditorPanel.tsx`, `CreateAoiDialog.tsx`, `FinishDialog.tsx`.
  - In the browser console, `__webgisEditTimings()` lists how long each preview update took (ms).
- `safety/` – safeguards for the big layers: heavy-layer rule, safe start after a page that never
  finished loading (its own localStorage key, `webgis.loading.v1`), stall watchdog and its messages
  (see `docs/dev/performance.md`). `map/backgroundWork.ts` keeps the legend/colour work after each pan
  bounded. `ui/ErrorBoundary.tsx`. In the browser console, `__webgisPerf()` lists recent long tasks
  and background-work timings.
- `styles/tokens.css` – all design tokens.
- `whatsNew/` – the "What's new" button and panel (`WhatsNew.tsx`), the list of updates (`updates.ts`, newest first;
  the one file to add to) and the pure parts (`entries.ts`: order, day groups, the unseen dot, this browser's
  `webgis.whatsNew.lastSeen.v1` in localStorage).

## Trying changes without touching real AOIs

Never test against `web-gis-data/shared/aois` (the owner's work) or restart the server on 8800 (the keep-running
watchdog would also start it again within a few minutes). Instead:

1. Copy `web-gis-data/shared/aois` to a temporary folder.
2. Write a config like `webgis.config.json` with another `port` (e.g. 8801), `sharedDataDir`/`localDataDir`
   pointing at temporary folders and `webDistDir` at a separate build (`npx vite build --outDir <temp>/dist` from `app/web`).
3. Start it with a small script that calls `loadConfig(<that file>)` and `buildApp(config)` from `app/server/src`
   (`node <script>.ts <config>`), and stop it afterwards.

## Backups and how to restore one

"Back up now" (All AOIs tab > More) copies the whole shared folder (AOIs and their versions, titles, research,
ownership, orders, plans, saved views, slides, suggestions) to a new folder
`<data folder>/backups/<YYYY-MM-DD_HHMMSS>/shared/` (the data folder is the one that holds `sharedDataDir`, e.g.
`C:\Users\<you>\code\web-gis-data\backups`). It never writes into an existing folder (a second backup in the same
second gets `-2`), and the app shows where it went. The indexes, tiles and reference copies are not in it: they can
be rebuilt from their sources.

To restore:
1. Stop the server (`node tools\keep_running.mjs stop`, which also pauses the watchdog).
2. Rename the current shared folder (e.g. `shared` to `shared-before-restore-<date>`); do not delete it.
3. Copy `backups/<chosen date>/shared` to where the shared folder was (the `sharedDataDir` of webgis.config.json).
4. Start the server and open the app; check a few AOIs. If the shared folder is synced (SharePoint/OneDrive), let the
   sync finish before anyone else opens the app, and tell the team which date was restored.
To bring back just one file (one AOI's version, one title), copy that file from the backup over the same path instead.
