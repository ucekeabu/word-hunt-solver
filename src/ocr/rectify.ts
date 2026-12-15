/**
 * Perspective-correct sampling of one cell's inner area, straight from the source
 * image through the board's homography. Sampling at a fixed output size also
 * upscales small or distant tiles.
 */
import type { Board } from './detectBoard';
import type { RgbaImage } from './detectGrid';
import { applyH } from './homography';
import type { GrayImage } from './preprocess';

/** Fraction of the tile kept, centred: trims the tile's edge, rounded corners and shadow. */
export const INNER = 0.76;

function lumaAt(img: RgbaImage, x: number, y: number): number {
  const xi = Math.min(img.width - 1, Math.max(0, x));
  const yi = Math.min(img.height - 1, Math.max(0, y));
  const o = (yi * img.width + xi) * 4;
  return 0.299 * img.data[o] + 0.587 * img.data[o + 1] + 0.114 * img.data[o + 2];
}

/** Bilinear grayscale sample at a sub-pixel position (edges clamped). */
function sample(img: RgbaImage, fx: number, fy: number): number {
  const x = fx - 0.5;
  const y = fy - 0.5;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const tx = x - x0;
  const ty = y - y0;
  const a = lumaAt(img, x0, y0);
  const b = lumaAt(img, x0 + 1, y0);
  const c = lumaAt(img, x0, y0 + 1);
  const d = lumaAt(img, x0 + 1, y0 + 1);
  return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
}

/** The inner part of tile `index` (row-major), as a `size` x `size` grayscale image. */
export function sampleCell(img: RgbaImage, board: Board, index: number, size = 96, inner = INNER): GrayImage {
  const col = index % board.n;
  const row = Math.floor(index / board.n);
  const half = (board.tile * inner) / 2;
  const out = new Uint8ClampedArray(size * size);
  // Supersample 2x2 when the source is much larger than the output (avoids aliasing).
  const topLeft = applyH(board.H, { x: col - half, y: row - half });
  const topRight = applyH(board.H, { x: col + half, y: row - half });
  const srcPx = Math.hypot(topRight.x - topLeft.x, topRight.y - topLeft.y);
  const ss = srcPx > size * 1.5 ? 2 : 1;
  for (let v = 0; v < size; v++) {
    for (let u = 0; u < size; u++) {
      let acc = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const lx = col - half + ((u + (sx + 0.5) / ss) / size) * 2 * half;
          const ly = row - half + ((v + (sy + 0.5) / ss) / size) * 2 * half;
          const p = applyH(board.H, { x: lx, y: ly });
          acc += sample(img, p.x, p.y);
        }
      }
      out[v * size + u] = acc / (ss * ss);
    }
  }
  return { width: size, height: size, data: out };
}
