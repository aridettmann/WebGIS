# Change requests: the file contract

"Request a change" (bottom right of the map; owner, 3 Dec 2026: "when anyone asks for a change to be made then it will
automatically send me a text and then spin up a chat on this computer and suggests a fix for my approval"). The app
writes one JSON file per request; a task on the owner's laptop (not part of this repo) reads new files, texts the owner
what was asked and the proposed change, and drafts the change for approval. Nothing is changed in the app without the
owner's approval. Code: `app/server/src/changeRequests.ts` (route), `app/web/src/team/Team.tsx` (`SuggestBox`).
Tests: `app/server/test/changeRequests.test.ts`.

## Where the files land

Resolved by the server that receives the request (`changeRequestsDir` in `changeRequests.ts`), in this order:

1. `changeRequestsDir` in `webgis.config.json`, if set (tests; not set on any real copy).
2. When a shared folder is in use: **`Change requests` beside the shared store**, i.e. `dirname(sharedDataDir)\Change
   requests`. The owner's laptop and every coworker's copy name the same synced team folder, so all requests arrive in
   one folder. On the owner's laptop that is `<synced team folder>\3 Web GIS\Change requests`.
3. When no shared folder is in use (a coworker's copy whose `shared-folder.txt` is missing or wrong, so
   `sharedFolder.from` is `private`, or the shared store folder does not exist): `<localDataDir>\change-requests`.
   Those requests stay on that computer.

The folder is created on the first request. OneDrive excludes only `*.db-wal` and `.lnk` here; `.json` syncs.

## The file

Name: `<UTC time>-<8 hex>.json`, e.g. `20261203T053813Z-d0de58d9.json` (sorts in time order; the hex is the id's).
Written atomically: `<name>.json.tmp-<pid>-<hex>` first, then renamed, so the sync program and the laptop task never
see half a file. **Readers must ignore names that do not end in `.json`** (temp files) and should tolerate a conflict
copy (`<name>-<COMPUTERNAME>.json`) by de-duplicating on `id`.

```json
{
  "schema": 1,
  "id": "cr-d0de58d9",
  "createdAt": "2026-12-03T05:38:13.179Z",
  "requester": "jsmith",
  "appVersion": "build index-D9jJ4xol",
  "text": "Please make the legend wider",
  "where": "Site A, dwellings",
  "context": {
    "center": [144.123456, -37.234567],
    "zoom": 9.31,
    "layers": ["Electricity transmission lines", "Substation outlines"],
    "aoiId": "aoi-0123456789",
    "aoiName": "Site A",
    "variationId": "var-abcdef0123",
    "section": "dwellings",
    "state": "vic",
    "link": "http://127.0.0.1:8800/#aoi=aoi-0123456789&v=var-abcdef0123&s=dwellings"
  },
  "status": "new"
}
```

| Field | Meaning |
|---|---|
| `schema` | 1. A reader should skip files with a higher number it does not know. |
| `id` | `cr-` + 8 hex characters; unique, stable for the life of the request. |
| `createdAt` | ISO 8601 UTC time the server received it. |
| `requester` | Windows user name of the server process that received it (the person's own copy). Never an e-mail address. |
| `appVersion` | Coworker install: its installed version (`YYYY-MM-DD HH:MM`). Owner's copy: `build <script name>` of the built web app. `development` without a build. |
| `text` | What the person asked for, trimmed; 1-4000 characters. |
| `where` | Optional free text (prefilled with the open AOI and section, editable), at most 500 characters, or `null`. |
| `context` | `null` when "Attach what I'm looking at" was off. Otherwise map centre `[lon, lat]` and zoom (or `null`), the names of the map layers shown (at most 80), the open AOI's id, name, variation and section in front (or `null`), the state (`vic`, `qld`), and a link that opens the same AOI and section (the link uses the requester's own `127.0.0.1` address; on another computer change the host and port to that copy's). |
| `status` | See below. The app always writes `new`. |
| `proposal` | Optional, added by the laptop task: `{ "summary": "…", "branch": "…", "worktree": "…" }`. |

The app never reads these files back and never changes them after writing. Each request is also put on the existing
review list (All AOIs > More > Suggested changes, `<shared store>\review\sug-….json`), so it is seen even when the laptop
task is not running; ticking it off there does not change the request file.

## Status values

`new` → `drafting` → `proposed` → `approved` or `declined`

- `new`: written by the app.
- `drafting`: the laptop task has picked it up (set this first, so a second run does not take it again).
- `proposed`: a change is ready for the owner; `proposal` is filled in (a short summary, and the branch and worktree
  holding it).
- `approved` / `declined`: the owner's decision. Approval does not publish anything by itself; publishing to
  coworkers stays a separate step (docs/dev/coworker-setup.md).

The laptop task updates a request by **rewriting the whole file atomically** (write `<name>.json.tmp-…`, then rename
over the original), keeping every field the app wrote and the same file name. It may add fields of its own (for
example `updatedAt`, `notified`); the app ignores them.

## Validation and limits (server)

- `text` must be a non-empty string after trimming, at most 4000 characters: otherwise 400 with a plain message.
- `where` must be text if given (cut to 500 characters).
- Light rate limit per running copy: at most 5 requests in 10 minutes, then 429 "please wait a little".
- Context values are cleaned (numbers must be finite, strings are cut to length, unknown keys are dropped).

`POST /api/change-requests` answers 201 `{ id, file, status }` (`file` is the file name only).
