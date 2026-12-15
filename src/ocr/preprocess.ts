/**
 * Pure per-cell preprocessing for OCR: grayscale -> upscale -> Otsu threshold ->
 * polarity fix (always dark letter on white) -> remove border-touching specks -> pad.
 * Works on ImageData-like objects so it can be unit-tested without a canvas.
 */
import { otsuFromHistogram } from './detectGrid';
import type { RgbaImage } from './detectGrid';

export interface GrayImage {
  width: number;
  height: number;
  /** One byte per pixel, 0 (black) - 255 (white). */
  data: Uint8ClampedArray;
}

export interface PreprocessOptions {
  /** Height of the letter area after upscaling (before padding). Default 80. */
  targetHeight?: number;
  /** White padding added on every side, in output pixels. Default 24. */
  padding?: number;
}

export interface PreprocessResult {
  /** RGBA image, dark letter on white; can be fed to `new ImageData(...)`. */
  image: RgbaImage;
  /** True when the cell has no meaningful ink (uniform or near-uniform). */
  blank: boolean;
  /** Whether the input was light-on-dark and got inverted. */
  inverted: boolean;
  /** Ink is a single tall, narrow, solid bar: almost certainly an "I". Tesseract's
   *  single-character mode often returns nothing for this shape. */
  bar: boolean;
}

/** Is the ink (0-valued pixels) one tall, narrow, mostly solid block? */
export function isVerticalBar(img: GrayImage): boolean {
  let minX = img.width, minY = img.height, maxX = -1, maxY = -1, ink = 0;
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      if (img.data[y * img.width + x] !== 0) continue;
      ink++;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (!ink) return false;
  const w = maxX - minX + 1;
  const h = maxY - minY + 1;
  return h >= img.height * 0.4 && w / h < 0.35 && ink / (w * h) > 0.75;
}

export function toGrayscale(img: RgbaImage): GrayImage {
  const { width, height, data } = img;
  const out = new Uint8ClampedArray(width * height);
  for (let p = 0, i = 0; p < out.length; p++, i += 4) {
    out[p] = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
  }
  return { width, height, data: out };
}

/** Otsu threshold of a grayscale buffer; pixels > threshold are the "light" class. */
export function otsuThreshold(gray: ArrayLike<number>): number {
  const hist = new Uint32Array(256);
  for (let i = 0; i < gray.length; i++) hist[gray[i] | 0]++;
  return otsuFromHistogram(hist);
}

export function resizeBilinear(src: GrayImage, width: number, height: number): GrayImage {
  const out = new Uint8ClampedArray(width * height);
  const sx = src.width / width;
  const sy = src.height / height;
  for (let y = 0; y < height; y++) {
    const fy = Math.max(0, (y + 0.5) * sy - 0.5);
    const y0 = Math.min(src.height - 1, Math.floor(fy));
    const y1 = Math.min(src.height - 1, y0 + 1);
    const ty = fy - y0;
    for (let x = 0; x < width; x++) {
      const fx = Math.max(0, (x + 0.5) * sx - 0.5);
      const x0 = Math.min(src.width - 1, Math.floor(fx));
      const x1 = Math.min(src.width - 1, x0 + 1);
      const tx = fx - x0;
      const a = src.data[y0 * src.width + x0];
      const b = src.data[y0 * src.width + x1];
      const c = src.data[y1 * src.width + x0];
      const d = src.data[y1 * src.width + x1];
      out[y * width + x] = (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
    }
  }
  return { width, height, data: out };
}

/**
 * Binarize with Otsu and normalise polarity so the result is a DARK glyph (0) on a
 * WHITE background (255). Polarity is decided by comparing the mean of the border
 * pixels with the mean of the central region: the border is background.
 */
export function binarize(
  gray: GrayImage,
  threshold = otsuThreshold(gray.data),
): { image: GrayImage; inverted: boolean } {
  const { width, height, data } = gray;
  let borderSum = 0;
  let borderN = 0;
  let centerSum = 0;
  let centerN = 0;
  const bw = Math.max(1, Math.round(Math.min(width, height) * 0.08));
  const cx0 = Math.floor(width * 0.3);
  const cx1 = Math.ceil(width * 0.7);
  const cy0 = Math.floor(height * 0.3);
  const cy1 = Math.ceil(height * 0.7);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const v = data[y * width + x];
      if (x < bw || y < bw || x >= width - bw || y >= height - bw) {
        borderSum += v;
        borderN++;
      } else if (x >= cx0 && x < cx1 && y >= cy0 && y < cy1) {
        centerSum += v;
        centerN++;
      }
    }
  }
  const borderMean = borderN ? borderSum / borderN : 255;
  const centerMean = centerN ? centerSum / centerN : borderMean;
  // Background lighter than the glyph -> keep; otherwise invert.
  const inverted = borderMean < centerMean;

  const out = new Uint8ClampedArray(width * height);
  for (let i = 0; i < out.length; i++) {
    const light = data[i] > threshold;
    out[i] = light !== inverted ? 255 : 0;
  }
  return { image: { width, height, data: out }, inverted };
}

/**
 * Whiten dark connected components that touch the image border (tile edges, corner
 * badges). Skipped if that would remove most of the ink (glyph touches the crop edge).
 */
export function clearBorderComponents(img: GrayImage): GrayImage {
  const { width, height, data } = img;
  const out = new Uint8ClampedArray(data);
  const seen = new Uint8Array(width * height);
  const stack = new Int32Array(width * height);
  let totalInk = 0;
  for (let i = 0; i < data.length; i++) if (data[i] === 0) totalInk++;
  if (totalInk === 0) return { width, height, data: out };

  let removed = 0;
  const flood = (start: number) => {
    if (data[start] !== 0 || seen[start]) return;
    let sp = 0;
    stack[sp++] = start;
    seen[start] = 1;
    while (sp > 0) {
      const p = stack[--sp];
      out[p] = 255;
      removed++;
      const x = p % width;
      const y = (p - x) / width;
      const nb = [
        x > 0 ? p - 1 : -1,
        x < width - 1 ? p + 1 : -1,
        y > 0 ? p - width : -1,
        y < height - 1 ? p + width : -1,
      ];
      for (const q of nb) {
        if (q >= 0 && !seen[q] && data[q] === 0) {
          seen[q] = 1;
          stack[sp++] = q;
        }
      }
    }
  };
  for (let x = 0; x < width; x++) {
    flood(x);
    flood((height - 1) * width + x);
  }
  for (let y = 0; y < height; y++) {
    flood(y * width);
    flood(y * width + width - 1);
  }
  if (removed > totalInk * 0.6) return { width, height, data: new Uint8ClampedArray(data) };
  return { width, height, data: out };
}

/** Add a uniform white border of `pad` pixels and expand to RGBA. */
export function padToRgba(img: GrayImage, pad: number): RgbaImage {
  const w = img.width + pad * 2;
  const h = img.height + pad * 2;
  const out = new Uint8ClampedArray(w * h * 4).fill(255);
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const v = img.data[y * img.width + x];
      const o = ((y + pad) * w + (x + pad)) * 4;
      out[o] = v;
      out[o + 1] = v;
      out[o + 2] = v;
    }
  }
  return { width: w, height: h, data: out };
}

export function preprocessCell(cell: RgbaImage, opts: PreprocessOptions = {}): PreprocessResult {
  const targetHeight = opts.targetHeight ?? 80;
  const padding = opts.padding ?? 24;

  let gray = toGrayscale(cell);
  let min = 255;
  let max = 0;
  for (let i = 0; i < gray.data.length; i++) {
    const v = gray.data[i];
    if (v < min) min = v;
    if (v > max) max = v;
  }

  if (gray.height !== targetHeight && gray.height > 0) {
    const scale = targetHeight / gray.height;
    gray = resizeBilinear(gray, Math.max(1, Math.round(gray.width * scale)), targetHeight);
  }

  if (max - min < 40) {
    const white: GrayImage = {
      width: gray.width,
      height: gray.height,
      data: new Uint8ClampedArray(gray.data.length).fill(255),
    };
    return { image: padToRgba(white, padding), blank: true, inverted: false, bar: false };
  }

  const { image: bin, inverted } = binarize(gray);
  const cleaned = clearBorderComponents(bin);
  let ink = 0;
  for (let i = 0; i < cleaned.data.length; i++) if (cleaned.data[i] === 0) ink++;
  const inkFraction = ink / cleaned.data.length;
  const blank = inkFraction < 0.01 || inkFraction > 0.85;
  return { image: padToRgba(cleaned, padding), blank, inverted, bar: !blank && isVerticalBar(cleaned) };
}
