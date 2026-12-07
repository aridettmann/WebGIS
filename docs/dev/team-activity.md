# Team activity (owner only)

Owner, 7 Dec 2026: "a screen for me on my Web GIS that shows who has downloaded it and what they have done and how
long they were active", "like if they made a new AOI or not", "or just checked out the map", and "make it so that only
I can see the team activity". Code: `app/server/src/activity.ts`, `activityCrypto.ts`, `app/web/src/team/TeamActivity.tsx`.

## What is recorded

Each copy of Web GIS keeps ONE record for the person using it, with counts only (no AOI names, geometry or content):

- login, name (if given), computer name, app version;
- install started and finished (written by the installer), first opened, last active;
- sessions: a beat from the page about every 2 minutes while the app is open and in front; beats less than 5 minutes
  apart join one session; the time between counts as active time on that day;
- per day: AOIs made, AOI changes saved (every save on a variation, an owner or type change), variations made,
  change requests and suggestions sent, exports and downloads, slide decks saved, landowner notes saved, map views saved;
- the last 90 days of sessions and days, plus running totals.

## Where

| File | Written by | Readable by |
| --- | --- | --- |
| `<localDataDir>/activity.json` | that person's own copy | that computer only (plain; the copy cannot read its encrypted file back) |
| `<team folder>/Activity/<login>.json` | that person's own copy, at most every 10 minutes (30 s after the first change) and when the server stops | the owner only (encrypted) |
| `<team folder>/Activity/<login>.install.json` | the installer, when an install starts and when it finishes | the owner only (encrypted) |

`<team folder>/Activity` sits beside `Shared store` and `People` (e.g. `...\1 Web GIS\Other\Activity`). Nothing is ever
written inside an AOI folder, and a copy never writes another person's file.

Encryption: a new AES-256-GCM key for every write, wrapped with the owner's RSA-3072 public key (RSA-OAEP, SHA-256).
The file name is bound in, so a file copied to another person's name does not open (the screen counts it as
"could not be opened"). Without the public key, nothing is written to the team folder (never plain text).

Limits: the public key is public by design, so someone could write a made-up file under their own name; the screen
shows what the files say. The private key is a plain PEM file protected by its folder (this Windows user only).
Times are the computer's clock; days are each computer's local date.

## The screen

AOIs > initials (top right) > **Team activity**. Only when all of these hold:

1. this computer's `webgis.config.json` has `"teamActivityViewer": { "enabled": true, "login": "<owner's login>",
   "privateKeyPath": "<path>" }` (never in git);
2. the server runs as that Windows login;
3. the private key at that path opens the files (otherwise the screen says the key is not on this computer).

Every other copy shows no menu item; `GET /api/team-activity` answers 404 and `/api/me` says `teamActivity: false`.

One row per person: name, login, status ("Install not finished", "Installed, never opened", "Active"), last active,
what the last active day was ("Made new AOIs", "Edited AOIs", "Looked at the map only"), new AOIs in the last 30 days
(all time in brackets), active time in the last 7 and 30 days, what they saved in the last 30 days, computer, version,
installed. Click a person for each day and the AOIs they made (names read from the shared store's `aoi.json`
`createdBy` and `createdAt` when the screen opens; the Activity files hold no names).

Day labels: "Made new AOIs" when an AOI was made that day; else "Edited AOIs" when anything was saved on an AOI
(changes, variations, change requests, slides, landowner notes); else "Looked at the map only" when there was active
time, an export or a saved map view.

## One-off setup on the owner's computer

1. From the main checkout: `..\tools\node\node.exe tools\make-activity-key.mjs`. It writes the private key to
   `%LOCALAPPDATA%\WebGIS\keys\activity-private.pem` (refused inside OneDrive or the repo, and never replaces an existing
   key without `--replace`) and the public key to `..\web-gis-data\keys\activity-public.pem`, and prints the lines below.
2. Add to `webgis.config.json` (main checkout; not in git):
   `"activityPublicKeyPath": "<the public key path>"` and
   `"teamActivityViewer": { "enabled": true, "login": "<your Windows login>", "privateKeyPath": "<the private key path>" }`.
3. Build and restart as usual, then "Send update to coworkers.cmd": the packager puts the public key in the install set
   as `activity-key.pem`; coworkers' copies pick it up with the update (their config names `../activity-key.pem`).
4. Back up the private key somewhere safe and private (not the team folder). Losing it means the files written so far
   cannot be opened; a new pair (`--replace`) starts again.
