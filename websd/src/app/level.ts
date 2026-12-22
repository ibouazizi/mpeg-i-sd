// Which quality the viewer starts with: what the user chose, else the best that this device is known to manage.
import { compare, deviceLevel, isComputer, isLevel } from '../engine/quality.ts';
import type { Level } from '../engine/quality.ts';
import { forget, keep, kept } from './dom.ts';

const DAY = 86_400_000;

export const chosen = (): Level | null => { const l = kept('choice'); return isLevel(l) ? l : null; };
export function choose(l: Level | null): void { if (l) keep('choice', l); else forget('choice'); }

/** Remembers that the device did not manage more than this. A computer gets another chance soon, because there it is an exception. */
export function learn(l: Level, always = true): void {
  if (chosen() && compare(chosen()!, l) > 0) choose(null);
  if (always || !isComputer(navigator)) keep('limit', `${l} ${Date.now() + (isComputer(navigator) ? 1 : 30) * DAY}`);
}

export function automatic(): Level {
  const guess = deviceLevel(navigator), [l, until] = (kept('limit') ?? '').split(' ');
  return isLevel(l) && Date.now() < Number(until) && compare(l, guess) < 0 ? l : guess;
}
