import { Worker } from 'node:worker_threads';
import { createRequire } from 'node:module';
import { logger } from '../config/logger.js';

/**
 * HEIC/HEIF (iPhone photo) → JPEG, for screens that can't draw HEIC
 * (Android app, older browsers). Decoding is CPU-heavy WebAssembly, so it runs
 * in a worker thread — the API keeps answering while a photo converts — one
 * photo at a time, with a small in-memory cache of recent results.
 */

const heicConvertPath = createRequire(import.meta.url).resolve('heic-convert');

const WORKER_SRC = `
const { parentPort, workerData } = require('node:worker_threads');
const convert = require(workerData.lib);
parentPort.on('message', async ({ id, buf }) => {
  try {
    const out = await convert({ buffer: Buffer.from(buf), format: 'JPEG', quality: 0.8 });
    const jpeg = Buffer.from(out);
    parentPort.postMessage({ id, jpeg }, [jpeg.buffer]);
  } catch (e) {
    parentPort.postMessage({ id, error: String((e && e.message) || e) });
  }
});
`;

type Pending = { resolve: (b: Buffer) => void; reject: (e: Error) => void; timer: NodeJS.Timeout };

let worker: Worker | null = null;
let nextId = 0;
const pending = new Map<number, Pending>();

function getWorker(): Worker {
  if (worker) return worker;
  const w = new Worker(WORKER_SRC, { eval: true, workerData: { lib: heicConvertPath } });
  w.on('message', (m: { id: number; jpeg?: Uint8Array; error?: string }) => {
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    clearTimeout(p.timer);
    if (m.jpeg) p.resolve(Buffer.from(m.jpeg));
    else p.reject(new Error(m.error ?? 'HEIC conversion failed'));
  });
  const fail = (err: Error) => {
    if (worker === w) worker = null;
    for (const [id, p] of pending) {
      clearTimeout(p.timer);
      p.reject(err);
      pending.delete(id);
    }
  };
  w.on('error', (err) => {
    logger.warn({ err }, 'HEIC worker crashed');
    fail(err);
  });
  w.on('exit', () => fail(new Error('HEIC worker stopped')));
  // Don't keep the process alive just for an idle worker.
  w.unref();
  worker = w;
  return w;
}

function convertInWorker(heic: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const id = ++nextId;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error('HEIC conversion timed out'));
      // A stuck decode: drop the worker so the next photo gets a fresh one.
      const w = worker;
      worker = null;
      void w?.terminate();
    }, 60_000);
    pending.set(id, { resolve, reject, timer });
    const copy = Uint8Array.from(heic);
    getWorker().postMessage({ id, buf: copy }, [copy.buffer]);
  });
}

// One at a time: a burst of photos queues instead of piling up in memory.
let chain: Promise<unknown> = Promise.resolve();
const inFlight = new Map<string, Promise<Buffer>>();

// Recent results, capped by total size (oldest dropped first).
const CACHE_LIMIT = 80 * 1024 * 1024;
const cache = new Map<string, Buffer>();
let cacheBytes = 0;

function remember(key: string, jpeg: Buffer) {
  if (jpeg.length > CACHE_LIMIT / 4) return;
  cache.set(key, jpeg);
  cacheBytes += jpeg.length;
  for (const [k, v] of cache) {
    if (cacheBytes <= CACHE_LIMIT) break;
    cache.delete(k);
    cacheBytes -= v.length;
  }
}

/** JPEG for a stored HEIC file. `read` loads the original bytes (null = missing). */
export async function heicToJpeg(key: string, read: () => Promise<Buffer | null>): Promise<Buffer | null> {
  const hit = cache.get(key);
  if (hit) {
    // Refresh its place as most recently used.
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const running = inFlight.get(key);
  if (running) return running;

  const job = chain.then(async () => {
    const original = await read();
    if (!original) return null;
    const jpeg = await convertInWorker(original);
    remember(key, jpeg);
    return jpeg;
  });
  chain = job.catch(() => undefined);
  const p = job as Promise<Buffer>;
  inFlight.set(key, p);
  try {
    return await job;
  } finally {
    inFlight.delete(key);
  }
}
