export type Child = Node | string | null | undefined | false;

/** Creates an element. Properties are set as properties, `data`/`aria`/`role` as attributes and `on*` as listeners. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...children: (Child | Child[])[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v as EventListener);
    else if (/^(data-|aria-|role$|for$)/.test(k)) e.setAttribute(k, String(v));
    else (e as unknown as Record<string, unknown>)[k] = v;
  }
  e.append(...children.flat().filter((c): c is Node | string => !!c || c === ''));
  return e;
}

/** Changes the text only when needed, so that selections and screen readers are left alone. */
export function text(e: Element, s: string): void { if (e.textContent !== s) e.textContent = s; }

/** Choices of the user that outlive the page. Browsers can refuse to keep them. */
export const kept = (key: string): string | null => { try { return localStorage.getItem(`websd.${key}`); } catch { return null; } };
export function forget(key: string): void { try { localStorage.removeItem(`websd.${key}`); } catch { /* Nothing was kept. */ } }
export function keep(key: string, value: string): void { try { localStorage.setItem(`websd.${key}`, value); } catch { /* It is only forgotten. */ } }

const ICONS: Record<string, string> = {
  play: 'M7 4.5v15l12-7.5z', pause: 'M7 5h3.5v14H7zM13.5 5H17v14h-3.5z', restart: 'M12 5a7 7 0 1 1-6.7 5h2.2A5 5 0 1 0 12 7v3L7 6l5-4z',
  sound: 'M4 9.5v5h3.5L12 19V5L7.5 9.5zM15 8.5a5 5 0 0 1 0 7M17.5 6a8.5 8.5 0 0 1 0 12', mute: 'M4 9.5v5h3.5L12 19V5L7.5 9.5zM15.5 9.5l5 5M20.5 9.5l-5 5',
  frame: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5', panel: 'M4 5h16v14H4zM14.5 5v14', open: 'M3.5 6h6l2 2.5h9V19h-17z', person: 'M12 4.2a2.9 2.9 0 1 1 0 5.8 2.9 2.9 0 0 1 0-5.8M5.5 20c.3-4.4 2.8-6.8 6.5-6.8s6.2 2.4 6.5 6.8', eye: 'M2.5 12c2.4-4 5.6-6 9.5-6s7.1 2 9.5 6c-2.4 4-5.6 6-9.5 6s-7.1-2-9.5-6M12 9.2a2.8 2.8 0 1 1 0 5.6 2.8 2.8 0 0 1 0-5.6', help: 'M9 9a3 3 0 1 1 4.2 2.8c-.8.4-1.2.9-1.2 1.9M12 17.2v.1',
};
const LINES = new Set(['frame', 'panel', 'open', 'help', 'person', 'eye']);

export function icon(name: string): SVGSVGElement {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(s.namespaceURI, 'path');
  p.setAttribute('d', ICONS[name]!);
  p.setAttribute('class', LINES.has(name) ? 'line' : name === 'sound' || name === 'mute' ? 'both' : 'fill');
  s.append(p);
  return s;
}
