// Media handlers that the web MAF registers by default.
import { AudioFeeder, decodeAudio } from './feeders/audio.ts';
import { MetadataFeeder } from './feeders/metadata.ts';
import { ElementFeeder, VideoFeeder } from './feeders/video.ts';
import { parseShared } from './iso-cache.ts';
import { findTrack, isIsobmff } from './isobmff.ts';
import { MediaAccessFunction } from './maf.ts';
import type { AlternativeLocation, FeederContext, MediaFetcher, MediaHandler } from './maf.ts';

const base = (mime: string): string => mime.split(';')[0]!.trim().toLowerCase();

const audioRate = (c: FeederContext): number => c.infos[0]?.outputMedia?.sampleRate ?? 48000;

const isobmffHandler: MediaHandler = {
  name: 'ISOBMFF',
  supports: (a) => ['video/mp4', 'audio/mp4', 'application/mp4'].includes(base(a.mimeType)),
  async open(c) {
    const bytes = await c.fetcher.bytes(c.alternative.uri);
    if (!isIsobmff(bytes)) throw new Error('not an ISO base media file');
    const file = parseShared(bytes);
    const tracks = c.tracks.length ? c.tracks.map((t) => findTrack(file, t.track)).filter((t) => t !== undefined) : file.tracks;
    if (!tracks.length) throw new Error('none of the listed tracks is in the file');
    const role = c.infos[0]?.role;
    if (role === 'pcm') return new AudioFeeder(await decodeAudio(() => c.fetcher.own(c.alternative.uri), audioRate(c)), c.buffer, c.infos);
    if (role === 'texture') {
      const v = tracks.find((t) => t.handler === 'vide');
      if (!v) throw new Error('the file has no video track for this texture');
      if (typeof VideoDecoder === 'undefined') return ElementFeeder.open(await c.fetcher.url(c.alternative.uri), c.buffer);
      return VideoFeeder.open(file, v, c.buffer, c.infos, c.fail);
    }
    return new MetadataFeeder(file, tracks.filter((t) => t.handler === 'meta'), c.buffer, c.infos);
  },
};

const audioHandler: MediaHandler = {
  name: 'audio',
  supports: (a) => base(a.mimeType).startsWith('audio/') && base(a.mimeType) !== 'audio/mp4',
  open: async (c) => new AudioFeeder(await decodeAudio(() => c.fetcher.own(c.alternative.uri), audioRate(c)), c.buffer, c.infos),
};

const elementHandler: MediaHandler = {
  name: 'video element',
  supports: (a) => base(a.mimeType).startsWith('video/') && base(a.mimeType) !== 'video/mp4' && document.createElement('video').canPlayType(a.mimeType) !== '',
  open: async (c) => ElementFeeder.open(await c.fetcher.url(c.alternative.uri), c.buffer),
};

export interface RtMediaRef { scheme: 'rtp' | 'srtp' | 'rtmedia'; host: string | null; port: number | null; by: 'mid' | 'label' | 'index'; id: string; params: Record<string, string> }

/** Parses the URL scheme of Annex C. */
export function parseRtMediaUrl(url: string): RtMediaRef {
  const m = /^(rtp|srtp|rtmedia):\/\/([^?]*)\?(.+)$/i.exec(url);
  if (!m) throw new Error(`"${url}" is not an rtp, srtp or rtmedia URL with a stream identifier (Annex C)`);
  const [first, ...rest] = m[3]!.split('&').map((q) => { const i = q.indexOf('='); return [q.slice(0, i), decodeURIComponent(q.slice(i + 1))] as const; });
  const [by, id] = first!;
  if (by !== 'mid' && by !== 'label' && by !== 'index') throw new Error(`"${url}": the first query item shall be mid, label or index (Annex C)`);
  const h = /^(\[[^\]]+\]|[^:]*)(?::(\d+))?$/.exec(m[2]!);
  const host = h?.[1] && h[1] !== '@' ? h[1] : null;
  return { scheme: m[1]!.toLowerCase() as RtMediaRef['scheme'], host, port: h?.[2] ? Number(h[2]) : null, by, id, params: Object.fromEntries(rest) };
}

/** Finds the live stream for an Annex C URL. The application supplies it, for example from an RTCPeerConnection. */
export type RealTimeResolver = (ref: RtMediaRef) => Promise<MediaStream | null>;

export function realTimeHandler(resolve: RealTimeResolver): MediaHandler {
  return {
    name: 'real-time stream',
    supports: (a: AlternativeLocation) => /^(rtp|srtp|rtmedia):/i.test(a.uri),
    async open(c) {
      const stream = await resolve(parseRtMediaUrl(c.alternative.uri));
      if (!stream) throw new Error(`no session provides ${c.alternative.uri}`);
      return ElementFeeder.open(stream, c.buffer);
    },
  };
}

export function createWebMaf(fetcher: MediaFetcher, realTime: RealTimeResolver = async () => null): MediaAccessFunction {
  const maf = new MediaAccessFunction(fetcher);
  for (const h of [elementHandler, audioHandler, isobmffHandler, realTimeHandler(realTime)]) maf.register(h);
  return maf;
}
