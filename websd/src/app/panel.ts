// The side panel: what the scene holds, how it is shown, and the live state of its MPEG extensions.
import type { DebugLayers } from '../engine/debug.ts';
import type { Engine, ViewMode } from '../engine/engine.ts';
import { isLevel } from '../engine/quality.ts';
import type { Level } from '../engine/quality.ts';
import { automatic, choose, chosen } from './level.ts';
import { AudioEngine } from '../engine/audio.ts';
import type { Listening } from '../engine/audio.ts';
import { SimulatedRuntime, TRACKABLE_NAMES } from '../engine/anchors.ts';
import type { SceneRuntime } from '../engine/runtime.ts';
import { recommendedViewports } from '../engine/viewport.ts';
import { supportOf } from '../gltf/support.ts';
import { m4 } from '../math/math.ts';
import type { Vec3 } from '../math/math.ts';
import type { StereoMode } from '../render/renderer.ts';
import { h, keep, text } from './dom.ts';
import type { Child } from './dom.ts';

export interface SceneInfo { title: string; text: string }
type Refresh = () => void;

const section = (title: string, ...body: (Child | Child[])[]): HTMLElement => h('section', {}, h('h2', {}, title), ...body);
const row = (label: string, control: HTMLElement, value?: HTMLElement): HTMLElement => h('label', { className: 'row' }, h('span', {}, label), control, value);
const TRIGGERS = ['collision', 'proximity', 'user input', 'visibility'];
const seconds = (t: number): string => (Number.isFinite(t) ? `${t.toFixed(1)} s` : 'live');

function slider(label: string, min: number, max: number, step: number, value: number, set: (v: number) => void): HTMLElement {
  const out = h('output', {}, value.toFixed(step < 0.01 ? 3 : 2));
  return row(label, h('input', { type: 'range', min: String(min), max: String(max), step: String(step), value: String(value), oninput: (e: Event) => { const v = Number((e.target as HTMLInputElement).value); out.textContent = v.toFixed(step < 0.01 ? 3 : 2); set(v); } }), out);
}
const check = (label: string, checked: boolean, set: (v: boolean) => void): HTMLElement => h('label', { className: 'check' }, h('input', { type: 'checkbox', checked, onchange: (e: Event) => set((e.target as HTMLInputElement).checked) }), label);

export class Panel {
  readonly root: HTMLElement;
  private readonly engine: Engine;
  private readonly tabs = new Map<string, { button: HTMLButtonElement; body: HTMLElement; refresh: Refresh[] }>();
  private current = 'Scene';
  private revision = -1;
  /** The user chose another quality. */
  onlevel: ((l: Level) => void) | null = null;
  private info: SceneInfo = { title: '', text: '' };
  private readonly messages: string[] = [];

  constructor(engine: Engine) {
    this.engine = engine;
    const list = h('div', { role: 'tablist', className: 'tabs', 'aria-label': 'Panel' });
    this.root = h('aside', { id: 'panel', 'aria-label': 'Scene details' }, list);
    for (const name of ['Scene', 'View', 'Live']) {
      const body = h('div', { role: 'tabpanel', id: `tab-${name}`, className: 'tab', hidden: name !== this.current, 'aria-label': name });
      const button = h('button', { type: 'button', role: 'tab', 'aria-selected': String(name === this.current), 'aria-controls': `tab-${name}`, onclick: () => this.select(name) }, name);
      list.append(button);
      this.root.append(body);
      this.tabs.set(name, { button, body, refresh: [] });
    }
    list.addEventListener('keydown', (e) => {
      const names = [...this.tabs.keys()], i = names.indexOf(this.current), d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (!d) return;
      this.select(names[(i + d + names.length) % names.length]!);
      this.tabs.get(this.current)!.button.focus();
    });
  }

  select(name: string): void {
    this.current = name;
    for (const [n, t] of this.tabs) { t.button.setAttribute('aria-selected', String(n === name)); t.button.tabIndex = n === name ? 0 : -1; t.body.hidden = n !== name; }
    this.refresh();
  }

  message(m: string): void { if (!this.messages.includes(m)) { this.messages.push(m); this.fill('Scene'); } }

  /** Settings changed somewhere else. */
  redraw(): void { this.fill('View'); }

  show(info: SceneInfo): void { this.info = info; this.messages.length = 0; this.revision = -1; this.refresh(); }

  /** Runs a few times per second. The content is only rebuilt when a scene update changed the document. */
  refresh(): void {
    const rt = this.engine.runtime;
    if (!rt) return;
    if (this.revision !== rt.revision) { this.revision = rt.revision; for (const n of this.tabs.keys()) this.fill(n); }
    for (const f of this.tabs.get(this.current)!.refresh) f();
  }

  private fill(name: string): void {
    const rt = this.engine.runtime;
    const t = this.tabs.get(name)!;
    t.refresh = [];
    if (!rt) return;
    t.body.replaceChildren(...(name === 'Scene' ? this.scene(rt) : name === 'View' ? this.view(rt, t.refresh) : this.live(rt, t.refresh)));
  }

  private scene(rt: SceneRuntime): HTMLElement[] {
    const { json } = rt;
    const names = [...(json.extensionsUsed ?? [])].sort((a, b) => Number(b.startsWith('MPEG')) - Number(a.startsWith('MPEG')) || a.localeCompare(b));
    const levels = { full: 'Supported', partial: 'In part', none: 'Not supported' };
    const count = (n: unknown[] | undefined, one: string, many = `${one}s`): string => `${n?.length ?? 0} ${n?.length === 1 ? one : many}`;
    return [
      h('section', {}, h('h1', {}, this.info.title), this.info.text && h('p', {}, this.info.text)),
      ...(this.messages.length ? [section('Messages', h('ul', { className: 'messages' }, this.messages.map((m) => h('li', {}, m))))] : []),
      section('Extensions', names.length ? h('ul', { className: 'extensions' }, names.map((n) => { const s = supportOf(n); return h('li', {}, h('code', {}, n), h('span', { className: `level ${s.level}` }, levels[s.level]), s.level !== 'full' && s.note && h('small', {}, s.note)); })) : h('p', {}, 'This scene uses core glTF only.')),
      section('Contents', h('p', { className: 'quiet' }, [count(json.nodes, 'node'), count(json.meshes, 'mesh', 'meshes'), count(json.materials, 'material'), count(json.textures, 'texture'), count(json.accessors, 'accessor'), count(json.animations, 'animation'), `container: ${rt.container}`].join(' · '))),
    ];
  }

  private view(rt: SceneRuntime, refresh: Refresh[]): HTMLElement[] {
    const { engine } = this;
    const s = engine.settings;
    const views: [string, ViewMode][] = [['Free camera', { kind: 'free' }], ...(rt.avatars.walker ? ([['Third person', { kind: 'follow' }], ['First person', { kind: 'first' }]] as [string, ViewMode][]) : []), ...rt.cameras.map((n): [string, ViewMode] => [rt.json.nodes![n]!.name ?? `Camera ${n}`, { kind: 'camera', node: n }]), ...recommendedViewports(rt.json, rt.scene).map((v, i): [string, ViewMode] => [`Recommended: ${v.name ?? i + 1}`, { kind: 'recommended', index: i }])];
    const key = (v: ViewMode): number => views.findIndex(([, x]) => JSON.stringify(x) === JSON.stringify(v));
    const select = h('select', { onchange: () => { const v = views[select.selectedIndex]![1]; if (v.kind === 'free') engine.takeOver(); else engine.setView(v); } }, views.map(([n]) => h('option', {}, n)));
    refresh.push(() => { const i = Math.max(0, key(engine.view)); if (select.selectedIndex !== i && document.activeElement !== select) select.selectedIndex = i; });
    const stereo = h('select', { onchange: () => { s.stereo = stereo.value as StereoMode; } }, ([['mono', 'Off'], ['side-by-side', 'Side by side'], ['anaglyph', 'Red and cyan glasses']] as const).map(([v, n]) => h('option', { value: v, selected: v === s.stereo }, n)));
    const listening = h('select', { onchange: () => { engine.audio.listening = listening.value as Listening; keep('listening', listening.value); } }, ([['headphones', 'Headphones'], ['loudspeakers', 'Loudspeakers']] as const).map(([v, n]) => h('option', { value: v, selected: v === engine.audio.listening }, n)));
    const variants = (rt.json.extensions?.KHR_materials_variants as { variants?: { name: string }[] } | undefined)?.variants ?? [];
    const variant = h('select', { onchange: () => { s.variant = variant.selectedIndex ? variant.selectedIndex - 1 : null; } }, h('option', {}, 'Default'), variants.map((v, i) => h('option', { selected: s.variant === i }, v.name)));
    const layers: [keyof DebugLayers, string][] = [['triggers', 'Trigger areas'], ['colliders', 'Colliders'], ['anchors', 'Trackables'], ['lights', 'Lights'], ['audio', 'Audio sources']];
    const names = { full: 'Full', medium: 'Medium', light: 'Light' }, mine = chosen();
    const quality = h('select', { title: 'Lower levels need less memory and are faster', onchange: () => { choose(isLevel(quality.value) ? quality.value : null); this.onlevel?.(chosen() ?? automatic()); this.fill('View'); } },
      h('option', { value: '', selected: !mine }, mine ? 'Automatic' : `Automatic (${names[engine.level].toLowerCase()})`), (Object.keys(names) as Level[]).map((l) => h('option', { value: l, selected: mine === l }, names[l])));
    const stats = h('p', { className: 'quiet' });
    refresh.push(() => text(stats, `${Math.round(engine.fps)} frames/s · ${engine.stats.draws} draws · ${engine.stats.triangles.toLocaleString('en')} triangles${engine.stats.splats ? ` · ${engine.stats.splats.toLocaleString('en')} splats` : ''} · light from ${engine.stats.environment}`));
    return [
      section('Camera', row('View', select)),
      ...(variants.length ? [section('Material variant', row('Variant', variant))] : []),
      section('Stereo', row('Mode', stereo), slider('Eye distance (m)', 0, 0.15, 0.001, s.eyeDistance, (v) => { s.eyeDistance = v; }), slider('Zero parallax (m)', 0.3, 12, 0.1, s.convergence, (v) => { s.convergence = v; })),
      ...(AudioEngine.sources(rt.json, rt.graph.nodes, rt.scene).length ? [section('Sound', row('I listen with', listening))] : []),
      section('Picture', row('Quality', quality), slider('Exposure', 0.1, 4, 0.05, s.exposure, (v) => { s.exposure = v; }), slider('Glow', 0, 1.5, 0.05, s.bloom, (v) => { s.bloom = v; }), check('Show the sky', s.showSky, (v) => { s.showSky = v; }), check('Shadows', s.shadows, (v) => { s.shadows = v; }), check('Reflections in water', s.reflections, (v) => { s.reflections = v; })),
      ...(rt.avatars.canWalk ? [section('Avatar', check('Walk where I click', s.clickToWalk, (v) => { s.clickToWalk = v; }))] : []),
      section('Show in the scene', ...layers.map(([k, n]) => check(n, s.debug[k], (v) => { s.debug[k] = v; }))),
      section('Performance', stats),
    ];
  }

  private live(rt: SceneRuntime, refresh: Refresh[]): HTMLElement[] {
    const { engine } = this;
    const out: HTMLElement[] = [];
    const def = rt.interactivity.definition;

    const status = rt.interactivity.status();
    if (status.length) {
      const items = status.map((b) => {
        const runs = h('span', { className: 'quiet' });
        const chips = b.triggers.map((t) => h('span', { className: 'chip' }, TRIGGERS[def?.triggers?.[t.index]?.type ?? -1] ?? '?'));
        return { runs, chips, li: h('li', {}, h('div', { className: 'head' }, h('strong', {}, b.name), runs, h('button', { type: 'button', className: 'small', onclick: () => rt.interactivity.force(b.index, rt.clock.now), 'aria-label': `Run ${b.name}` }, 'Run')), h('div', { className: 'chips' }, chips)) };
      });
      refresh.push(() => { for (const [i, b] of rt.interactivity.status().entries()) { const it = items[i]; if (!it) continue; text(it.runs, `${b.runs} ×`); b.triggers.forEach((t, k) => it.chips[k]?.classList.toggle('on', t.active)); } });
      const log = h('ol', { className: 'log' });
      let last: unknown = null;
      refresh.push(() => { const l = rt.interactivity.log; if (l.at(-1) === last) return; last = l.at(-1); log.replaceChildren(...l.slice(-8).reverse().map((e) => h('li', {}, h('time', {}, seconds(e.time)), ` ${e.behavior === null ? '' : `${status[e.behavior]?.name ?? e.behavior}: `}${e.text}`))); });
      out.push(section('Behaviors', h('p', { className: 'quiet' }, 'A lit trigger is true right now.'), h('ul', { className: 'cards' }, items.map((i) => i.li)), log));
    }

    const xr = rt.anchors.runtime;
    if (rt.anchors.states.length && xr instanceof SimulatedRuntime) {
      const cards = rt.anchors.states.map((s) => {
        const t = s.anchor.trackable;
        const state = h('span', { className: 'quiet' });
        const start = m4.from((xr.locate(s.trackable, t, rt.user) ?? { pose: m4.identity() }).pose);
        const by: Vec3 = [0, 0, 0];
        const move = (i: number, v: number): void => { by[i] = v; const p = m4.from(start); for (let k = 0; k < 3; k++) p[12 + k] = start[12 + k]! + by[k]!; xr.poses.set(t, p); };
        refresh.push(() => { const now = rt.anchors.states.find((x) => x.index === s.index); text(state, !now?.tracked ? 'lost' : now.reason || 'anchored'); });
        const movable = ![1, 2].includes(s.trackable.type);
        return h('li', {}, h('div', { className: 'head' }, h('strong', {}, `${s.nodes.map((n) => n.json.name).filter(Boolean).join(', ') || 'Scene'} on ${TRACKABLE_NAMES[s.trackable.type]}`), state),
          movable && ['x', 'y', 'z'].map((a, i) => slider(`Move ${a} (m)`, -1, 1, 0.01, 0, (v) => move(i, v))), check('Lose the trackable', xr.lost.has(t), (v) => { if (v) xr.lost.add(t); else xr.lost.delete(t); }));
      });
      out.push(section('Anchors', h('p', { className: 'quiet' }, 'The trackables are simulated.'), check('Use the anchors', rt.anchors.enabled, (v) => { rt.anchors.enabled = v; }), h('ul', { className: 'cards' }, cards)));
    }

    if (rt.avatars.avatars.length) {
      out.push(section('Avatars', check('Look at the viewer', rt.avatars.attentive, (v) => { rt.avatars.attentive = v; if (!v) for (const a of rt.avatars.avatars) a.relax(); }), ...rt.avatars.avatars.map((a) => h('div', { className: 'head' }, h('strong', {}, a.node.json.name ?? 'Avatar'), h('span', { className: 'quiet' }, `${a.parts.size} mapped parts`), ...['wave', 'bow'].map((g) => h('button', { type: 'button', className: 'small', onclick: () => rt.avatars.play(a, g, rt.clock.now) }, g === 'wave' ? 'Wave' : 'Bow')))), ...rt.avatars.avatars.flatMap((a) => a.problems.map((p) => h('p', { className: 'problem' }, p)))));
    }

    if (rt.media.entries.length) {
      const items = rt.media.entries.map((e) => {
        const state = h('span', { className: 'quiet' });
        const bars = e.buffers.map(() => h('span', { className: 'cells', title: 'Frames in the circular buffer. The bright ones are not read yet.' }));
        const problem = h('p', { className: 'problem', hidden: true });
        refresh.push(() => {
          const now = rt.media.entries[e.index];
          if (!now) return;
          text(state, `${now.timeline.state} · ${seconds(now.timeline.position(rt.clock.now))} of ${seconds(now.timeline.span)}`);
          problem.hidden = !now.error;
          if (now.error) text(problem, now.error);
          now.buffers.forEach((b, k) => {
            const c = rt.store.circular.get(b)?.buffer, bar = bars[k];
            if (!c || !bar) return;
            const n = Math.min(c.count, 32);
            if (bar.childElementCount !== n) bar.replaceChildren(...Array.from({ length: n }, () => h('i')));
            for (let i = 0; i < n; i++) bar.children[i]!.className = i < Math.round((c.unread / c.count) * n) ? 'on' : '';
          });
        });
        return h('li', {}, h('div', { className: 'head' }, h('strong', {}, e.item.name ?? `media ${e.index}`), state), ...bars, problem);
      });
      out.push(section('Media and circular buffers', h('ul', { className: 'cards' }, items)));
    }

    const sources = AudioEngine.sources(rt.json, rt.graph.nodes, rt.scene);
    if (sources.length) {
      const meters = sources.map(({ source, node }) => { const level = h('meter', { min: 0, max: 1, value: 0 }), note = h('span', { className: 'quiet' }); return { id: source.id, level, note, li: h('li', {}, h('div', { className: 'head' }, h('strong', {}, node?.json.name ?? `source ${source.id}`), note), level) }; });
      refresh.push(() => { const st = engine.audio.status(); for (const m of meters) { const v = st.find((x) => x.id === m.id); m.level.value = v?.playing ? v.gain : 0; text(m.note, !engine.audio.running ? 'sound is off' : !v?.playing ? 'silent' : v.type === 'HOA' ? 'ambisonics' : `${v.distance.toFixed(1)} m · gain ${v.gain.toFixed(2)}`); } });
      out.push(section('Audio sources', h('ul', { className: 'cards' }, meters.map((m) => m.li))));
    }

    const mapped = h('ul', { className: 'cards' });
    if (rt.graph.nodes.some((n) => n.json.extensions?.MPEG_node_mapping)) {
      refresh.push(() => { const all = [...rt.mapping.active.map((a) => `${a.urn}: ${a.nodes} nodes`), ...[...rt.mapping.missing].map((u) => `${u}: no such renderer here`)]; if (mapped.childElementCount !== all.length) mapped.replaceChildren(...all.map((t) => h('li', {}, t))); });
      out.push(section('External renderers', mapped));
    }
    return out.length ? out : [section('Live state', h('p', {}, 'This scene has no behaviors, anchors, avatars or media.'))];
  }
}
