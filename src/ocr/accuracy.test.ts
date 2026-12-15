/**
 * OCR accuracy on rendered boards (six fonts, heavy on confusable letters, one Qu
 * tile), as flat screenshots and as simulated camera bursts. Compares the original
 * pipeline ("before": axis-aligned grid, fixed inset crop, Tesseract only) with the
 * new one ("after": perspective-corrected cells, cleaned glyphs, shape checks, and a
 * vote over frames). Uses the real Tesseract engine and language data from public/.
 *
 * Regenerate the boards with `node scripts/make-board-fixtures.mjs`.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createWorker, OEM } from 'tesseract.js';
import type { Worker as TesseractWorker } from 'tesseract.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { burst, cameraFrame, encodePng, loadPng } from './__fixtures__/synth';
import type { CameraOptions } from './__fixtures__/synth';
import { detectGrid, fallbackGrid } from './detectGrid';
import type { RgbaImage } from './detectGrid';
import { downscale, pickLetter, recognizeFrames } from './pipeline';
import type { OcrEngine } from './pipeline';
import { preprocessCell } from './preprocess';
import { tesseractEngine } from './tesseractEngine';
import { TemplateStore } from './templates';

const DIR = join(__dirname, '__fixtures__', 'boards');
const ROOT = join(__dirname, '..', '..');
const ALL_BOARDS: { file: string; font: string; size: number; letters: string[] }[] = JSON.parse(
  readFileSync(join(DIR, 'boards.json'), 'utf8'),
);
const BOARDS = ALL_BOARDS.filter((b) => b.size === 5);
const BOARDS_4X4 = ALL_BOARDS.filter((b) => b.size === 4);

const WEBCAM: Omit<CameraOptions, 'seed'> = {
  width: 1280,
  height: 720,
  scale: 0.95,
  angle: 6,
  tilt: 0.08,
  offset: [0.14, -0.02],
  blur: 1,
  noise: 6,
  glare: 0.25,
};
const PHONE: Omit<CameraOptions, 'seed'> = {
  width: 720,
  height: 960,
  scale: 1.3,
  angle: -9,
  tilt: 0.14,
  offset: [-0.04, -0.1],
  blur: 1,
  noise: 8,
  glare: 0.35,
};
/** Not used while tuning: a far-off, steeply angled, blurry, glary shot. */
const HARD: Omit<CameraOptions, 'seed'> = {
  width: 1280,
  height: 720,
  scale: 0.8,
  angle: 14,
  tilt: 0.2,
  offset: [-0.2, 0.05],
  blur: 2,
  noise: 14,
  glare: 0.5,
};
const FRAMES = 6;

let worker: TesseractWorker;
let engine: OcrEngine;

beforeAll(async () => {
  worker = await createWorker('eng', OEM.LSTM_ONLY, {
    langPath: join(ROOT, 'public', 'tesseract', 'lang'),
    gzip: true,
    cacheMethod: 'none',
  });
  engine = tesseractEngine(worker, async (img) => encodePng(img));
}, 60_000);

afterAll(async () => {
  await worker?.terminate();
});

/** The original pipeline, as it was before this change. */
async function readBefore(frame: RgbaImage): Promise<{ letters: string[]; flagged: boolean[] }> {
  const { image: small, scale } = downscale(frame, 1000);
  const found = detectGrid(small, 5);
  const sq = found
    ? { x: Math.round(found.x / scale), y: Math.round(found.y / scale), size: Math.round(found.size / scale) }
    : fallbackGrid(frame.width, frame.height);
  const cell = sq.size / 5;
  const inset = cell * 0.17;
  const letters: string[] = [];
  const flagged: boolean[] = [];
  for (let i = 0; i < 25; i++) {
    const r = Math.floor(i / 5);
    const c = i % 5;
    const x0 = Math.max(0, Math.round(sq.x + c * cell + inset));
    const y0 = Math.max(0, Math.round(sq.y + r * cell + inset));
    const x1 = Math.min(frame.width, Math.round(sq.x + (c + 1) * cell - inset));
    const y1 = Math.min(frame.height, Math.round(sq.y + (r + 1) * cell - inset));
    const w = Math.max(1, x1 - x0);
    const h = Math.max(1, y1 - y0);
    const crop = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      const from = ((y0 + y) * frame.width + x0) * 4;
      crop.set(frame.data.subarray(from, from + w * 4), y * w * 4);
    }
    const prep = preprocessCell({ width: w, height: h, data: crop });
    if (prep.blank) {
      letters.push('');
      flagged.push(true);
      continue;
    }
    let res = await engine.read(prep.image, 'charStrict');
    let letter = pickLetter(res.text);
    if (!letter) {
      res = await engine.read(prep.image, 'word');
      letter = pickLetter(res.text);
    }
    if (!letter && prep.bar) letter = 'I';
    letters.push(letter);
    flagged.push(!letter || res.confidence < 10);
  }
  return { letters, flagged };
}

/**
 * An engine with a systematic mistake (every O comes back as Q), the kind of
 * font-specific error that learning is meant to fix. Used with shape checks off so
 * the mistake reaches the user.
 */
const confusedEngine = (): OcrEngine => ({
  read: async (img, mode) => {
    const r = await engine.read(img, mode);
    return { ...r, text: r.text.replace(/[Oo0]/g, 'Q') };
  },
});

/** localStorage stand-in. */
const memoryStorage = () => {
  const memory = new Map<string, string>();
  return {
    getItem: (k: string) => memory.get(k) ?? null,
    setItem: (k: string, v: string) => void memory.set(k, v),
    removeItem: (k: string) => void memory.delete(k),
  };
};

interface Score {
  correct: number;
  total: number;
  /** Wrong and not flagged for review: the errors a user would miss. */
  silent: number;
}

const tally = (truth: string[], got: string[], flagged: boolean[]): Score => {
  let correct = 0;
  let silent = 0;
  truth.forEach((t, i) => {
    if (got[i] === t) correct++;
    else if (!flagged[i]) silent++;
  });
  return { correct, total: truth.length, silent };
};

const sum = (xs: Score[]): Score =>
  xs.reduce((a, b) => ({ correct: a.correct + b.correct, total: a.total + b.total, silent: a.silent + b.silent }), {
    correct: 0,
    total: 0,
    silent: 0,
  });

const pct = (s: Score) => `${((100 * s.correct) / s.total).toFixed(1)}%`;

describe('OCR accuracy on rendered boards', () => {
  const results: Record<string, { before: Score[]; after1: Score[]; afterN: Score[] }> = {
    screenshot: { before: [], after1: [], afterN: [] },
    webcam: { before: [], after1: [], afterN: [] },
    phone: { before: [], after1: [], afterN: [] },
    hard: { before: [], after1: [], afterN: [] },
  };
  const misses: string[] = [];

  it(
    'reads screenshots and camera bursts more accurately than before',
    async () => {
      for (const [b, board] of BOARDS.entries()) {
        const screen = loadPng(join(DIR, board.file));
        const scenarios: [string, RgbaImage[]][] = [
          ['screenshot', [screen]],
          ['webcam', burst(screen, { ...WEBCAM, seed: 11 + b }, FRAMES)],
          ['phone', burst(screen, { ...PHONE, seed: 101 + b }, FRAMES)],
          ['hard', burst(screen, { ...HARD, seed: 401 + b }, FRAMES)],
        ];
        for (const [name, frames] of scenarios) {
          const old = await readBefore(frames[0]);
          results[name].before.push(tally(board.letters, old.letters, old.flagged));

          const one = await recognizeFrames([frames[0]], { engine, size: 5 });
          results[name].after1.push(tally(board.letters, one.letters, one.cells.map((c) => !!c.flag)));

          if (frames.length > 1) {
            const many = await recognizeFrames(frames, { engine, size: 5 });
            const flags = many.cells.map((c) => !!c.flag);
            results[name].afterN.push(tally(board.letters, many.letters, flags));
            many.letters.forEach((l, i) => {
              if (l !== board.letters[i])
                misses.push(`${board.file} ${name} #${i}: ${board.letters[i]} read as ${l || '·'}${flags[i] ? ' (flagged)' : ''}`);
            });
          } else {
            one.letters.forEach((l, i) => {
              if (l !== board.letters[i])
                misses.push(`${board.file} ${name} #${i}: ${board.letters[i]} read as ${l || '·'}`);
            });
          }
        }
      }

      const rows = Object.entries(results).map(([name, r]) => {
        const b = sum(r.before);
        const a1 = sum(r.after1);
        const aN = r.afterN.length ? sum(r.afterN) : null;
        return `${name.padEnd(11)} before ${pct(b).padStart(6)} (${b.silent} unflagged errors)   after, 1 frame ${pct(a1).padStart(6)} (${a1.silent})${aN ? `   after, ${FRAMES} frames ${pct(aN).padStart(6)} (${aN.silent})` : ''}`;
      });
      console.log(`\nOCR accuracy, ${BOARDS.length} boards x 25 tiles\n${rows.join('\n')}\n\nRemaining misses:\n${misses.join('\n') || '(none)'}\n`);

      const before = sum(Object.values(results).flatMap((r) => r.before));
      const after = sum([
        ...results.screenshot.after1,
        ...results.webcam.afterN,
        ...results.phone.afterN,
        ...results.hard.afterN,
      ]);
      expect(after.correct).toBeGreaterThan(before.correct);
      expect(after.correct / after.total).toBeGreaterThanOrEqual(0.9);
      expect(results.screenshot.after1.every((s) => s.correct >= 24)).toBe(true);
    },
    600_000,
  );

  it(
    'learns from corrections: tiles the user fixed are read correctly next time',
    async () => {
      const board = BOARDS.find((b) => b.file === 'georgia.png')!;
      const screen = loadPng(join(DIR, board.file));
      const confused = confusedEngine();
      const storage = memoryStorage();

      const pose = { ...PHONE, seed: 7 };
      const first = await recognizeFrames([cameraFrame(screen, pose).frame], {
        engine: confused,
        shapeChecks: false,
        size: 5,
      });
      const wrong = first.letters.flatMap((l, i) => (l !== board.letters[i] && first.samples[i] ? [i] : []));
      expect(wrong.length).toBeGreaterThan(0);
      // The user fixes each wrong tile; the app saves its glyph under the right letter.
      const learned = new TemplateStore(storage);
      for (const i of wrong) learned.add(board.letters[i], first.samples[i]!);

      // A new photo of the same board, with the samples reloaded from storage.
      const second = await recognizeFrames(
        [cameraFrame(screen, { ...pose, seed: 8, angle: pose.angle + 2, offset: [-0.02, -0.08] }).frame],
        { engine: confused, shapeChecks: false, size: 5, templates: new TemplateStore(storage) },
      );
      console.log(`Learning: ${wrong.length} tiles corrected (${wrong.map((i) => board.letters[i]).join(', ')}); all read correctly on the next photo`);
      for (const i of wrong) expect(second.letters[i]).toBe(board.letters[i]);
      // Letters that were never corrected are unaffected.
      expect(second.letters.filter((l, i) => l !== board.letters[i])).toEqual([]);
    },
    120_000,
  );
});

describe('4x4 boards', () => {
  const load = (file: string) => {
    const board = BOARDS_4X4.find((b) => b.file === file)!;
    return { board, screen: loadPng(join(DIR, board.file)) };
  };

  it(
    'detects the 4x4 size and reads every tile, from a screenshot and from camera bursts',
    async () => {
      const lines: string[] = [];
      for (const [b, board] of BOARDS_4X4.entries()) {
        const screen = loadPng(join(DIR, board.file));
        const scenarios: [string, RgbaImage[]][] = [
          ['screenshot', [screen]],
          ['webcam', burst(screen, { ...WEBCAM, seed: 21 + b }, FRAMES)],
          ['phone', burst(screen, { ...PHONE, seed: 121 + b }, FRAMES)],
        ];
        for (const [name, frames] of scenarios) {
          // The app is set to 5x5: the tile layout must still win.
          const r = await recognizeFrames(frames, { engine, size: 5 });
          lines.push(`${board.file} ${name}: ${r.size}x${r.size}, ${r.letters.join('')}`);
          expect(r.detected, `${board.file} ${name}`).toBe(true);
          expect(r.size, `${board.file} ${name}`).toBe(4);
          expect(r.letters, `${board.file} ${name}`).toEqual(board.letters);
        }
      }
      console.log(`\n4x4 reads:\n${lines.join('\n')}\n`);
    },
    300_000,
  );

  it(
    'still detects a 5x5 when the app is set to 4x4',
    async () => {
      const board = BOARDS[0];
      const r = await recognizeFrames([loadPng(join(DIR, board.file))], { engine, size: 4 });
      expect(r.size).toBe(5);
      expect(r.letters).toEqual(board.letters);
    },
    120_000,
  );

  it(
    'reads the chosen size when the user overrides detection',
    async () => {
      // Forced to 4x4 on a 5x5 board: 16 tiles from one 4x4 corner of it, not a 5x5.
      const board = BOARDS[1];
      const r = await recognizeFrames([loadPng(join(DIR, board.file))], { engine, size: 4, forceSize: true });
      expect(r.size).toBe(4);
      expect(r.letters).toHaveLength(16);
      const rows = [0, 1, 2, 3, 4].map((y) => board.letters.slice(y * 5, y * 5 + 5));
      const windows = [0, 1].flatMap((oy) =>
        [0, 1].map((ox) => rows.slice(oy, oy + 4).flatMap((row) => row.slice(ox, ox + 4))),
      );
      expect(windows).toContainEqual(r.letters);
    },
    120_000,
  );

  it('falls back to the chosen size when no board is found', async () => {
    const blank: RgbaImage = { width: 400, height: 800, data: new Uint8ClampedArray(400 * 800 * 4).fill(90) };
    const r = await recognizeFrames([blank], { engine, size: 4 });
    expect(r.detected).toBe(false);
    expect(r.size).toBe(4);
    expect(r.letters).toHaveLength(16);
  });

  it(
    'uses letters learned on a 5x5 board when reading a 4x4 board',
    async () => {
      const confused = confusedEngine();
      const storage = memoryStorage();
      // Learn O from the 5x5 Georgia board...
      const five = BOARDS.find((b) => b.file === 'georgia.png')!;
      const first = await recognizeFrames([loadPng(join(DIR, five.file))], {
        engine: confused,
        shapeChecks: false,
        size: 5,
      });
      const fixed = first.letters.flatMap((l, i) => (l !== five.letters[i] && first.samples[i] ? [i] : []));
      expect(fixed.map((i) => five.letters[i])).toContain('O');
      const learned = new TemplateStore(storage);
      for (const i of fixed) learned.add(five.letters[i], first.samples[i]!);

      // ...then read a 4x4 board in the same font, with three O tiles.
      const { board, screen } = load('georgia-4x4.png');
      const without = await recognizeFrames([screen], { engine: confused, shapeChecks: false, size: 4 });
      const withSamples = await recognizeFrames([screen], {
        engine: confused,
        shapeChecks: false,
        size: 4,
        templates: new TemplateStore(storage),
      });
      const os = board.letters.flatMap((l, i) => (l === 'O' ? [i] : []));
      expect(os.length).toBe(3);
      for (const i of os) expect(without.letters[i]).not.toBe('O');
      expect(withSamples.letters).toEqual(board.letters);
    },
    120_000,
  );
});
