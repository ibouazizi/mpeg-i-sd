// Notices when the browser had to stop the page, so that the next start asks for less instead of failing again.
import { isLevel } from '../engine/quality.ts';
import type { Level } from '../engine/quality.ts';

const KEY = 'websd.running';
/** A tab that comes back later than this was closed together with the browser. */
const RECENT = 120_000;
let level: (() => Level) | null = null;

const store = (f: (s: Storage) => void): void => { try { f(sessionStorage); } catch { /* Without storage nothing is noticed. */ } };
const mark = (): void => { if (level && !document.hidden) { const l = level(); store((s) => s.setItem(KEY, `${Date.now()} ${l}`)); } };
const clear = (): void => { if (level) store((s) => s.removeItem(KEY)); };

/** The level that this tab ran at when it was stopped a moment ago, or null when it ended by itself. */
export function stopped(): Level | null {
  let v: string | null = null;
  store((s) => { v = s.getItem(KEY); s.removeItem(KEY); });
  const [at, l] = String(v).split(' ');
  return isLevel(l) && Date.now() - Number(at) < RECENT ? l : null;
}

/** Call this before the first scene loads. A page in the background may be stopped at any time, which says nothing about the scene. */
export function watch(get: () => Level): void {
  if (level) return;
  level = get;
  mark();
  setInterval(mark, 2000);
  document.addEventListener('visibilitychange', () => (document.hidden ? clear() : mark()));
  window.addEventListener('pagehide', clear);
  window.addEventListener('pageshow', mark);
}

/** Starts the page again, as after a stop by the browser if `failed`. */
export function again(failed: boolean): void {
  if (failed) mark(); else clear();
  level = null;
  location.reload();
}
