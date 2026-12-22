import { Builder, png, shapes, wav } from '../builder.ts';
import type { Sample } from './index.ts';
import { FLOOR, yaw } from './tracks.ts';

export const cinema: Sample = {
  id: 'cinema', title: 'Video textures and stereo', main: 'cinema.gltf',
  text: 'H.264 video in MPEG_texture_video, as RGBA on the left and as YCbCr planes with MPEG_sampler_YCbCr on the right. The picture in the middle has one layer per eye: switch the stereo mode to see it.',
  extensions: ['MPEG_media', 'MPEG_texture_video', 'MPEG_sampler_YCbCr', 'MPEG_material_stereo', 'MPEG_buffer_circular'],
  make() {
    const b = new Builder('cinema');
    const W = 640, H = 360;
    const video = (name: string): number => b.media({ name, alternatives: [{ uri: 'waves.mp4', mimeType: 'video/mp4;codecs="avc1.42E01E"', tracks: [{ track: '#track_ID=1', codecs: 'avc1.42E01E' }] }] });
    const rgba = b.videoTexture(video('waves'), W, H);
    b.use('MPEG_sampler_YCbCr');
    const y = b.timed(video('waves (planes)'), [{ type: 'SCALAR', componentType: 5121, count: (W * H * 3) / 2 }], { count: 4 })[0];
    b.sampler();
    b.json.samplers!.push({ magFilter: 9729, minFilter: 9987, extensions: { MPEG_sampler_YCbCr: { ycbcrModel: 2, ycbcrRange: 1, chromaFilter: 1 } } });
    b.json.textures!.push({ sampler: b.json.samplers!.length - 1, extensions: { MPEG_texture_video: { accessor: y!, width: W, height: H, format: 'VK_FORMAT_G8_B8R8_2PLANE_420_UNORM' } } });
    const planes = b.json.textures!.length - 1;
    const frame = b.mesh(shapes.box(3.4, 2.02, 0.1), b.material('frame', [0.02, 0.02, 0.025], 0.2, 0.4), 'frame');
    const screen = (name: string, texture: number, x: number, turn: number): void => {
      const n = b.node({ name, translation: [x, 1.5, 0], rotation: yaw(turn) });
      b.node({ name: 'frame', mesh: frame, translation: [0, 0, -0.06] }, n);
      b.node({ name: 'picture', mesh: b.mesh(shapes.plane(3.2, 1.8), b.material(name, [0, 0, 0], 0, 0.35, { emissiveFactor: [1, 1, 1], emissiveTexture: { index: texture } }), name) }, n);
    };
    screen('RGBA screen', rgba, -3.3, 0.55);
    screen('YCbCr screen', planes, 3.3, -0.55);

    // Random dots and shapes at three depths, one picture per eye.
    const S = 512;
    const eye = (e: number) => (px: number, py: number): number[] => {
      const layer = (d: number): [number, number] => [(px + e * d) / S - 0.5, 0.5 - py / S];
      let [x, v] = layer(22);
      if (Math.abs(Math.hypot(x, v + 0.02) - 0.16) < 0.035) return [0.95, 0.25, 0.15, 1];
      [x, v] = layer(8);
      if (v < 0.12 * Math.sin(x * 9 + 1) - 0.1) return [0.12, 0.3 + 0.2 * Math.sin(x * 60) ** 2, 0.42, 1];
      [x, v] = layer(-6);
      if (v < 0.22 - Math.abs(x) * 0.75) return v > 0.22 - Math.abs(x) * 0.75 - 0.12 && v > 0.09 ? [0.96, 0.96, 1, 1] : [0.33, 0.4, 0.58, 1];
      [x, v] = layer(-18);
      return [0.98 - v * 0.6, 0.72 - v * 0.35, 0.55 + v * 0.3, 1];
    };
    const left = b.image('left.png', png(S, S, eye(-1))), right = b.image('right.png', png(S, S, eye(1)));
    const poster = b.material('stereo picture', [0, 0, 0], 0, 0.6, { pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], baseColorTexture: { index: left }, metallicFactor: 0, roughnessFactor: 0.6 }, extensions: { KHR_materials_unlit: {}, MPEG_material_stereo: { layers: [{ primaryReference: true, texture: left, eyeChannel: 0 }, { primaryReference: false, texture: right, eyeChannel: 1 }] } } });
    b.node({ name: 'stereo picture', mesh: b.mesh(shapes.plane(1.9, 1.9), poster, 'stereo picture'), translation: [0, 1.5, -0.8] });
    b.node({ name: 'floor', mesh: b.mesh(shapes.plane(16, 10), b.material('floor', [0.2, 0.2, 0.22], 0, 0.25), 'floor'), rotation: FLOOR });
    b.light('point', [1, 0.95, 0.9], 25, { name: 'lamp', translation: [0, 3.6, 2.5] });
    b.camera([0, 1.8, 7], [0, 1.4, 0], 0.75);
    return b.finish();
  },
};

export const sound: Sample = {
  id: 'sound', title: 'Spatial audio', main: 'sound.gltf',
  text: 'Walk between the sources with W A S D. Each uses a different distance model. A wind recording in first-order ambisonics surrounds you, and the bell rings in a large hall. Press Sound first.',
  extensions: ['MPEG_audio_spatial', 'MPEG_media', 'MPEG_buffer_circular', 'MPEG_accessor_timed'],
  make() {
    const b = new Builder('sound');
    const rate = 24000;
    let seed = 7;
    const rnd = (): number => { seed = (seed * 16807) % 2147483647; return seed / 1073741823.5 - 1; };
    const pluck = (out: Float32Array, at: number, f: number, g: number): void => {
      const n = Math.round(rate / f), s = Float32Array.from({ length: n }, rnd);
      for (let i = 0; i < rate * 1.8; i++) { const k = i % n; const v = s[k]!; s[k] = 0.4985 * (v + s[(k + 1) % n]!); const p = Math.round(at * rate) + i; out[p % out.length] = out[p % out.length]! + v * g; }
    };
    // Koto-like phrase in the in scale.
    const koto = new Float32Array(rate * 8);
    [[0, 293.7], [0.5, 311.1], [1, 392], [1.75, 440], [2, 466.2], [3, 440], [3.5, 392], [4, 587.3], [4.75, 466.2], [5, 440], [6, 311.1], [6.5, 293.7]].forEach(([t, f]) => pluck(koto, t!, f!, 0.5));
    const bell = Float32Array.from({ length: rate * 6 }, (_, i) => { const t = i / rate; return [[1, 1], [2.76, 0.5], [5.4, 0.25], [8.93, 0.12]].reduce((s, [r, a]) => s + a! * Math.sin(2 * Math.PI * 174.6 * r! * t) * Math.exp(-t * (0.8 + r! * 0.5)), 0) * 0.45 * Math.min(1, i / 40); });
    const water = new Float32Array(rate * 5);
    for (let d = 0; d < 160; d++) { const at = Math.floor(((rnd() + 1) / 2) * water.length), f = 500 + (rnd() + 1) * 900, len = 0.03 + (rnd() + 1) * 0.03; for (let i = 0; i < len * rate; i++) { const p = (at + i) % water.length; water[p] = water[p]! + 0.16 * Math.sin(2 * Math.PI * f * (1 + (i / rate) * 9) * (i / rate)) * Math.sin((Math.PI * i) / (len * rate)); } }
    // Wind that circles the listener: W, Y, Z, X with N3D weights.
    const N = rate * 10, hoa = [0, 1, 2, 3].map(() => new Float32Array(N));
    let lp = 0;
    for (let i = 0; i < N; i++) { const t = (i / N) * 2 * Math.PI; lp += 0.05 * (rnd() - lp); const v = lp * (0.55 + 0.35 * Math.sin(3 * t)); const s = Math.sqrt(3); hoa[0]![i] = v; hoa[1]![i] = v * s * Math.sin(t); hoa[2]![i] = 0; hoa[3]![i] = v * s * Math.cos(t); }
    b.files.set('koto.wav', wav(rate, [koto])); b.files.set('bell.wav', wav(rate, [bell])); b.files.set('water.wav', wav(rate, [water])); b.files.set('wind.wav', wav(rate, hoa));

    b.use('MPEG_audio_spatial');
    const colors = { koto: [0.75, 0.3, 0.1], bell: [0.2, 0.45, 0.3], water: [0.1, 0.35, 0.7] } as Record<string, number[]>;
    const place = (name: string, id: number, at: number[], source: object, shape: number): void => {
      const m = b.media({ name, alternatives: [{ uri: `${name}.wav`, mimeType: 'audio/wav' }] });
      const [acc] = b.timed(m, [{ type: 'SCALAR', count: 1024 }]);
      const n = b.node({ name, mesh: shape, translation: at });
      b.json.nodes![n]!.extensions = { MPEG_audio_spatial: { sources: [{ id, type: 'Object', targetSampleRate: rate, accessors: [acc], ...source }] } };
    };
    const mat = (n: string): number => b.material(n, colors[n]!, 0.1, 0.35);
    place('koto', 1, [-3, 0.6, 0], { attenuation: 'inverseDistance', referenceDistance: 1, attenuationParameters: [50, 1.2] }, b.mesh(shapes.box(1.4, 0.2, 0.4), mat('koto'), 'koto'));
    place('bell', 2, [3, 1.2, -1.5], { attenuation: 'exponentialDistance', referenceDistance: 1.5, attenuationParameters: [60, 1], pregain: -3, reverbFeed: [0], reverbFeedGain: [-3] }, b.mesh(shapes.cylinder(0.42, 0.8, 48, 0.28), mat('bell'), 'bell'));
    place('water', 3, [0, 0.15, -4], { attenuation: 'linearDistance', referenceDistance: 1, attenuationParameters: [8, 1] }, b.mesh(shapes.cylinder(0.9, 0.3), mat('water'), 'water'));
    const wind = b.media({ name: 'wind', alternatives: [{ uri: 'wind.wav', mimeType: 'audio/wav' }] });
    const ch = b.timed(wind, [0, 1, 2, 3].map(() => ({ type: 'SCALAR' as const, count: 1024 })));
    b.sceneExtension('MPEG_audio_spatial', { sources: [{ id: 4, type: 'HOA', targetSampleRate: rate, pregain: -6, accessors: ch }], reverbs: [{ id: 0, predelay: 0.02, properties: [{ frequency: 250, RT60: 3.2, DSR: -4 }, { frequency: 1500, RT60: 2.4, DSR: -6 }, { frequency: 6000, RT60: 1.1, DSR: -10 }] }] });
    b.node({ name: 'floor', mesh: b.mesh(shapes.plane(16, 14), b.material('floor', [0.36, 0.33, 0.3], 0, 0.8), 'floor'), rotation: FLOOR });
    b.light('directional', [1, 0.95, 0.9], 2.2, { name: 'sun', rotation: [-0.42, 0.33, 0.17, 0.83] });
    b.camera([0, 1.7, 5], [0, 0.8, -1], 0.85, { extensions: { MPEG_audio_spatial: { listener: { id: 0 } } } });
    return b.finish();
  },
};
