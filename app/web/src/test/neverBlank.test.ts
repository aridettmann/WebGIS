// Never a blank white page (10 Dec 2026): the message in index.html when the app cannot start or goes down, the message
// and "Try again" of one broken part, and a file dropped where nothing takes it.
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DROP_WORDS, stopStrayDrops } from '../localFiles/strayDrop';
import { useStore } from '../state/store';
import { ErrorBoundary } from '../ui/ErrorBoundary';

const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const script = /<script>([\s\S]*?)<\/script>/.exec(html)![1]!;

/** The page's own script with just enough of a page round it. */
function page(search = '') {
  const el = () => ({ textContent: '', hidden: true, disabled: false, childElementCount: 0, on: {} as Record<string, () => void>, addEventListener(k: string, f: () => void) { this.on[k] = f; } });
  const els: Record<string, ReturnType<typeof el>> = {};
  const document = { getElementById: (id: string) => (els[id] ??= el()) };
  const on: Record<string, (e: unknown) => void> = {};
  const win: Record<string, unknown> = { addEventListener: (k: string, f: (e: unknown) => void) => (on[k] = f) };
  let changed = (): void => {};
  class MutationObserver {
    constructor(f: () => void) {
      changed = f;
    }
    observe(): void {}
  }
  const location = { search, pathname: '/', hash: '#state=vic', replace: vi.fn() };
  const history = { replaceState: vi.fn() };
  const fetched: [string, string | undefined][] = [];
  const fetch = async (url: string, init?: { cache?: string }) => {
    fetched.push([url, init?.cache]);
    return { text: async () => '<script src="/assets/index-NEW.js"></script><link href="/assets/index-NEW.css">' };
  };
  new Function('window', 'document', 'location', 'history', 'MutationObserver', 'fetch', script)(win, document, location, history, MutationObserver, fetch);
  const root = document.getElementById('root');
  return {
    on,
    win,
    location,
    history,
    fetched,
    box: document.getElementById('start-problem'),
    title: document.getElementById('start-problem-title'),
    again: document.getElementById('start-problem-again'),
    setRoot(children: number): void {
      root.childElementCount = children;
      changed();
    },
  };
}

describe('the page when the app cannot start', () => {
  beforeEach(() => void vi.useFakeTimers());

  it('says nothing while the app opens as usual', () => {
    const p = page();
    p.setRoot(1);
    vi.advanceTimersByTime(60_000);
    expect(p.box.hidden).toBe(true);
    expect(p.location.replace).not.toHaveBeenCalled();
  });

  it('a code file that is gone: the message at once, and it never reloads by itself', () => {
    const p = page();
    p.on.error!({ target: { tagName: 'SCRIPT' } });
    expect(p.box.hidden).toBe(false);
    expect(p.title.textContent).toBe('Web GIS could not open');
    vi.advanceTimersByTime(10 * 60_000);
    expect(p.location.replace).not.toHaveBeenCalled();
  });

  it('Try again fetches the page and its files past the browser’s copies, then opens it once', async () => {
    vi.useRealTimers();
    const p = page();
    p.on.error!({ target: { tagName: 'SCRIPT' } });
    p.again.on.click!.call(p.again);
    await vi.waitFor(() => expect(p.location.replace).toHaveBeenCalledTimes(1));
    expect(p.fetched).toEqual([['/', 'reload'], ['/assets/index-NEW.js', 'reload'], ['/assets/index-NEW.css', 'reload']]);
    expect(p.location.replace.mock.calls[0]![0]).toMatch(/^\/\?fresh=\d+#state=vic$/);
  });

  it('the address is tidied after that', () => {
    const p = page('?fresh=123');
    expect(p.history.replaceState).toHaveBeenCalledWith(null, '', '/#state=vic');
  });

  it('a crash that takes the whole page down later says so; a slow start says so and goes away when it opens', () => {
    const p = page();
    vi.advanceTimersByTime(21_000);
    expect(p.box.hidden).toBe(false);
    p.setRoot(1);
    expect(p.box.hidden).toBe(true);
    p.setRoot(0);
    vi.advanceTimersByTime(500);
    expect(p.box.hidden).toBe(false);
    expect(p.title.textContent).toBe('Web GIS stopped working');
  });

  it('the message sits over the page, not below the empty app area', () => {
    expect(html).toMatch(/#start-problem \{ position: fixed;/);
  });
});

describe('one broken part', () => {
  it('shows a plain message with Try again, which shows the part again', () => {
    const part = new ErrorBoundary({ what: 'This panel', children: 'the panel' });
    part.state = ErrorBoundary.getDerivedStateFromError();
    const words = renderToStaticMarkup(part.render() as ReactElement);
    expect(words).toContain('This panel stopped working.');
    expect(words).toContain('Try again');
    const set = vi.spyOn(part, 'setState').mockImplementation((s) => void (part.state = s as { failed: boolean }));
    const buttons = ((part.render() as ReactElement<{ children: ReactElement<{ children: ReactElement<{ onClick: () => void }>[] }>[] }>).props.children.at(-1)!).props.children;
    buttons[0]!.props.onClick();
    expect(set).toHaveBeenCalledWith({ failed: false });
    expect(part.render()).toBe('the panel');
  });
});

describe('a file dropped where nothing takes it', () => {
  const drag = (type: string, types: string[]): Event => Object.assign(new Event(type, { cancelable: true }), { dataTransfer: { types, dropEffect: '' } });

  it('does not make the browser leave the app, and says where files are added', () => {
    const target = new EventTarget() as unknown as Window;
    const stop = stopStrayDrops(target);
    useStore.setState({ notice: null });
    const over = drag('dragover', ['Files']);
    target.dispatchEvent(over);
    const drop = drag('drop', ['Files']);
    target.dispatchEvent(drop);
    expect([over.defaultPrevented, drop.defaultPrevented]).toEqual([true, true]);
    expect(useStore.getState().notice).toBe(DROP_WORDS);
    stop();
  });

  it('leaves layer rows being dragged, and boxes that take the file, alone', () => {
    const target = new EventTarget() as unknown as Window;
    const stop = stopStrayDrops(target);
    useStore.setState({ notice: null });
    const row = drag('drop', ['text/plain']);
    target.dispatchEvent(row);
    expect(row.defaultPrevented).toBe(false);
    const taken = drag('drop', ['Files']);
    taken.preventDefault();
    target.dispatchEvent(taken);
    expect(useStore.getState().notice).toBeNull();
    stop();
  });
});
