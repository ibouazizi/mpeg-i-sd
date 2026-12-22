import './style.css';
import { AudioEngine } from '../engine/audio.ts';
import { Engine } from '../engine/engine.ts';
import { compare, isLevel, lower, versionFor } from '../engine/quality.ts';
import type { Level } from '../engine/quality.ts';
import { automatic, chosen, learn } from './level.ts';
import type { SceneRuntime, Source } from '../engine/runtime.ts';
import { AVATAR_HELP, Controls, HELP } from './controls.ts';
import { h, icon, keep, kept, text } from './dom.ts';
import { again, stopped, watch } from './guard.ts';
import { drawLabels, LabelRenderer, LABELS } from './labels.ts';
import { Panel } from './panel.ts';
import type { SceneInfo } from './panel.ts';

interface Entry extends SceneInfo { id: string; url: string; versions?: Partial<Record<Level, string>>; group?: string }

const canvas = h('canvas', { 'aria-label': 'Scene. Drag to orbit, use W A S D to move.', role: 'application' });
const labels = h('div', { id: 'labels' });
const help = h('div', { id: 'help' });
const showHelp = (walk: boolean): void => help.replaceChildren(...(walk ? AVATAR_HELP : HELP).flatMap(([k, what]) => [h('b', {}, k), h('span', {}, what)]));
showHelp(false);
const notice = h('div', { id: 'notice', role: 'status', hidden: true });
const hint = h('button', { id: 'sound-hint', type: 'button', hidden: true, title: 'Best with headphones', onclick: () => { if (soundOn) void engine.audio.unlock(); else void toggleSound(); } }, icon('mute'), 'Turn on the sound');
const stage = h('main', { id: 'stage' }, canvas, labels, help, h('div', { id: 'top' }, hint, notice));
document.body.append(stage);

const query = new URLSearchParams(location.search);
// The user chooses the quality, else the device does. A browser that had to stop the page gets a simpler picture.
const failed = stopped(), asked = query.get('quality');
const before = failed ?? (isLevel(asked) ? asked : chosen()) ?? automatic();
const level = (failed && lower(failed)) || before;
if (level !== before) learn(level);

let engine: Engine;
try {
  engine = new Engine(canvas, { quality: level, mapping: (m) => m.register(LABELS, () => new LabelRenderer(engine, labels)) });
  if ((kept('listening') ?? (level === 'light' ? 'loudspeakers' : '')) === 'loudspeakers') engine.audio.listening = 'loudspeakers';
} catch (e) {
  notice.hidden = false;
  notice.className = 'error';
  notice.textContent = failed ? 'The browser has no graphics memory left for this page. Close other pages, then load this one again.' : `This page needs WebGL 2. ${(e as Error).message}`;
  throw e;
}
const controls = new Controls(engine);
const panel = new Panel(engine);

const iconButton = (name: string, label: string, onclick: () => void, extra: Record<string, unknown> = {}): HTMLButtonElement => h('button', { type: 'button', title: label, 'aria-label': label, onclick, ...extra }, icon(name));
const picker = h('select', { 'aria-label': 'Scene', onchange: () => { const e = entries[picker.selectedIndex]; if (e) void openEntry(e); } });
const files = h('input', { type: 'file', multiple: true, hidden: true, accept: '.gltf,.glb,.mp4,.bin,.png,.jpg,.jpeg,.webp,.avif,.wav,.mp3,.m4a,.json,.hdr', onchange: () => { if (files.files?.length) void openFiles([...files.files].map((f) => [f.webkitRelativePath || f.name, f])); files.value = ''; } });
const open = h('button', { type: 'button', onclick: () => files.click() }, icon('open'), 'Open files');
const play = iconButton('pause', 'Pause', () => { if (engine.playing) engine.pause(); else engine.play(); });
const restart = iconButton('restart', 'Start again', () => { if (current) void load(current.source, current.info, current.entry, current.level); });
const time = h('span', { id: 'time' });
const sound = h('button', { type: 'button', 'aria-pressed': 'false', onclick: () => void toggleSound() }, icon('mute'), 'Sound');
const person = h('button', { type: 'button', hidden: true, title: 'Switch between first and third person (V)', onclick: () => engine.switchPerson() });
const volume = h('input', { id: 'volume', type: 'range', min: '0', max: '1', step: '0.01', value: '0.8', 'aria-label': 'Volume', oninput: () => { if (soundOn) engine.audio.setVolume(Number(volume.value)); } });
const toggle = (name: string, label: string, on: boolean, set: (on: boolean) => void): HTMLButtonElement => { const b = iconButton(name, label, () => { on = !on; b.setAttribute('aria-pressed', String(on)); set(on); }, { 'aria-pressed': String(on) }); set(on); return b; };
const wide = matchMedia('(min-width: 761px)').matches;
document.body.append(panel.root, h('footer', { id: 'bar' }, picker, open, files, play, restart, time, sound, volume, person, h('span', { className: 'gap' }),
  iconButton('frame', 'Frame the scene', () => engine.frameScene()), toggle('help', 'Show the controls', wide, (on) => { help.hidden = !on; }), toggle('panel', 'Show the panel', wide, (on) => { document.body.classList.toggle('no-panel', !on); })));

// After a click the keys belong to the scene again. A button that was reached with the keyboard keeps them.
document.getElementById('bar')!.addEventListener('click', (e) => { if (e.detail && (e.target as Element).closest('button')) canvas.focus({ preventScroll: true }); });

let entries: Entry[] = [];
let current: { source: Source; info: SceneInfo; entry?: Entry | undefined; level: Level } | null = null;
let soundOn = false, audible = false, declined = false;
let timer = 0;
/** When the last scene started to load. */
let since = 0;
let simpler = level !== before;
const SIMPLER = 'This device ran out of memory, so the picture is simpler now. You can change this in the panel under View.';

const megabytes = (n: number): string => (n / 1e6).toFixed(n < 1e7 ? 1 : 0);

/** Only files that take long enough to be noticed get numbers. */
function loading(done: number, total: number): void {
  if (total < 3e6) return;
  notice.className = 'busy';
  notice.textContent = `Loading… ${megabytes(done)} of ${megabytes(total)} MB`;
  notice.style.setProperty('--done', `${(done / total) * 100}%`);
}

function say(m: string, error = false, ...more: Node[]): void {
  notice.replaceChildren(m, ...more);
  notice.hidden = !m;
  notice.className = error ? 'error' : '';
  clearTimeout(timer);
  if (m && !error) timer = window.setTimeout(() => { notice.hidden = true; }, 5000);
}

/** Shows the hint while the scene has sound that nobody can hear, unless the user has just switched it off. */
function hintAtSound(): void { hint.hidden = !audible || declined || (soundOn && engine.audio.running); }

/** Browsers keep a page silent until the user does something, so the sound starts with the first click or key, unless it was switched off. */
const muted = (): boolean => kept('muted') === '1';
function wake(e: Event): void {
  if (soundOn || muted() || !audible || (e.target instanceof Node && (sound.contains(e.target) || hint.contains(e.target)))) return;
  void toggleSound();
}
for (const t of ['pointerup', 'keydown'] as const) window.addEventListener(t, wake, { capture: true });

async function toggleSound(): Promise<void> {
  soundOn = !soundOn;
  declined = !soundOn;
  keep('muted', soundOn ? '0' : '1');
  if (soundOn) await engine.audio.unlock();
  engine.audio.setVolume(soundOn ? Number(volume.value) : 0);
  sound.setAttribute('aria-pressed', String(soundOn));
  sound.replaceChildren(icon(soundOn ? 'sound' : 'mute'), 'Sound');
  hintAtSound();
}

/** Scenes can bring their own title and description in the extras of the scene. */
function describe(rt: SceneRuntime, info: SceneInfo): SceneInfo {
  const x = rt.json.scenes?.[rt.scene]?.extras as { title?: unknown; description?: unknown } | undefined;
  const s = (v: unknown, other: string): string => (typeof v === 'string' && v.trim() ? v : other);
  return { title: s(x?.title, info.title), text: s(x?.description, info.text) };
}

/** `made` is the level that this version of the scene is meant for. */
async function load(source: Source, own: SceneInfo, entry?: Entry, made: Level = 'full'): Promise<void> {
  say('Loading…');
  clearTimeout(timer);
  since = performance.now();
  watch(() => engine.level);
  try {
    const rt = await engine.load('url' in source ? source : { files: new Map(source.files), main: source.main });
    if (!rt) return;
    const info = entry ? own : describe(rt, own);
    current = { source, info, entry, level: made };
    engine.settings.variant = null;
    showHelp(engine.walkable);
    document.title = `${info.title} – websd`;
    panel.show(info);
    audible = AudioEngine.sources(rt.json, rt.graph.nodes, rt.scene).length > 0;
    hintAtSound();
    say(simpler ? SIMPLER : engine.walkable ? 'Click the ground to send the avatar there.' : '');
    simpler = false;
  } catch (e) { console.error(e); say(`The scene did not load: ${(e as Error).message}`, true); }
}

async function openEntry(e: Entry): Promise<void> {
  picker.selectedIndex = entries.indexOf(e);
  history.replaceState(null, '', `?scene=${encodeURIComponent(e.id)}`);
  await load({ url: new URL(`samples/${versionFor(e, engine.level)}`, document.baseURI).href }, e, e, engine.level);
}

async function openFiles(list: [string, File][]): Promise<void> {
  const rank = (n: string): number => [/\.gltf$/i, /\.glb$/i, /\.(mp4|m4s|heif)$/i].findIndex((r) => r.test(n));
  const main = list.map(([n]) => n).filter((n) => rank(n) >= 0).sort((a, b) => rank(a) - rank(b))[0];
  if (!main) { say('None of these files is a scene. Choose a .gltf with its files, a .glb or an .mp4.', true); return; }
  const root = main.slice(0, main.lastIndexOf('/') + 1);
  const map = new Map(await Promise.all(list.map(async ([n, f]) => [n.startsWith(root) ? n.slice(root.length) : n, new Uint8Array(await f.arrayBuffer())] as const)));
  picker.selectedIndex = -1;
  await load({ files: map, main: main.slice(root.length) }, { title: main.slice(root.length), text: 'Opened from your files. Nothing was uploaded.' });
}

async function dropped(items: DataTransferItemList): Promise<[string, File][]> {
  const out: [string, File][] = [];
  const walk = async (e: FileSystemEntry, path: string): Promise<void> => {
    if (e.isFile) out.push([path + e.name, await new Promise<File>((ok, no) => (e as FileSystemFileEntry).file(ok, no))]);
    else { const r = (e as FileSystemDirectoryEntry).createReader(); for (;;) { const l = await new Promise<FileSystemEntry[]>((ok, no) => r.readEntries(ok, no)); if (!l.length) break; for (const c of l) await walk(c, `${path}${e.name}/`); } }
  };
  // The list is only valid during the event, so all entries are taken before the first pause.
  await Promise.all([...items].map((i) => i.webkitGetAsEntry()).filter((e) => e !== null).map((e) => walk(e, '')));
  return out;
}

window.addEventListener('dragover', (e) => { e.preventDefault(); document.body.classList.add('drop'); });
window.addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.body.classList.remove('drop'); });
window.addEventListener('drop', (e) => { e.preventDefault(); document.body.classList.remove('drop'); if (e.dataTransfer) dropped(e.dataTransfer.items).then(openFiles, (x: Error) => say(x.message, true)); });

/** Something to do about a problem, as a button below the message. */
const offer = (label: string, act: () => void): HTMLElement => h('div', { className: 'offer' }, h('button', { type: 'button', onclick: act }, label));

const TOO_LITTLE = 'This device has too little graphics memory for this scene.';
/** The lightest picture has had its second chance. */
let retried = false;
// Too little memory shows while a scene loads. Later the reason is another one, like a new driver.
engine.onlost = () => {
  // Browsers show an empty, white canvas.
  canvas.style.visibility = 'hidden';
  const early = performance.now() - since < 90_000, next = early ? (lower(engine.level) ?? (retried ? null : engine.level)) : engine.level;
  retried ||= early && next === engine.level;
  if (next) void redraw(next, early); else say(TOO_LITTLE, true, offer('Try again', () => void redraw(engine.level, true)));
};

/** Only the picture is made again, not the scene. When the browser does not allow that, the page starts again at a lower level. */
async function redraw(next: Level, early: boolean): Promise<void> {
  const less = next !== engine.level;
  say('The graphics memory ran out. The picture is made again…');
  since = performance.now();
  if (!(await engine.restore(next))) {
    if (less) again(early); else say(TOO_LITTLE, true, offer('Load the page again', () => again(false)));
    return;
  }
  canvas.style.visibility = '';
  if (less) learn(next);
  // A scene that is still loading says it when it is there.
  if (less && !engine.runtime) { simpler = true; return; }
  panel.redraw();
  say(less ? SIMPLER : '');
}
// A user who chose the quality wants to keep it.
engine.onslow = () => {
  const next = lower(engine.level);
  if (!next || isLevel(asked) || chosen()) return;
  engine.level = next;
  learn(next, false);
  panel.redraw();
  say('This device is slow with this scene, so the picture is simpler now. You can change this in the panel under View.');
};
/** Whatever was left out of the present version of the scene has to be loaded. The other way round, nothing is. */
panel.onlevel = (l) => {
  engine.level = l;
  const e = current?.entry;
  if (e && compare(l, current!.level) > 0 && versionFor(e, l) !== versionFor(e, current!.level)) void openEntry(e);
};
engine.onmessage = (m) => { console.warn(m); panel.message(m); };
engine.onprogress = loading;
engine.onprepare = () => { notice.className = ''; notice.textContent = 'Preparing the picture…'; };
engine.onframe = (dt) => controls.update(dt);
engine.onrendered = drawLabels;
setInterval(() => {
  panel.refresh();
  hintAtSound();
  text(time, `${(engine.runtime?.clock.now ?? 0).toFixed(1)} s`);
  const mode = engine.view.kind === 'follow' ? 'Third person' : engine.view.kind === 'first' ? 'First person' : 'Follow the avatar';
  person.hidden = !engine.runtime?.avatars.walker;
  if (person.textContent !== mode) person.replaceChildren(icon(engine.view.kind === 'first' ? 'eye' : 'person'), mode);
  const label = engine.playing ? 'Pause' : 'Play';
  if (play.title !== label) { play.title = label; play.setAttribute('aria-label', label); play.replaceChildren(icon(engine.playing ? 'pause' : 'play')); }
}, 150);
Object.assign(window, { engine, controls });

// An old list in the cache would lead to versions that are too large for the device.
entries = await fetch('samples/index.json', { cache: 'no-cache' }).then((r) => r.json() as Promise<Entry[]>).catch(() => []);
picker.append(...entries.map((e) => h('option', {}, e.title)));
const url = query.get('url');
const first = entries.find((e) => e.id === query.get('scene')) ?? entries[0];
engine.start();
const begin = url ? { title: url.split('/').pop() || url, run: () => load({ url: new URL(url, document.baseURI).href }, { title: url.split('/').pop() || url, text: '' }) } : first && { title: first.title, run: () => openEntry(first) };
picker.selectedIndex = url || !first ? -1 : entries.indexOf(first);
if (!begin) say('No sample scenes were found. Open a file instead.', true);
// When not even the simplest picture worked, the page does not try again by itself.
else if (failed === level) say(`This device stopped the page while it showed “${begin.title}”, because it needs too much memory. Choose another scene below.`, true, offer('Load it anyway', () => void begin.run()));
else await begin.run();
