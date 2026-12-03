// Updates, in one click (owner, 24 Nov 2026: "more obvious and easier to do"; docs/dev/coworker-setup.md).
// A coworker's copy: when the owner has published an update ("waiting" in GET /api/capabilities), a banner with
// "Update now": the app closes itself, brings the update in, starts again, and this page reloads by itself.
// Any copy, the owner's included: when the app behind this page is newer than the page, a banner with "Reload".
import { useEffect, useState, type ReactElement } from 'react';

const EVERY_MS = 60_000;
const POLL_MS = 1500;
const GIVE_UP_MS = 15 * 60_000;
/** Changes save by themselves within about a second; the update waits for them. */
const SAVE_MS = 2500;

/** The page's own script, as index.html names it ("/assets/index-D0P0ufa7.js"), or null (development). */
export const scriptIn = (html: string): string | null => /<script[^>]+src="([^"]*\/assets\/[^"]+\.js)"/.exec(html)?.[1] ?? null;

interface Update {
  installed?: string | null;
  waiting?: string | null;
}

async function capabilities(): Promise<{ appUpdate?: Update } | null> {
  try {
    const r = await fetch('/api/capabilities', { cache: 'no-store', signal: AbortSignal.timeout(4000) });
    return r.ok ? ((await r.json()) as { appUpdate?: Update }) : null;
  } catch {
    return null;
  }
}

async function newerPage(): Promise<boolean> {
  const mine = [...document.scripts].map((s) => s.getAttribute('src') ?? '').find((s) => s.includes('/assets/') && s.endsWith('.js'));
  if (!mine) return false;
  try {
    const r = await fetch('/index.html', { cache: 'no-store', signal: AbortSignal.timeout(4000) });
    const theirs = r.ok ? scriptIn(await r.text()) : null;
    return !!theirs && new URL(theirs, window.location.href).pathname !== new URL(mine, window.location.href).pathname;
  } catch {
    return false;
  }
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const HELP = 'Restart the computer, then open Web GIS from the Desktop.';

export function UpdateNotice(): ReactElement | null {
  const [waiting, setWaiting] = useState<string | null>(null);
  const [reload, setReload] = useState(false);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => {
    let stop = false;
    const check = async (): Promise<void> => {
      const [c, newer] = await Promise.all([capabilities(), newerPage()]);
      if (stop) return;
      if (c) setWaiting(c.appUpdate?.waiting ?? null);
      setReload(newer);
    };
    void check();
    const timer = window.setInterval(() => void check(), EVERY_MS);
    return () => {
      stop = true;
      window.clearInterval(timer);
    };
  }, []);

  const update = async (): Promise<void> => {
    const version = waiting;
    setBusy(true);
    setMessage(null);
    const fail = (words: string): void => {
      setBusy(false);
      setMessage(`${words} ${HELP}`);
    };
    await sleep(SAVE_MS);
    try {
      const r = await fetch('/api/app-update', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ version }) });
      if (!r.ok) return fail('The update could not start.');
    } catch {
      return fail('The update could not start.');
    }
    // The app stops, brings the update in and starts again; then the page reloads.
    let wasDown = false;
    for (const end = Date.now() + GIVE_UP_MS; Date.now() < end; ) {
      await sleep(POLL_MS);
      const c = await capabilities();
      if (!c) wasDown = true;
      else if (wasDown || c.appUpdate?.installed === version) return window.location.reload();
    }
    fail('The update is taking too long.');
  };

  if (busy) {
    return (
      <div className="update-banner" role="status">
        <strong>Updating Web GIS…</strong>
        <span>Usually about a minute. Leave this page open: it reloads by itself.</span>
      </div>
    );
  }
  const key = waiting ?? (reload ? 'reload' : null);
  if (!key || (dismissed === key && !message)) return null;
  return (
    <div className="update-banner" role="status">
      <strong>{waiting ? 'An update is ready' : 'A new version of Web GIS is here'}</strong>
      {message && <span>{message}</span>}
      {waiting ? (
        <button type="button" className="button button--primary" onClick={() => void update()}>
          Update now
        </button>
      ) : (
        <button type="button" className="button button--primary" onClick={() => window.location.reload()}>
          Reload
        </button>
      )}
      <button
        type="button"
        className="link-button"
        onClick={() => {
          setDismissed(key);
          setMessage(null);
        }}
      >
        Later
      </button>
    </div>
  );
}
