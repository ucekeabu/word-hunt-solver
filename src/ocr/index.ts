/**
 * Browser OCR for Word Hunt boards: screenshots, and bursts of camera frames.
 * The pipeline itself (pipeline.ts) is engine-agnostic; this file runs it with a
 * Tesseract.js worker whose assets are served locally from `public/tesseract/`:
 *   worker.min.js, tesseract-core*.wasm.js, lang/eng.traineddata.gz
 */
import { createWorker, OEM } from 'tesseract.js';
import type { Worker as TesseractWorker } from 'tesseract.js';
import type { Board } from './detectBoard';
import type { RgbaImage } from './detectGrid';
import { recognizeFrames } from './pipeline';
import type { BoardReading } from './pipeline';
import { tesseractEngine } from './tesseractEngine';
import type { TemplateStore } from './templates';

export { pickLetter } from './pipeline';
export type { BoardReading } from './pipeline';

export interface OcrOptions {
  onProgress?: (fraction: number, stage: string) => void;
  signal?: AbortSignal;
  /** Board to read if none is detected (e.g. the camera guide). */
  fallback?: Board;
  /** Letters learned from the user's corrections. */
  templates?: TemplateStore | null;
}

// ---------------------------------------------------------------------------
// Tesseract worker (lazy, cached, serialized)
// ---------------------------------------------------------------------------

let workerPromise: Promise<TesseractWorker> | null = null;
let currentLogger: ((progress: number, status: string) => void) | null = null;
let queue: Promise<unknown> = Promise.resolve();

function assetBase(): string {
  const base = import.meta.env.BASE_URL || '/';
  const withSlash = base.endsWith('/') ? base : `${base}/`;
  // Absolute URLs are required: the worker is started from a blob: URL.
  return new URL(`${withSlash}tesseract/`, window.location.href).href;
}

function getWorker(): Promise<TesseractWorker> {
  if (!workerPromise) {
    const base = assetBase();
    workerPromise = createWorker('eng', OEM.LSTM_ONLY, {
      workerPath: `${base}worker.min.js`,
      corePath: base, // directory: tesseract.js picks the (relaxed)SIMD/LSTM build itself
      langPath: `${base}lang`,
      gzip: true,
      logger: (m) => currentLogger?.(m.progress, m.status),
    });
    workerPromise.catch(() => {
      workerPromise = null;
    });
  }
  return workerPromise;
}

/** Start loading the OCR engine early (e.g. while the camera is open) so reading starts sooner. */
export function preloadOcr(): void {
  getWorker().catch(() => undefined);
}

export async function disposeOcr(): Promise<void> {
  const p = workerPromise;
  workerPromise = null;
  if (!p) return;
  try {
    await (await p).terminate();
  } catch {
    // Worker never started or already gone.
  }
}

/** Run `fn` exclusively (the single worker's parameters are shared state). */
function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => undefined);
  return run;
}

// ---------------------------------------------------------------------------
// Canvas helpers
// ---------------------------------------------------------------------------

function context(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D context is not available');
  return { canvas, ctx };
}

function toPng(img: RgbaImage): Promise<Blob> {
  const { canvas, ctx } = context(img.width, img.height);
  ctx.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Canvas toBlob failed'))), 'image/png'),
  );
}

/** Decode an image file to pixels. */
export async function decodeImage(image: Blob): Promise<RgbaImage> {
  const bitmap = await createImageBitmap(image);
  try {
    const { ctx } = context(bitmap.width, bitmap.height);
    ctx.drawImage(bitmap, 0, 0);
    return ctx.getImageData(0, 0, bitmap.width, bitmap.height);
  } finally {
    bitmap.close();
  }
}

// ---------------------------------------------------------------------------
// Entry points
// ---------------------------------------------------------------------------

/** Read a board from several frames of the same board (camera burst). */
export function recognizeImages(frames: RgbaImage[], opts: OcrOptions = {}): Promise<BoardReading> {
  const report = (f: number, stage: string) => opts.onProgress?.(Math.max(0, Math.min(1, f)), stage);
  return exclusive(async () => {
    report(0.02, 'Loading OCR engine');
    currentLogger = (p, status) => {
      if (status.startsWith('loading') || status.startsWith('initializ')) report(0.02 + 0.1 * (p || 0), 'Loading OCR engine');
    };
    try {
      const worker = await getWorker();
      currentLogger = null;
      return await recognizeFrames(frames, {
        engine: tesseractEngine(worker, toPng),
        templates: opts.templates,
        fallback: opts.fallback,
        signal: opts.signal,
        onProgress: (f, stage) => report(0.12 + 0.88 * f, stage),
      });
    } finally {
      currentLogger = null;
    }
  });
}

/** Read a board from a screenshot. */
export async function recognizeBoard(image: Blob, opts: OcrOptions = {}): Promise<BoardReading> {
  opts.onProgress?.(0, 'Decoding image');
  return recognizeImages([await decodeImage(image)], opts);
}
