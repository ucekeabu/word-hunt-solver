import { describe, it, expect } from 'vitest';
import { binarize, isVerticalBar, otsuThreshold, preprocessCell, toGrayscale } from './preprocess';
import type { GrayImage } from './preprocess';
import type { RgbaImage } from './detectGrid';

function grayToRgba(g: GrayImage): RgbaImage {
  const data = new Uint8ClampedArray(g.width * g.height * 4);
  for (let i = 0; i < g.data.length; i++) {
    data[i * 4] = g.data[i];
    data[i * 4 + 1] = g.data[i];
    data[i * 4 + 2] = g.data[i];
    data[i * 4 + 3] = 255;
  }
  return { width: g.width, height: g.height, data };
}

/** 40x40 cell with a 12x24 glyph-ish block in the middle. */
function cell(bg: number, fg: number): GrayImage {
  const w = 40;
  const h = 40;
  const data = new Uint8ClampedArray(w * h).fill(bg);
  for (let y = 8; y < 32; y++) for (let x = 14; x < 26; x++) data[y * w + x] = fg;
  return { width: w, height: h, data };
}

function pixelAt(img: RgbaImage, x: number, y: number): number {
  return img.data[(y * img.width + x) * 4];
}

describe('otsuThreshold', () => {
  it('splits a bimodal histogram between the modes', () => {
    const values = new Uint8ClampedArray(1000);
    for (let i = 0; i < 1000; i++) values[i] = i % 2 ? 50 + (i % 7) : 200 - (i % 5);
    const t = otsuThreshold(values);
    expect(t).toBeGreaterThanOrEqual(56);
    expect(t).toBeLessThan(196);
  });
});

describe('toGrayscale', () => {
  it('uses luma weights', () => {
    const g = toGrayscale({ width: 1, height: 1, data: new Uint8ClampedArray([255, 0, 0, 255]) });
    expect(g.data[0]).toBe(76);
  });
});

describe('binarize', () => {
  it('keeps a dark letter on a light background', () => {
    const { image, inverted } = binarize(cell(230, 40));
    expect(inverted).toBe(false);
    expect(image.data[0]).toBe(255);
    expect(image.data[20 * 40 + 20]).toBe(0);
  });

  it('inverts a light letter on a dark background to dark-on-white', () => {
    const { image, inverted } = binarize(cell(30, 220));
    expect(inverted).toBe(true);
    expect(image.data[0]).toBe(255);
    expect(image.data[20 * 40 + 20]).toBe(0);
  });
});

describe('preprocessCell', () => {
  it('produces an upscaled, padded, dark-on-white image', () => {
    const { image, blank, inverted } = preprocessCell(grayToRgba(cell(25, 240)), {
      targetHeight: 80,
      padding: 10,
    });
    expect(blank).toBe(false);
    expect(inverted).toBe(true);
    expect(image.height).toBe(100);
    expect(image.width).toBe(100);
    expect(image.data.length).toBe(100 * 100 * 4);
    // Padding and background are white, the glyph centre is black.
    expect(pixelAt(image, 0, 0)).toBe(255);
    expect(pixelAt(image, 15, 15)).toBe(255);
    expect(pixelAt(image, 50, 50)).toBe(0);
  });

  it('removes ink touching the border (tile edge remnants)', () => {
    const g = cell(230, 40);
    for (let y = 0; y < 40; y++) for (let x = 0; x < 3; x++) g.data[y * 40 + x] = 40; // left edge bar
    const { image } = preprocessCell(grayToRgba(g), { targetHeight: 40, padding: 0 });
    expect(pixelAt(image, 1, 20)).toBe(255);
    expect(pixelAt(image, 20, 20)).toBe(0);
  });

  it('flags a uniform cell as blank', () => {
    expect(preprocessCell(grayToRgba(cell(200, 205))).blank).toBe(true);
  });
});

describe('isVerticalBar', () => {
  const img = (w: number, h: number, ink: (x: number, y: number) => boolean): GrayImage => {
    const data = new Uint8ClampedArray(w * h).fill(255);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (ink(x, y)) data[y * w + x] = 0;
    return { width: w, height: h, data };
  };

  it('recognises a tall solid bar (an I)', () => {
    expect(isVerticalBar(img(60, 80, (x, y) => x >= 25 && x < 37 && y >= 10 && y < 70))).toBe(true);
  });

  it('rejects wide or hollow shapes', () => {
    // A square block (like an O's bounding box filled) is too wide.
    expect(isVerticalBar(img(60, 80, (x, y) => x >= 10 && x < 50 && y >= 10 && y < 70))).toBe(false);
    // An L: its foot makes the bounding box wide and mostly empty.
    expect(
      isVerticalBar(img(60, 80, (x, y) => (x >= 15 && x < 25 && y >= 10 && y < 70) || (x >= 15 && x < 45 && y >= 60 && y < 70))),
    ).toBe(false);
    expect(isVerticalBar(img(10, 10, () => false))).toBe(false);
  });

  it('is reported by preprocessCell for an I-shaped cell', () => {
    const g = img(60, 60, (x, y) => x >= 25 && x < 35 && y >= 10 && y < 50);
    g.data.forEach((v, i) => (g.data[i] = v === 0 ? 30 : 235));
    expect(preprocessCell(grayToRgba(g)).bar).toBe(true);
  });
});
