/**
 * Browser-only OCR for a 5x5 Word Hunt board screenshot.
 *
 * Tesseract assets are served locally from `public/tesseract/`:
 *   worker.min.js, tesseract-core*.wasm.js, lang/eng.traineddata.gz
 */
import { createWorker, OEM, PSM } from 'tesseract.js';
import type { Worker as TesseractWorker } from 'tesseract.js';
import { detectGrid, fallbackGrid } from './detectGrid';
import type { GridSquare } from './detectGrid';
import { preprocessCell } from './preprocess';

export interface OcrResult {
  letters: string[]; // 25 entries, row-major; uppercase 'A'-'Z', or '' if unreadable
  confidences: number[]; // 25 entries, 0-100
  grid: { x: number; y: number; size: number } | null; // detected grid square in source-image pixels (null if fell back)
}

export interface RecognizeOptions {
  onProgress?: (fraction: number, stage: string) => void;
  signal?: AbortSignal;
  /** Square to read if no grid is detected (e.g. the camera guide). Defaults to a phone-screenshot guess. */
  fallback?: GridSquare;
}

const GRID_N = 5;
/** Fraction of the cell trimmed from each side before OCR (tile border, score badges). */
const CELL_INSET = 0.17;
/** Longest side of the image used for grid detection. */
const DETECT_MAX_DIM = 1000;
const WHITELIST = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

type AnyCanvas = OffscreenCanvas | HTMLCanvasElement;
type AnyContext = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;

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
    workerPromise = (async () => {
      const worker = await createWorker('eng', OEM.LSTM_ONLY, {
        workerPath: `${base}worker.min.js`,
        corePath: base, // directory: tesseract.js picks the (relaxed)SIMD/LSTM build itself
        langPath: `${base}lang`,
        gzip: true,
        logger: (m) => currentLogger?.(m.progress, m.status),
      });
      await worker.setParameters({
        tessedit_pageseg_mode: PSM.SINGLE_CHAR,
        tessedit_char_whitelist: WHITELIST,
      });
      return worker;
    })();
    workerPromise.catch(() => {
      workerPromise = null;
    });
  }
  return workerPromise;
}

/** Run `fn` exclusively (the single worker's parameters are shared state). */
function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => undefined);
  return run;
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
    const worker = await p;
    await worker.terminate();
  } catch {
    // Worker never started or already gone.
  }
}

// ---------------------------------------------------------------------------
// Canvas helpers
// ---------------------------------------------------------------------------

function makeCanvas(width: number, height: number): { canvas: AnyCanvas; ctx: AnyContext } {
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (ctx) return { canvas, ctx };
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D context is not available');
  return { canvas, ctx };
}

function canvasToBlob(canvas: AnyCanvas): Promise<Blob> {
  if (typeof OffscreenCanvas !== 'undefined' && canvas instanceof OffscreenCanvas) {
    return canvas.convertToBlob({ type: 'image/png' });
  }
  return new Promise((resolve, reject) => {
    (canvas as HTMLCanvasElement).toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Canvas toBlob failed'))),
      'image/png',
    );
  });
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw signal.reason ?? new DOMException('OCR aborted', 'AbortError');
  }
}

// ---------------------------------------------------------------------------
// Letter normalisation
// ---------------------------------------------------------------------------

const CONFUSIONS: Record<string, string> = {
  '0': 'O',
  '1': 'I',
  '|': 'I',
  '!': 'I',
  l: 'I',
  '5': 'S',
  $: 'S',
  '8': 'B',
  '2': 'Z',
  '6': 'G',
  '@': 'A',
};

/** First A-Z letter of OCR text (after fixing common confusions), or ''. */
export function pickLetter(text: string): string {
  for (const ch of text.trim()) {
    const mapped = CONFUSIONS[ch] ?? ch.toUpperCase();
    if (mapped >= 'A' && mapped <= 'Z' && mapped.length === 1) return mapped;
  }
  return '';
}

// ---------------------------------------------------------------------------
// Main entry point
// ---------------------------------------------------------------------------

export async function recognizeBoard(image: Blob, opts: RecognizeOptions = {}): Promise<OcrResult> {
  const { onProgress, signal, fallback } = opts;
  const report = (fraction: number, stage: string) => {
    onProgress?.(Math.max(0, Math.min(1, fraction)), stage);
  };

  throwIfAborted(signal);
  report(0, 'Decoding image');
  const bitmap = await createImageBitmap(image);
  const { width, height } = bitmap;
  let full: { canvas: AnyCanvas; ctx: AnyContext };
  let grid: GridSquare | null = null;
  try {
    full = makeCanvas(width, height);
    full.ctx.drawImage(bitmap, 0, 0);

    // --- Grid detection on a downscaled copy ---------------------------------
    throwIfAborted(signal);
    report(0.03, 'Finding grid');
    const scale = Math.min(1, DETECT_MAX_DIM / Math.max(width, height));
    const dw = Math.max(1, Math.round(width * scale));
    const dh = Math.max(1, Math.round(height * scale));
    const small = makeCanvas(dw, dh);
    small.ctx.imageSmoothingQuality = 'high';
    small.ctx.drawImage(bitmap, 0, 0, dw, dh);
    const smallData = small.ctx.getImageData(0, 0, dw, dh);
    const detected = detectGrid({ width: dw, height: dh, data: smallData.data });
    grid = detected
      ? {
          x: Math.round(detected.x / scale),
          y: Math.round(detected.y / scale),
          size: Math.round(detected.size / scale),
        }
      : null;
  } finally {
    bitmap.close();
  }
  const square = grid ?? fallback ?? fallbackGrid(width, height);

  // --- Worker --------------------------------------------------------------
  throwIfAborted(signal);
  report(0.06, 'Loading OCR engine');

  return exclusive(async () => {
    currentLogger = (p, status) => {
      if (status.startsWith('loading') || status.startsWith('initializ')) {
        report(0.06 + 0.09 * (p || 0), 'Loading OCR engine');
      }
    };
    try {
      const worker = await getWorker();
      currentLogger = null;

      const letters: string[] = [];
      const confidences: number[] = [];
      const cell = square.size / GRID_N;
      const inset = cell * CELL_INSET;
      const cellCanvas = makeCanvas(1, 1);

      for (let r = 0; r < GRID_N; r++) {
        for (let c = 0; c < GRID_N; c++) {
          throwIfAborted(signal);
          const idx = r * GRID_N + c;
          report(0.15 + (0.85 * idx) / (GRID_N * GRID_N), `Reading letter ${idx + 1} of 25`);

          const x0 = Math.max(0, Math.round(square.x + c * cell + inset));
          const y0 = Math.max(0, Math.round(square.y + r * cell + inset));
          const x1 = Math.min(width, Math.round(square.x + (c + 1) * cell - inset));
          const y1 = Math.min(height, Math.round(square.y + (r + 1) * cell - inset));
          if (x1 - x0 < 2 || y1 - y0 < 2) {
            letters.push('');
            confidences.push(0);
            continue;
          }
          const crop = full.ctx.getImageData(x0, y0, x1 - x0, y1 - y0);
          const prep = preprocessCell({ width: crop.width, height: crop.height, data: crop.data });
          if (prep.blank) {
            letters.push('');
            confidences.push(0);
            continue;
          }

          const { image: out } = prep;
          cellCanvas.canvas.width = out.width;
          cellCanvas.canvas.height = out.height;
          const imgData = new ImageData(new Uint8ClampedArray(out.data), out.width, out.height);
          cellCanvas.ctx.putImageData(imgData, 0, 0);
          const blob = await canvasToBlob(cellCanvas.canvas);

          const { data } = await worker.recognize(blob);
          let letter = pickLetter(data.text);
          let conf = letter ? data.confidence : 0;

          if (!letter) {
            // Retry once treating the cell as a word (occasionally helps very wide letters).
            await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_WORD });
            try {
              const retry = await worker.recognize(blob);
              letter = pickLetter(retry.data.text);
              conf = letter ? retry.data.confidence : 0;
            } finally {
              await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_CHAR });
            }
          }

          if (!letter && prep.bar) {
            // A lone vertical bar is an I; flag it as low-confidence so the user can double-check.
            letter = 'I';
            conf = 30;
          }

          letters.push(letter);
          confidences.push(Math.max(0, Math.min(100, Math.round(conf))));
        }
      }

      report(1, 'Done');
      return { letters, confidences, grid };
    } finally {
      currentLogger = null;
    }
  });
}
