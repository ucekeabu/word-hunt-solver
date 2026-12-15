import { describe, it, expect } from 'vitest';
import { detectGrid, fallbackGrid } from './detectGrid';
import type { RgbaImage } from './detectGrid';

type RGB = [number, number, number];

function makeImage(width: number, height: number, bg: RGB): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = bg[0];
    data[i * 4 + 1] = bg[1];
    data[i * 4 + 2] = bg[2];
    data[i * 4 + 3] = 255;
  }
  return { width, height, data };
}

function fillRect(img: RgbaImage, x: number, y: number, w: number, h: number, c: RGB, radius = 0) {
  for (let yy = Math.max(0, y); yy < Math.min(img.height, y + h); yy++) {
    for (let xx = Math.max(0, x); xx < Math.min(img.width, x + w); xx++) {
      if (radius > 0) {
        // Rounded corners.
        const dx = Math.max(x + radius - xx, xx - (x + w - 1 - radius), 0);
        const dy = Math.max(y + radius - yy, yy - (y + h - 1 - radius), 0);
        if (dx * dx + dy * dy > radius * radius) continue;
      }
      const o = (yy * img.width + xx) * 4;
      img.data[o] = c[0];
      img.data[o + 1] = c[1];
      img.data[o + 2] = c[2];
    }
  }
}

const GREEN: RGB = [74, 140, 62];
const CREAM: RGB = [243, 227, 189];
const DARK: RGB = [30, 30, 30];

/** Draws a Word-Hunt-like board; returns the expected outer square. */
function drawBoard(img: RgbaImage, x0: number, y0: number, tile: number, gap: number) {
  const pitch = tile + gap;
  for (let r = 0; r < 5; r++) {
    for (let c = 0; c < 5; c++) {
      const x = x0 + c * pitch;
      const y = y0 + r * pitch;
      fillRect(img, x, y, tile, tile, CREAM, Math.round(tile * 0.12));
      // A dark "letter": a vertical stroke plus a crossbar (like an H/T mix).
      const s = Math.round(tile * 0.12);
      fillRect(img, x + Math.round(tile * 0.3), y + Math.round(tile * 0.25), s, Math.round(tile * 0.5), DARK);
      fillRect(img, x + Math.round(tile * 0.3), y + Math.round(tile * 0.45), Math.round(tile * 0.4), s, DARK);
    }
  }
  return { x: x0, y: y0, size: 4 * pitch + tile };
}

function addUiNoise(img: RgbaImage) {
  // Header bar (white) with dark text blocks.
  fillRect(img, 0, 0, img.width, Math.round(img.height * 0.08), [250, 250, 250]);
  fillRect(img, 20, 10, 80, 20, DARK);
  // Score pill and timer (light, rounded) - isolated light blobs.
  fillRect(img, Math.round(img.width * 0.1), Math.round(img.height * 0.12), 90, 40, [235, 235, 220], 10);
  fillRect(img, Math.round(img.width * 0.65), Math.round(img.height * 0.12), 50, 50, [240, 240, 240], 8);
  // A row of light word chips near the bottom.
  for (let i = 0; i < 4; i++) {
    fillRect(img, 20 + i * 90, img.height - 60, 70, 30, [230, 230, 230], 6);
  }
}

describe('detectGrid', () => {
  it('finds a 5x5 cream lattice on a green background with UI noise', () => {
    const img = makeImage(400, 800, GREEN);
    addUiNoise(img);
    const expected = drawBoard(img, 30, 260, 62, 8);
    const got = detectGrid(img, 5);
    expect(got).not.toBeNull();
    expect(Math.abs(got!.x - expected.x)).toBeLessThanOrEqual(3);
    expect(Math.abs(got!.y - expected.y)).toBeLessThanOrEqual(3);
    expect(Math.abs(got!.size - expected.size)).toBeLessThanOrEqual(4);
  });

  it('handles a shifted and smaller board in a larger image', () => {
    const img = makeImage(600, 1100, [40, 110, 70]);
    addUiNoise(img);
    const expected = drawBoard(img, 157, 480, 44, 9);
    const got = detectGrid(img, 5);
    expect(got).not.toBeNull();
    expect(Math.abs(got!.x - expected.x)).toBeLessThanOrEqual(3);
    expect(Math.abs(got!.y - expected.y)).toBeLessThanOrEqual(3);
    expect(Math.abs(got!.size - expected.size)).toBeLessThanOrEqual(4);
  });

  it('still finds the grid when one tile is highlighted (missing from the mask)', () => {
    const img = makeImage(400, 800, GREEN);
    const expected = drawBoard(img, 25, 300, 60, 10);
    // Paint tile (2,2) saturated yellow, as when a tile is selected.
    fillRect(img, 25 + 2 * 70, 300 + 2 * 70, 60, 60, [250, 200, 0]);
    const got = detectGrid(img, 5);
    expect(got).not.toBeNull();
    expect(Math.abs(got!.x - expected.x)).toBeLessThanOrEqual(3);
    expect(Math.abs(got!.y - expected.y)).toBeLessThanOrEqual(3);
    expect(Math.abs(got!.size - expected.size)).toBeLessThanOrEqual(4);
  });

  it('returns null for random noise', () => {
    const w = 300;
    const h = 500;
    const data = new Uint8ClampedArray(w * h * 4);
    let seed = 12345;
    const rand = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    for (let i = 0; i < data.length; i += 4) {
      data[i] = rand() * 255;
      data[i + 1] = rand() * 255;
      data[i + 2] = rand() * 255;
      data[i + 3] = 255;
    }
    expect(detectGrid({ width: w, height: h, data }, 5)).toBeNull();
  });

  it('returns null for a plain background with only UI noise', () => {
    const img = makeImage(400, 800, GREEN);
    addUiNoise(img);
    expect(detectGrid(img, 5)).toBeNull();
  });
});

describe('fallbackGrid', () => {
  it('returns a centered square inside the image', () => {
    const g = fallbackGrid(400, 800);
    expect(g.x).toBeGreaterThanOrEqual(0);
    expect(g.y).toBeGreaterThanOrEqual(0);
    expect(g.x + g.size).toBeLessThanOrEqual(400);
    expect(g.y + g.size).toBeLessThanOrEqual(800);
    expect(Math.abs(g.x + g.size / 2 - 200)).toBeLessThanOrEqual(1);
  });
});
