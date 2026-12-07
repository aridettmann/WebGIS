# Web GIS for a coworker: install set, shared store, updates

How the owner gives a coworker the app, keeps it up to date, and shares one set of AOIs. Decided 21-22 Nov 2026
(docs/decisions.md, "Coworker copies"). All outputs remain preliminary prospecting information.

## The idea

- Each person runs **their own install** of the app and the map data on their own laptop, in
  `%USERPROFILE%\WebGIS`: fast, and it works when the owner's laptop is off. There is no link to the owner's laptop
  and no sign-in (the server has no login, the store holds private landowner details, the laptop sleeps, and company
  firewalls are not ours to open).
- One team folder on the company SharePoint / OneDrive, synced to each laptop, holds two folders side by side:
  - `Install\`: the **install set** (what installs and updates the app; a few big files);
  - `Shared store\`: the team's work (AOIs, slides, landowner records, saved views, suggestions). Every install points
    its `sharedDataDir` at it. Names in the app are the Windows sign-in names.

## The install set

Made by `tools/make_coworker_package.py` (standard library Python, on the owner's laptop):

| File | What |
|---|---|
| `manifest.json` | version (date and time), the app's git revision, and size + SHA-256 of every file below (plus the owner-side `source` keys) |
| `Install or update Web GIS.vbs` | the one thing the coworker double-clicks (from `tools/coworker/setup.vbs`): opens the setup window with no black window |
| `setup-window.ps1` | the setup window (PowerShell WinForms, run hidden): waits for OneDrive, unpacks Node, runs the installer, shows progress |
| `webgis.ico` | the app's icon (the setup window's; installed beside the app for the shortcuts) |
| `installer.mjs` | what it runs (with the install's own Node) |
| `READ ME FIRST.txt` | plain words for the coworker |
| `app.zip` | server source, the built web app (`app/web/dist` as it is: what is live; it is not rebuilt), geometry, catalogue, the server's run-time node_modules (types, docs and source maps left out), `webgis.config.json` with paths relative to the app folder, `launch.mjs`, `installer.mjs`, `geometry-hooks.mjs`, `watchdog.mjs`, `run-hidden.vbs`, `starting.html`, `webgis.ico` |
| `node.zip` | the portable `node.exe` |
| `activity-key.pem` | the owner's PUBLIC key for Team activity (from `<data>/keys/activity-public.pem`, made once by `tools/make-activity-key.mjs`); copied into the install folder; left out when not made (docs/dev/team-activity.md) |
| `data\tiles\…`, `data\index\…`, `data\reference\…`, `data\derived\…` | map data, one plain file each, so an update replaces single files |

Never in a set: the shared store, `local\`, `downloads\`, `backups\`, `work\`, older tile builds, `land-interim.sqlite`.
The owner's Windows user name is removed from text metadata of copied indexes, GeoPackages and `reference.json`; the
tool lists any data file whose content still mentions it.

The zips are made byte-for-byte the same from the same files (fixed times, sorted names), so an unchanged app gives an
unchanged `app.zip`. A set is about 12.4 GB in some 75 files; the longest path inside it is short
(`data\reference\cultural-heritage-sensitivity.gpkg`), so a synced base path of 125-140 characters is fine.

### Commands (owner)

```
python tools/make_coworker_package.py --new             # a new set: <data>\transfer\web-gis-install-<date> (never overwrites)
python tools/make_coworker_package.py --dest "<folder>" # make or update a set in any folder
"Send update to coworkers.cmd"                           # (repo root) update the set named in the setting below
add --dry-run to see what would change
```

- **Setting:** `C:\Users\ari.dettmann_bec\code\web-gis-data\coworker-install-folder.txt`, one line: the synced
  `…\3 Web GIS\Install` folder. Without it, "Send update" says politely what to do and writes nothing; it
  also refuses a folder that is not an install set (no `manifest.json`).
- **Only what changed is copied:** each file's checksum is compared with the set's manifest (checksums of the sources
  are cached on the owner's laptop by size and time, so 12 GB is not re-read each time). The tool prints what changed
  and how many MB first. Nothing changed: "Already up to date", nothing copied, the version stays. Each file is written
  as `<name>.part` and renamed; `manifest.json` is written last, so a coworker never sees a version before its files.
- It ships whatever is in `app/web/dist` (what is live). Run it as the last step of every publish of the live app.
- **Add a line to What's new first** (3 Dec 2026). The app's "What's new" button (bottom of the map) reads
  `app/web/src/whatsNew/updates.ts`: one line per update, `{ date: 'YYYY-MM-DD', title: '…' }` with optional `section`
  and `details`, newest at the top, plain words for a business-development user (what they can now do; no file names,
  code words, commit hashes, personal details or landowner names; merge small changes of one day). The list is built
  into the web app, so the order of a publish is: add the line(s), `npm run build`, then "Send update to coworkers".
  `--publish` prints a reminder (it does not stop) when the newest What's new date is older than the newest commit;
  if it shows, add the line, build and send again. Everyone sees a dot on the button until they open it.

## One setup link, no black windows, an app icon (3 Dec 2026)

Owner: "lets also try and make the sharing simpler", "no command promt screen ... because that scares some people", "an
Icon will show up on the home screen ... press windows and type webGIS", "make that how I interact with it as well".

- **The setup link** makes OneDrive sync the `3 Web GIS` team folder. Microsoft documents the **Sync** button and the
  library ID it copies (`tenantId=…&siteId=…&webId=…&listId=…&webUrl=…&version=1`, "Configure team site libraries to
  sync automatically", learn.microsoft.com/sharepoint/use-group-policy) but not the `odopen://sync/?…` link the Sync
  button opens, so the link is built from that same IDs plus `folderId`; it is untested on a coworker's laptop. The
  documented fallbacks need no link format at all: open the `3 Web GIS` folder in SharePoint and click **Sync** (or
  **Add shortcut to My files**). The rest works the same whichever way the folder arrives. The IDs and the exact link
  are in the report of 3 Dec 2026 (`code\web-gis-setup-link-report.md`), read from this laptop's OneDrive settings.
- **One more double-click**: `READ INSTRUCTIONS ⬇ then double-click to INSTALL Web GIS` at the top of the team folder (`make_coworker_package.py` keeps it there,
  next to `Install` and `Shared store`, when it updates a set whose parent has `Shared store`) or `Install or update
  Web GIS` in `Install`: the same `setup.vbs`. It runs `setup-window.ps1` hidden; if OneDrive has not brought that file
  yet it waits a minute, then says to try again in a message box.
- **No console window anywhere** for a coworker: the setup window is a normal window; the installer, launcher, server,
  watchdog (Task Scheduler, through `run-hidden.vbs`), stop and the auto-start switches run hidden; messages come in
  message windows and are kept in `private\logs\launcher.log` (`[setup]`, `[install]`, `[start]`, ...).
  `Start Web GIS.cmd` no longer has `pause`/`timeout` (its lines up to the node call are unchanged, as they must be).
- **Shortcuts** (`installer.mjs` `makeShortcuts`, this user only, never two of one name): `Web GIS` on the Desktop and
  `WebGIS` in the Start menu (`%APPDATA%\Microsoft\Windows\Start Menu\Programs`), and in the install folder `Stop Web
  GIS`, `Turn auto-start off`, `Turn auto-start on` (replacing the older `.cmd` files, which are deleted). All have the
  Web GIS icon and run `wscript //B run-hidden.vbs …` (or `conhost --headless …` where VBScript is off). The install
  folder gets copies of `run-hidden.vbs` and `webgis.ico` beside `app\`, so the shortcuts work while an update swaps the
  app folder. Every install or update makes them again (re-creating any that are missing); a start does it when
  `private\shortcuts.json` is from an older kind or a shortcut is missing (installs updated by an older launcher).
- **The app window**: `launch.mjs` opens `msedge --app=http://127.0.0.1:8800/` (its own taskbar button and the Web GIS
  icon as favicon), the default browser if Edge is missing (`WEBGIS_BROWSER=default` forces it). When the app has to
  be started it first shows `app\starting.html` ("Starting Web GIS ..."), which goes to the app by itself when it
  answers, so a click always shows something at once.
- **The icon**: `tools/coworker/icon/` (`make_icon.py` draws it: a white turbine on a teal-to-blue map tile with contour
  lines and an amber map-pin ring; `webgis.svg` and the simplified `webgis-small.svg` for 16-32 px; `webgis.ico` with
  16, 24, 32, 48, 64, 128 and 256 px; `webgis-preview.png`). The web app's favicon is the same `.ico`
  (`app/web/public/favicon.ico`, built into `dist` by `npm run build`).
- **The owner's laptop**: `tools/owner-shortcuts.ps1` (docs/dev/running.md, "Opening it like an app").

## On the coworker's laptop

1. The team folder is synced (the setup link, or **Sync** / **Add shortcut to My files** on the folder in SharePoint).
2. They double-click **READ INSTRUCTIONS ⬇ then double-click to INSTALL Web GIS** (team folder) or **Install or update Web GIS** (in `Install`). The setup window:
   - waits until OneDrive has brought `manifest.json` (it says so, and keeps waiting while the window is open);
   - says it installs into their own folder `%USERPROFILE%\WebGIS` (no administrator rights);
   - stops a running Web GIS, unpacks `node.zip` with Windows' own `tar.exe` (first time; retried while it is still
     arriving), then runs `installer.mjs` hidden with `WEBGIS_WAIT_FOR_SYNC=1`: a file still syncing is **waited for**
     (tried again every 15 s while files keep arriving; after 45 minutes with nothing new it stops as before, leaving
     the rest for next time), and the window shows the installer's progress (`private\setup-status.json`). Closing the
     window stops the setup (after asking); double-clicking again carries on;
   - copies every file whose checksum differs from what is installed (`installed.json`), through `<name>.part`,
     checking size and SHA-256 before putting it in place, and records each file at once, so a run that stops carries
     on where it stopped; shows progress every few seconds ("copied 3.2 GB of 12.4 GB"); reading OneDrive online-only
     files downloads them first, which it says can take a while;
   - unpacks `app.zip` into `app-new` and swaps it for `app`; a new `node.zip` goes to `node-next` and is swapped in by
     the next Start;
   - writes `shared-folder.txt` = `..\Shared store` next to the install set, and `install-source.txt` = the set;
   - writes `Start Web GIS.cmd` in the install folder and the shortcuts above (PowerShell `WScript.Shell`; a small
     `.cmd` on the Desktop only if no shortcut at all could be made);
   - starts the app and opens it in its Edge app window; the setup window says it is ready and closes after 20 s.
   Without the setup window (an update from Start, or `installer.mjs` run by hand) a file still syncing (missing,
   short, wrong checksum) is left for next time as before. Exit code 2 when something needs attention: the window
   keeps the message open with a button to the log folder.
3. Afterwards: **WebGIS** in the Start menu or **Web GIS** on the Desktop. **Start** checks the install set's `manifest.json`; when it is newer it brings the
   changed files in first (same checks), then starts. While the app runs, the server re-checks the manifest every few
   minutes (file size and time only) and `/api/capabilities` reports `appUpdate: { installed, waiting }`; the web app
   shows a banner, "An update is ready", with **Update now** (24 Nov 2026): `POST /api/app-update` starts
   `launch.mjs update`, which stops the server, brings the update in and starts again; the page reloads itself. Opening
   **Web GIS** from the Desktop while it runs does the same when an update is waiting. Every copy also offers **Reload**
   when the page is older than the app behind it (the owner's laptop after a publish).

   **An update never leaves them with nothing** (30 Nov 2026, a coworker clicked the shortcut five minutes after a
   publish and the map did not come back). From the Desktop, a running app is closed only once the update's zips have
   arrived completely (size + SHA-256 against the manifest, copied to `downloads\`) and `app.zip` is unpacked into
   `app-new` (so the app is down only for the swap, a few seconds); otherwise it says the update is still arriving and
   keeps the current version open. The swap (`swapApp`) keeps the old folder as `app-old-<time>` and puts it straight
   back if `app-new` cannot go in place (a scanner holding a new file: before this, `app` was left missing and every
   later click failed). If the new version does not answer, the launcher puts the old folder back, restores
   `installed.json` and writes `private\update-failed.json`, so that update is not retried from the Desktop until the
   set has another one ("Update now" retries it). `Start Web GIS.cmd` and `Keep Web GIS running.cmd` put the newest
   `app-old-*` back if `app` is missing (their lines up to the node call never change: cmd.exe reads a running .cmd by
   position while an update rewrites it). When Web GIS cannot be opened a message window says so; everything the launcher says also goes to `private\logs\launcher.log`. Tests:
   `app/server/test/coworkerLaunch.test.ts` (the real launcher on a fake install with a stand-in server).

4. **It keeps running by itself** (30 Nov 2026, owner: "I want it to be independent. also on other computers").
   The installer runs `launch.mjs auto-start ensure`, which makes (or replaces, so never more than one) a Task Scheduler
   task for that Windows user only, **"Web GIS (keep running) - installed copy"**: at sign-in and every 5 minutes it
   runs `Keep Web GIS running.cmd` hidden (through `app\run-hidden.vbs`; `conhost --headless` if VBScript is off; a
   Startup-folder shortcut if Task Scheduler refuses). That .cmd swaps in a waiting `node-next` (nothing is running at
   sign-in) and runs `launch.mjs keep-running`, the watchdog (`app\watchdog.mjs`, shared with the owner's copy, see
   docs/dev/running.md): health every minute (10 s limit); after 3 missed answers in a row, or at once when it starts
   and nothing listens, it runs `launch.mjs start --no-update` without a browser. A restart only stops what holds the
   port if it is a Web GIS server (command line `...server\src\main.ts`); anything else is left alone. One watchdog
   per install (a named pipe); the 5-minute repeat exits at once while it runs. Log: `private\logs\watchdog.log`
   (about 1 MB, then `watchdog.previous.log`). No administrator rights; the port is the install's (8800).
   - **Starts and updates take a lock** (`private\launch.lock`, the pid): a double-click, "Update now" and a watchdog
     restart never install or start at the same time; a second start waits up to 3 minutes. The watchdog does nothing
     while the lock is held (a long update).
   - **"Stop Web GIS"** writes `private\keep-running.paused`: the watchdog leaves it stopped until Web GIS is opened
     again (any `launch.mjs start` deletes the file) or the computer restarts (a pause older than the last start-up
     is ignored). "Install or update Web GIS" stops the app this way, so the watchdog does not fight the install.
   - **Turning it off**: the `Turn auto-start off` shortcut in the install folder (`launch.mjs auto-start off --window`) removes the task,
     ends the watchdog and writes `private\auto-start-off`, so updates do not bring it back; `Turn auto-start on.cmd`
     undoes it (both say what they did in a message window). `launch.mjs auto-start status` says what is set up.
   - Installs updated from an older version get the task the next time Web GIS is opened from the Desktop (every
     start checks it is there) or on the next "Install or update".

How the install runs without anything installed: `launch.mjs` runs the server with the install's own `node.exe` and
`--import geometry-hooks.mjs` (on the development laptop `@webgis/geometry` is a workspace link in node_modules; a copy
cannot keep such a link and Node does not run TypeScript from inside node_modules, so the hooks send it straight to
`app\app\geometry\src`). Config paths are relative to the config file. `WEBGIS_PORT`, `WEBGIS_NO_BROWSER=1`,
`WEBGIS_INSTALL_DIR`, `WEBGIS_DESKTOP_DIR`, `WEBGIS_NO_START=1`, `WEBGIS_NO_AUTOSTART=1` (no sign-in task) and
`WEBGIS_TASK_NAME` exist for tests.

## The shared store: what sync can and cannot do

The store is many small JSON files; a save writes a new file (one version file per save, exclusive create) or
replaces one atomically (temp file + rename, retried while a scanner or sync client holds it). On ONE laptop two saves
of the same AOI are kept apart by the 409 "someone saved meanwhile" check. Across laptops it depends on OneDrive:

- **Two people saving the same AOI within the sync delay** (seconds to a minute): both write the same next version
  number. OneDrive keeps one as `0004.json` and renames the other `0004-<COMPUTERNAME>.json`. Nothing is deleted, but
  the second save is not shown. The app ignores such copies when it lists versions and names them in the AOI's
  problems ("set aside by the sync program"); the owner can look and re-apply by hand. For `aoi.json`,
  `variation.json`, slides, notes and other replaced files, the last to sync wins and the other becomes a conflict
  copy. **Rule of thumb: one person edits an AOI at a time.**
- **Dwelling checks are the exception (3 Dec 2026)**: a dwelling save sends only the dwellings this person changed,
  and the server applies them on top of the latest version (per dwelling; the later answer to the same dwelling
  wins; a removal only if nobody changed that dwelling since). So two people checking the same AOI keep each other's
  answers instead of one being refused and undone. A save the sync program set aside (`0004-<COMPUTERNAME>.json`) has
  its dwelling checks merged in by the next dwelling save of that variation, once (listed in `mergedSetAside`; an
  answer changed again later is not overwritten). The open AOI asks for the newest version number every 20 s
  (`GET …/variations/:vid/latest`, `app/web/src/aoi/followSaves.ts`) and reloads when someone else saved, unless
  another section has unsaved changes or a layout is being edited; unsaved dwelling changes stay on top of it.
- **Conflict copies** (`name-COMPUTERNAME.ext`): ignored when listing versions and saved views. Slide decks and
  suggestions are listed from every `*.json` in their folder, so a conflict copy there can show as an extra entry (not
  changed here: that code belongs to the slides work).
- **A half-synced or locked file being read**: tried again twice (0.4 s); if still incomplete, 503 `syncing`, "still
  arriving from the shared folder … try again in a moment", not a crash.
- **Files On-Demand placeholders** download when read; a first open can be slow ("Always keep on this device" helps).
- **Open files cannot be replaced by sync**: the app holds store files open only for the moment of a read or write.
- **Path length**: the longest path inside the store today is 81 characters; with a synced base of about 125
  characters that is about 210, under Windows' 260. Keep the folder names in the team folder short.
- The app never runs from inside the synced folder (only the installer is double-clicked there); a copy started from a
  synced folder warns.

## Checks

- `app/server/test/coworker.test.ts`: shared-folder.txt, config paths, conflict copies, half-arrived files.
- `app/server/test/coworkerUpdate.test.ts`: which files, copy-check-swap, resuming, a set still syncing, settings
  from the set's location, Desktop shortcut, "an update is waiting".
- `app/server/test/coworkerLaunch.test.ts` (3 Dec 2026): waiting for files still syncing and giving up when nothing
  arrives; `Start Web GIS.cmd` never waits for a key and keeps its first lines; the shortcuts run hidden, have the
  icon, replace the old `.cmd` files and are never made twice.
- `tools/tests/test_make_coworker_package.py`: what changed, identical zips, privacy scrub, config; the set's setup
  files and icon sizes, `INSTALL Web GIS.vbs` only in a team folder.
- The first install set was installed for real from a scratch synced path with spaces into a scratch folder, on port
  8802, with no Node, Git or Python on the PATH, and an update round trip was run (RESUME, 22 Nov 2026).
