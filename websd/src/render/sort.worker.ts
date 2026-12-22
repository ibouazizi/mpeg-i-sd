import { sortSplats } from './splat-data.ts';

interface Request { id: number; version: number; positions?: Float32Array; camera?: number[]; metric?: number[] }

const sets = new Map<number, Float32Array>();
const post = self.postMessage.bind(self) as (m: unknown, t: Transferable[]) => void;

self.onmessage = (e: MessageEvent<Request>) => {
  const { id, version, positions, camera, metric } = e.data;
  if (positions) sets.set(id, positions);
  const p = sets.get(id);
  if (!p) return;
  if (!camera) { if (!positions) sets.delete(id); return; }
  const order = sortSplats(p, camera, metric!);
  post({ id, version, order }, [order.buffer]);
};
