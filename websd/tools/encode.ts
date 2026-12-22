// Encodes the video of the samples with WebCodecs and stores it through the development server.
// Run in the browser: await (await import('/tools/encode.ts')).run()
import { entries, writeIsobmff } from '../src/mpeg/isobmff-writer.ts';

export async function encode(width: number, height: number, frames: number, fps: number, draw: (g: OffscreenCanvasRenderingContext2D, t: number) => void, bitrate = 1_200_000): Promise<Uint8Array> {
  const canvas = new OffscreenCanvas(width, height);
  const g = canvas.getContext('2d')!;
  const out: { data: Uint8Array; duration: number; sync: boolean }[] = [];
  let avcC: Uint8Array | null = null;
  const enc = new VideoEncoder({
    output(c, meta) {
      const d = meta?.decoderConfig?.description;
      if (d) avcC = new Uint8Array(ArrayBuffer.isView(d) ? d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength) as ArrayBuffer : (d as ArrayBuffer).slice(0));
      const data = new Uint8Array(c.byteLength);
      c.copyTo(data);
      out.push({ data, duration: 1, sync: c.type === 'key' });
    },
    error(e) { throw e; },
  });
  enc.configure({ codec: 'avc1.42E01E', width, height, bitrate, framerate: fps, avc: { format: 'avc' }, latencyMode: 'quality' });
  for (let i = 0; i < frames; i++) {
    draw(g, i / frames);
    const f = new VideoFrame(canvas, { timestamp: Math.round((i / fps) * 1e6) });
    enc.encode(f, { keyFrame: i % fps === 0 });
    f.close();
    while (enc.encodeQueueSize > 8) await new Promise((r) => setTimeout(r, 2));
  }
  await enc.flush();
  if (!avcC) throw new Error('the encoder gave no decoder configuration');
  return writeIsobmff({ brands: ['isom', 'avc1', 'mp42'], tracks: [{ handler: 'vide', timescale: fps, entry: entries.avc1(width, height, avcC), width, height, samples: out }] });
}

async function save(name: string, data: Uint8Array): Promise<string> {
  const r = await fetch(`/__save/${name}`, { method: 'POST', body: data as BodyInit });
  if (!r.ok) throw new Error(`${name}: ${r.status}`);
  return `${name} ${Math.round(data.length / 1024)} KiB`;
}

/** Layered waves under a red sun. It repeats without a jump. */
function waves(g: OffscreenCanvasRenderingContext2D, t: number): void {
  const { width: w, height: h } = g.canvas;
  const a = t * 2 * Math.PI;
  const sky = g.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, '#f6d9b0'); sky.addColorStop(1, '#e9a07a');
  g.fillStyle = sky; g.fillRect(0, 0, w, h);
  g.fillStyle = '#c8202c'; g.beginPath(); g.arc(w * 0.68, h * (0.36 + 0.02 * Math.sin(a)), h * 0.17, 0, 7); g.fill();
  g.fillStyle = '#8fa3b8'; g.beginPath(); g.moveTo(w * 0.05, h * 0.72); g.lineTo(w * 0.3, h * 0.28); g.lineTo(w * 0.36, h * 0.28); g.lineTo(w * 0.62, h * 0.72); g.fill();
  g.fillStyle = '#fbfbff'; g.beginPath(); g.moveTo(w * 0.242, h * 0.38); g.lineTo(w * 0.3, h * 0.28); g.lineTo(w * 0.36, h * 0.28); g.lineTo(w * 0.419, h * 0.38); g.lineTo(w * 0.37, h * 0.35); g.lineTo(w * 0.33, h * 0.4); g.lineTo(w * 0.29, h * 0.35); g.fill();
  ['#5d93ad', '#3b7597', '#24587d', '#153d5f'].forEach((c, k) => {
    const y0 = h * (0.62 + k * 0.1), amp = h * (0.03 + k * 0.012), n = 3 + k;
    const y = (x: number): number => y0 + amp * Math.sin((x / w) * 2 * Math.PI * n - a * (k + 1)) + amp * 0.4 * Math.sin((x / w) * 4 * Math.PI * n + a);
    g.fillStyle = c; g.beginPath(); g.moveTo(0, h);
    for (let x = 0; x <= w; x += 4) g.lineTo(x, y(x));
    g.lineTo(w, h); g.fill();
    g.strokeStyle = '#eef6fa'; g.lineWidth = 3 + k; g.beginPath();
    for (let x = 0; x <= w; x += 4) g.lineTo(x, y(x));
    g.stroke();
  });
}

export async function run(): Promise<string[]> { return [await save('cinema/waves.mp4', await encode(640, 360, 120, 30, waves))]; }
