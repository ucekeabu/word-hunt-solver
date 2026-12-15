/**
 * Turn a rectified cell into a clean glyph: stretch contrast, pick a threshold for
 * this cell (Otsu), make it dark-on-white, drop tile edges, shadows and specks, and
 * produce two normalised views: one for Tesseract and a small one for template matching.
 */
import { otsuFromHistogram } from './detectGrid';
import type { RgbaImage } from './detectGrid';
import { binarize, clearBorderComponents, padToRgba, resizeBilinear } from './preprocess';
import type { GrayImage } from './preprocess';

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Glyph {
  blank: boolean;
  /** Cleaned binary cell: 0 = ink, 255 = paper. */
  bin: GrayImage;
  /** Bounding box of the kept ink. */
  box: Box;
  /** Kept ink components, left to right. */
  parts: Box[];
  /** Glyph cropped and scaled to a fixed height, padded: what Tesseract reads. */
  ocr: RgbaImage;
  /** TEMPLATE_SIZE^2 grayscale glyph, fitted into the square keeping its aspect ratio. */
  template: Uint8Array;
}

export const TEMPLATE_SIZE = 32;
const OCR_HEIGHT = 64;
const OCR_PAD = 26;

/** Stretch so the 2nd..98th percentiles span 0..255. Returns null for a flat cell. */
export function stretchContrast(img: GrayImage): GrayImage | null {
  const hist = new Uint32Array(256);
  for (let i = 0; i < img.data.length; i++) hist[img.data[i]]++;
  const n = img.data.length;
  let lo = 0;
  let hi = 255;
  let below = hist[0];
  while (lo < 255 && below < n * 0.02) below += hist[++lo];
  let above = hist[255];
  while (hi > 0 && above < n * 0.02) above += hist[--hi];
  if (hi - lo < 35) return null;
  const out = new Uint8ClampedArray(n);
  const k = 255 / (hi - lo);
  for (let i = 0; i < n; i++) out[i] = (img.data[i] - lo) * k;
  return { width: img.width, height: img.height, data: out };
}

/** 4-connected ink components (value 0). */
export function inkComponents(img: GrayImage): { box: Box; area: number; label: number }[] & { labels?: Int32Array } {
  const { width, height, data } = img;
  const labels = new Int32Array(width * height);
  const stack = new Int32Array(width * height);
  const out: { box: Box; area: number; label: number }[] & { labels?: Int32Array } = [];
  let label = 0;
  for (let start = 0; start < data.length; start++) {
    if (data[start] !== 0 || labels[start]) continue;
    label++;
    let sp = 0;
    stack[sp++] = start;
    labels[start] = label;
    let area = 0;
    let x0 = width;
    let y0 = height;
    let x1 = -1;
    let y1 = -1;
    while (sp) {
      const p = stack[--sp];
      const x = p % width;
      const y = (p - x) / width;
      area++;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      const visit = (q: number) => {
        if (data[q] === 0 && !labels[q]) {
          labels[q] = label;
          stack[sp++] = q;
        }
      };
      if (x > 0) visit(p - 1);
      if (x < width - 1) visit(p + 1);
      if (y > 0) visit(p - width);
      if (y < height - 1) visit(p + width);
    }
    out.push({ box: { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 }, area, label });
  }
  out.labels = labels;
  return out;
}

function crop(img: GrayImage, b: Box): GrayImage {
  const out = new Uint8ClampedArray(b.w * b.h);
  for (let y = 0; y < b.h; y++) {
    for (let x = 0; x < b.w; x++) out[y * b.w + x] = img.data[(b.y + y) * img.width + b.x + x];
  }
  return { width: b.w, height: b.h, data: out };
}

/** Fit `img` into a `size` square keeping its aspect ratio, centred on white. */
export function fitSquare(img: GrayImage, size: number, margin: number): Uint8Array {
  const inner = size - margin * 2;
  const scale = inner / Math.max(img.width, img.height);
  const w = Math.max(1, Math.round(img.width * scale));
  const h = Math.max(1, Math.round(img.height * scale));
  const small = resizeBilinear(img, w, h);
  const out = new Uint8Array(size * size).fill(255);
  const ox = Math.floor((size - w) / 2);
  const oy = Math.floor((size - h) / 2);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[(oy + y) * size + ox + x] = small.data[y * w + x];
  return out;
}

const BLANK_BOX: Box = { x: 0, y: 0, w: 0, h: 0 };

function blankGlyph(size: number): Glyph {
  const white: GrayImage = { width: size, height: size, data: new Uint8ClampedArray(size * size).fill(255) };
  return {
    blank: true,
    bin: white,
    box: BLANK_BOX,
    parts: [],
    ocr: padToRgba({ width: 8, height: 8, data: new Uint8ClampedArray(64).fill(255) }, OCR_PAD),
    template: new Uint8Array(TEMPLATE_SIZE * TEMPLATE_SIZE).fill(255),
  };
}

export function prepareGlyph(cell: GrayImage): Glyph {
  const stretched = stretchContrast(cell);
  if (!stretched) return blankGlyph(cell.width);

  const hist = new Uint32Array(256);
  for (let i = 0; i < stretched.data.length; i++) hist[stretched.data[i]]++;
  const { image: bin0 } = binarize(stretched, otsuFromHistogram(hist));
  const bin = clearBorderComponents(bin0);

  // Keep the main stroke(s); drop specks and fragments far smaller than the biggest part.
  const comps = inkComponents(bin);
  const total = cell.width * cell.height;
  const biggest = comps.reduce((m, c) => Math.max(m, c.area), 0);
  const keep = comps.filter((c) => c.area >= Math.max(total * 0.004, biggest * 0.06));
  const keepLabels = new Set(keep.map((c) => c.label));
  const labels = comps.labels!;
  const clean = new Uint8ClampedArray(bin.data.length).fill(255);
  let ink = 0;
  for (let p = 0; p < clean.length; p++) {
    if (labels[p] && keepLabels.has(labels[p])) {
      clean[p] = 0;
      ink++;
    }
  }
  const cleaned: GrayImage = { width: bin.width, height: bin.height, data: clean };
  if (ink < total * 0.015 || ink > total * 0.75 || !keep.length) return blankGlyph(cell.width);

  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const c of keep) {
    x0 = Math.min(x0, c.box.x);
    y0 = Math.min(y0, c.box.y);
    x1 = Math.max(x1, c.box.x + c.box.w);
    y1 = Math.max(y1, c.box.y + c.box.h);
  }
  const box: Box = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  // Tiny ink box: a smudge, not a letter.
  if (box.h < cell.height * 0.18 && box.w < cell.width * 0.18) return blankGlyph(cell.width);

  const glyph = crop(cleaned, box);
  const scale = OCR_HEIGHT / glyph.height;
  const ocrW = Math.max(4, Math.min(OCR_HEIGHT * 3, Math.round(glyph.width * scale)));
  const ocr = padToRgba(resizeBilinear(glyph, ocrW, OCR_HEIGHT), OCR_PAD);

  return {
    blank: false,
    bin: cleaned,
    box,
    parts: keep.map((c) => c.box).sort((a, b) => a.x - b.x),
    ocr,
    template: fitSquare(glyph, TEMPLATE_SIZE, 2),
  };
}
