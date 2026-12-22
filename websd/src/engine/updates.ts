// MPEG_scene_dynamic (5.2.4): scene updates from a glTF JSON track (7.2) or from a single patch document.
import type { Gltf } from '../gltf/types.ts';
import { applyPatch, validateReferences } from '../mpeg/json-patch.ts';
import type { PatchOp } from '../mpeg/json-patch.ts';
import { parseShared } from '../mpeg/iso-cache.ts';
import { findTrack, isIsobmff, sampleData } from '../mpeg/isobmff.ts';
import type { MediaFetcher } from '../mpeg/maf.ts';
import type { MediaTimeline } from '../mpeg/clock.ts';
import type { MpegMediaItem, MpegSceneDynamic } from '../gltf/types.ts';

export interface UpdateSample { time: number; end: number; sync: boolean; redundant: boolean; doc: Gltf | PatchOp[] }
export interface UpdateTrack { samples: UpdateSample[]; mode: number; duration: number }

export interface UpdateReport { time: number; kind: 'patch' | 'document'; applied: number; discarded: number; error?: string }

/** Copies `from` over `to`, keeping objects that are equal in both, so that their run-time state survives. */
export function mergeDocument(to: any, from: any): void {
  for (const k of Object.keys(to)) if (!(k in from)) delete to[k];
  for (const [k, v] of Object.entries(from)) {
    const old = to[k];
    if (Array.isArray(v) && Array.isArray(old)) {
      to[k] = v.map((x, i) => { const o = old[i]; if (x && o && typeof x === 'object' && typeof o === 'object' && !Array.isArray(x)) { mergeDocument(o, x); return o; } return x; });
    } else if (v && old && typeof v === 'object' && typeof old === 'object' && !Array.isArray(v) && !Array.isArray(old)) mergeDocument(old, v);
    else to[k] = v;
  }
}

export async function loadUpdates(fetcher: MediaFetcher, item: MpegMediaItem, dyn: MpegSceneDynamic): Promise<UpdateTrack> {
  const errors: string[] = [];
  for (const alt of item.alternatives) {
    try {
      const bytes = await fetcher.bytes(alt.uri);
      if (!isIsobmff(bytes)) {
        // A bare patch or scene document has no time of its own: it becomes active when its media starts.
        const doc = JSON.parse(new TextDecoder().decode(bytes));
        return { samples: [{ time: 0, end: Infinity, sync: !Array.isArray(doc), redundant: false, doc }], mode: 0, duration: Infinity };
      }
      const file = parseShared(bytes);
      const listed = dyn.track === undefined ? alt.tracks : alt.tracks?.[dyn.track] ? [alt.tracks[dyn.track]!] : undefined;
      if (dyn.track !== undefined && !listed) throw new Error(`track ${dyn.track} is not listed`);
      const tracks = (listed ? listed.map((t) => findTrack(file, t.track)) : file.tracks).filter((t) => t?.entry.mimeFormat === 'model/gltf+json');
      if (!tracks.length) throw new Error('no glTF JSON track');
      const samples = tracks.flatMap((t) => t!.samples.map((s) => ({
        time: s.pts, end: s.pts + s.duration, sync: s.sync, redundant: s.redundant, doc: JSON.parse(new TextDecoder().decode(sampleData(file, s))),
      }))).sort((a, b) => a.time - b.time);
      for (const s of samples) if (s.sync === Array.isArray(s.doc)) throw new Error('sync samples shall hold glTF documents and other samples patch documents (7.2.1)');
      return { samples, mode: tracks[0]!.entry.updateMode ?? 0, duration: Math.max(...tracks.map((t) => t!.duration)) };
    } catch (e) { errors.push(`${alt.uri}: ${(e as Error).message}`); }
  }
  throw new Error(errors.join('; ') || 'no alternatives');
}

export class SceneUpdater {
  readonly reports: UpdateReport[] = [];
  private next = 0;
  /** Base document of update mode 1: the last sync sample, or the original file. */
  private base: string;
  private seen = -Infinity;
  private entry = true;
  readonly track: UpdateTrack;
  readonly timeline: MediaTimeline;

  constructor(track: UpdateTrack, timeline: MediaTimeline, original: Gltf) {
    this.track = track;
    this.timeline = timeline;
    this.base = JSON.stringify(original);
    timeline.duration = track.duration;
    timeline.ready = true;
  }

  /** Applies all samples that became active. Returns true when the document changed. */
  update(json: Gltf, now: number): boolean {
    if (this.timeline.state === 'waiting') return false;
    const t = this.timeline.sourceTime(now);
    const { samples, mode } = this.track;
    // The media looped: start again from the first sample.
    if (t < this.seen - 1e-6) { this.next = 0; this.entry = true; if (mode === 1 || !samples[0]?.sync) mergeDocument(json, JSON.parse(this.base)); }
    this.seen = t;
    let changed = false;
    for (; this.next < samples.length && samples[this.next]!.time <= t + 1e-6; this.next++) {
      const s = samples[this.next]!;
      // 7.7: a redundant sample only counts when processing starts with it.
      if (s.redundant && !this.entry) continue;
      this.entry = false;
      const r: UpdateReport = { time: now, kind: s.sync ? 'document' : 'patch', applied: 0, discarded: 0 };
      try {
        if (Array.isArray(s.doc)) {
          const res = this.patch(json, s.doc, mode);
          r.applied = res.applied;
          r.discarded = res.discarded.length;
        } else {
          validateReferences(s.doc);
          mergeDocument(json, structuredClone(s.doc));
          this.base = JSON.stringify(s.doc);
          r.applied = 1;
        }
        changed = true;
      } catch (e) { r.error = (e as Error).message; }
      this.reports.push(r);
    }
    return changed;
  }

  private patch(json: Gltf, ops: PatchOp[], mode: number): ReturnType<typeof applyPatch> {
    if (mode === 0) return applyPatch(json, ops, validateReferences);
    if (mode !== 1) throw new Error(`update_mode ${mode} is reserved`);
    const doc = JSON.parse(this.base) as Gltf;
    const res = applyPatch(doc, ops, validateReferences);
    mergeDocument(json, doc);
    return res;
  }
}
