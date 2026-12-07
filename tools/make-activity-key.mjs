// One-off, on the OWNER's computer only: makes the key pair for the Team activity screen (app/server/src/activity.ts,
// docs/dev/team-activity.md).
//
//   node tools/make-activity-key.mjs                       (defaults below; refuses to replace existing keys)
//   node tools/make-activity-key.mjs --private <file> --public <file> [--replace]
//
//   private key  default %LOCALAPPDATA%\WebGIS\keys\activity-private.pem   this computer only: never in OneDrive,
//                                                                          SharePoint or the repo (refused there)
//   public key   default <web-gis-data>\keys\activity-public.pem           where tools/make_coworker_package.py picks
//                                                                          it up for the install set (activity-key.pem)
//
// Every copy of Web GIS encrypts its own Activity file with the public key; only the private key opens them. Making a
// new pair (--replace) means files written with the old public key can no longer be opened, so it is refused unless
// asked for. Prints the lines to add to this computer's webgis.config.json. Nothing is sent anywhere.
import { generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export function defaultPaths(env = process.env) {
  const local = env.LOCALAPPDATA || join(env.USERPROFILE || REPO, 'AppData', 'Local');
  return {
    privatePath: join(local, 'WebGIS', 'keys', 'activity-private.pem'),
    publicPath: join(REPO, '..', 'web-gis-data', 'keys', 'activity-public.pem'),
  };
}

/** Why a private key may not go at `path` (a synced folder or the repo), or null when it may. */
export function privateKeyPlaceProblem(path, repo = REPO) {
  const p = resolve(path);
  if (/onedrive|sharepoint|dropbox|google drive/i.test(p)) return 'is in a synced folder (OneDrive or SharePoint), where others could get it';
  const r = resolve(repo);
  if (p.toLowerCase() === r.toLowerCase() || p.toLowerCase().startsWith((r + sep).toLowerCase())) return 'is inside the repository';
  return null;
}

/** Makes the pair; returns { privatePath, publicPath }. Throws (and writes nothing) when a key is there already. */
export function makeActivityKeys({ privatePath, publicPath, replace = false, repo = REPO }) {
  const problem = privateKeyPlaceProblem(privatePath, repo);
  if (problem) throw new Error(`The private key cannot go at ${privatePath}: that ${problem}.`);
  if (!replace) {
    for (const p of [privatePath, publicPath]) {
      if (existsSync(p)) throw new Error(`${p} is there already. Files written with that key could not be opened after a new one; add --replace only if you mean to start again.`);
    }
  }
  const { publicKey, privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 3072,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  mkdirSync(dirname(privatePath), { recursive: true });
  mkdirSync(dirname(publicPath), { recursive: true });
  writeFileSync(privatePath, privateKey, { mode: 0o600 });
  writeFileSync(publicPath, publicKey);
  return { privatePath: resolve(privatePath), publicPath: resolve(publicPath) };
}

function arg(name, argv) {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const d = defaultPaths();
  try {
    const out = makeActivityKeys({ privatePath: arg('--private', argv) ?? d.privatePath, publicPath: arg('--public', argv) ?? d.publicPath, replace: argv.includes('--replace') });
    console.log(`Private key (keep on this computer only): ${out.privatePath}`);
    console.log(`Public key (goes into the install set):    ${out.publicPath}`);
    console.log('');
    console.log("Add to this computer's webgis.config.json (Windows login: the one this computer signs in with):");
    console.log(JSON.stringify({ activityPublicKeyPath: out.publicPath, teamActivityViewer: { enabled: true, login: '<your Windows login>', privateKeyPath: out.privatePath } }, null, 2));
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
