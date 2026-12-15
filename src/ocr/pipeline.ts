/**
 * Board OCR from one or more frames, independent of the OCR engine (Tesseract in a
 * browser worker in the app, Tesseract in Node in the accuracy tests).
 *
 * Per frame: find the board (any position, tilt or perspective), sample each cell's
 * inner area through the board's homography, clean it into a glyph, then read it:
 * learned templates first, then Tesseract, then shape checks for confusable letters.
 * Readings from all frames are combined by a confidence-weighted vote per cell.
 */
import { boardFromSquare, cornersOf, detectBoard } from './detectBoard';
import type { Board } from './detectBoard';
import { fallbackGrid } from './detectGrid';
import type { RgbaImage } from './detectGrid';
import { prepareGlyph } from './glyph';
import type { Glyph } from './glyph';
import { scaleH } from './homography';
import { sampleCell } from './rectify';
import { looksLikeQu, resolveConfusion } from './shapes';
import type { TemplateStore } from './templates';
import { settled, vote } from './vote';
import type { CellResult, Reading } from './vote';

export interface EngineResult {
  text: string;
  /** 0..100 */
  confidence: number;
}

/**
 * How to read: a single character or a word, unrestricted (best for most letters), or a
 * character / raw line restricted to A-Z (fallbacks when the unrestricted reads find nothing).
 */
export type ReadMode = 'char' | 'word' | 'charStrict' | 'raw';

export interface OcrEngine {
  /** Read a dark-on-white glyph image. */
  read(img: RgbaImage, mode: ReadMode): Promise<EngineResult>;
}

/** Tried in order until one yields a letter; later ones count for a little less. */
const CASCADE: [ReadMode, number][] = [
  ['char', 1],
  ['word', 0.9],
  ['charStrict', 0.85],
  ['raw', 0.8],
];

export interface RecognizeOptions {
  engine: OcrEngine;
  templates?: TemplateStore | null;
  /** Board to read when none is found in any frame. Default: a guess for a phone screenshot. */
  fallback?: Board;
  /** Use the shape checks for confusable letters (default true). */
  shapeChecks?: boolean;
  onProgress?: (fraction: number, stage: string) => void;
  signal?: AbortSignal;
}

export interface BoardReading {
  /** 25 entries, row-major: 'A'..'Z', 'QU', or '' if unreadable. */
  letters: string[];
  cells: CellResult[];
  /** Normalised glyph per cell, to learn from if the user corrects it (null when blank). */
  samples: (Uint8Array | null)[];
  /** The board was found in at least one frame (otherwise the fallback was read). */
  detected: boolean;
  /** Frames that contributed readings. */
  frames: number;
}

const CELLS = 25;
const DETECT_MAX_DIM = 1000;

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

/** Box-filter downscale so the longest side is at most `maxDim`. */
export function downscale(img: RgbaImage, maxDim: number): { image: RgbaImage; scale: number } {
  const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
  if (scale === 1) return { image: img, scale };
  const w = Math.max(1, Math.round(img.width * scale));
  const h = Math.max(1, Math.round(img.height * scale));
  const out = new Uint8ClampedArray(w * h * 4);
  const fx = img.width / w;
  const fy = img.height / h;
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor(y * fy);
    const y1 = Math.max(y0 + 1, Math.floor((y + 1) * fy));
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor(x * fx);
      const x1 = Math.max(x0 + 1, Math.floor((x + 1) * fx));
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let yy = y0; yy < y1; yy++) {
        for (let xx = x0; xx < x1; xx++) {
          const o = (yy * img.width + xx) * 4;
          r += img.data[o];
          g += img.data[o + 1];
          b += img.data[o + 2];
          n++;
        }
      }
      const o = (y * w + x) * 4;
      out[o] = r / n;
      out[o + 1] = g / n;
      out[o + 2] = b / n;
      out[o + 3] = 255;
    }
  }
  return { image: { width: w, height: h, data: out }, scale };
}

/** Detect the board on a downscaled copy and map it back to full resolution. */
export function locateBoard(frame: RgbaImage): Board | null {
  const { image, scale } = downscale(frame, DETECT_MAX_DIM);
  const found = detectBoard(image);
  if (!found) return null;
  if (scale === 1) return found;
  const H = scaleH(found.H, 1 / scale);
  return { ...found, H, corners: cornersOf(H, found.tile) };
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw signal.reason ?? new DOMException('OCR aborted', 'AbortError');
}

interface CellReading extends Reading {
  sample: Uint8Array | null;
}

/** Read one glyph: templates, then Tesseract, then shape checks. */
export async function readGlyph(
  glyph: Glyph,
  engine: OcrEngine,
  templates: TemplateStore | null | undefined,
  shapeChecks = true,
): Promise<Reading> {
  if (glyph.blank) return { letter: '', confidence: 0.5 };

  const tm = templates?.match(glyph.template) ?? null;
  // A close match to something the user taught us wins outright.
  if (tm && tm.score >= 0.9 && tm.score - tm.runnerUp >= 0.05) return { letter: tm.letter, confidence: tm.score };

  if (looksLikeQu(glyph)) {
    const r = await engine.read(glyph.ocr, 'word');
    if (/^[QO0][UV]$/i.test(r.text.replace(/\s/g, ''))) return { letter: 'QU', confidence: r.confidence / 100 };
  }

  let letter = '';
  let confidence = 0;
  let alt: string | undefined;
  for (const [mode, weight] of CASCADE) {
    const r = await engine.read(glyph.ocr, mode);
    letter = pickLetter(r.text);
    if (letter) {
      confidence = (r.confidence / 100) * weight;
      break;
    }
  }
  if (!letter && glyph.box.w / glyph.box.h < 0.3) {
    letter = 'I'; // a lone bar
    confidence = 0.5;
  }

  if (letter && shapeChecks) {
    const shaped = resolveConfusion(letter, glyph);
    if (shaped === letter) confidence = Math.max(confidence, 0.8);
    else if (shaped) {
      alt = letter;
      letter = shaped;
      confidence = 0.65;
    }
  }

  if (tm && tm.score >= 0.8) {
    if (tm.letter === letter) confidence = Math.max(confidence, tm.score);
    else if (tm.score * 0.85 > confidence) {
      alt = letter;
      letter = tm.letter;
      confidence = tm.score * 0.85;
    } else alt ??= tm.letter;
  }
  return { letter, confidence: Math.min(1, confidence), alt };
}

/**
 * Read a board from one image (a screenshot) or several frames of the same board
 * (camera). Cells that agree across the first three frames are not read again.
 */
export async function recognizeFrames(frames: RgbaImage[], opts: RecognizeOptions): Promise<BoardReading> {
  const { engine, templates, signal, shapeChecks = true } = opts;
  const report = (f: number, stage: string) => opts.onProgress?.(Math.max(0, Math.min(1, f)), stage);
  if (!frames.length) throw new Error('No frames to read');

  report(0, 'Finding the board');
  const located: { frame: RgbaImage; board: Board }[] = [];
  for (const frame of frames) {
    throwIfAborted(signal);
    const board = locateBoard(frame);
    if (board) located.push({ frame, board });
  }
  const detected = located.length > 0;
  if (!detected) {
    const frame = frames[frames.length - 1];
    located.push({ frame, board: opts.fallback ?? boardFromSquare(fallbackGrid(frame.width, frame.height)) });
  }

  const readings: CellReading[][] = Array.from({ length: CELLS }, () => []);
  for (let f = 0; f < located.length; f++) {
    const { frame, board } = located[f];
    for (let i = 0; i < CELLS; i++) {
      throwIfAborted(signal);
      if (settled(readings[i])) continue;
      report(
        0.05 + 0.95 * ((f + i / CELLS) / located.length),
        located.length > 1 ? `Reading frame ${f + 1} of ${located.length}` : `Reading letter ${i + 1} of 25`,
      );
      const glyph = prepareGlyph(sampleCell(frame, board, i));
      const reading = await readGlyph(glyph, engine, templates, shapeChecks);
      readings[i].push({ ...reading, sample: glyph.blank ? null : glyph.template });
    }
  }

  const cells = readings.map((r) => vote(r));
  const samples = readings.map((r, i) => {
    const best = r
      .filter((x) => x.letter === cells[i].letter && x.sample)
      .sort((a, b) => b.confidence - a.confidence)[0];
    return best?.sample ?? r.find((x) => x.sample)?.sample ?? null;
  });
  report(1, 'Done');
  return { letters: cells.map((c) => c.letter), cells, samples, detected, frames: located.length };
}
