import { describe, expect, it } from 'vitest';
import { cameraFrame } from './__fixtures__/synth';
import { boardFromSquare, detectBoard } from './detectBoard';
import type { RgbaImage } from './detectGrid';
import { applyH, fitHomography, invertH } from './homography';
import type { Point } from './homography';

type RGB = [number, number, number];

function canvas(width: number, height: number, bg: RGB): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set([...bg, 255], i * 4);
  return { width, height, data };
}

function rect(img: RgbaImage, x: number, y: number, w: number, h: number, c: RGB) {
  for (let yy = Math.max(0, y); yy < Math.min(img.height, y + h); yy++)
    for (let xx = Math.max(0, x); xx < Math.min(img.width, x + w); xx++) img.data.set(c, (yy * img.width + xx) * 4);
}

/** An n x n lattice of cream tiles with a dark mark each; returns the outer corners. */
function tiles(img: RgbaImage, n: number, x0: number, y0: number, tile: number, gap: number): Point[] {
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const x = x0 + c * (tile + gap);
      const y = y0 + r * (tile + gap);
      rect(img, x, y, tile, tile, [243, 227, 189]);
      rect(img, x + tile * 0.4, y + tile * 0.25, tile * 0.2, tile * 0.5, [30, 30, 30]);
    }
  }
  const s = n * tile + (n - 1) * gap;
  return [
    { x: x0, y: y0 },
    { x: x0 + s, y: y0 },
    { x: x0 + s, y: y0 + s },
    { x: x0, y: y0 + s },
  ];
}

const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

describe('homography', () => {
  it('fits 4 points exactly and inverts', () => {
    const src = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 0, y: 1 },
    ];
    const dst = [
      { x: 10, y: 20 },
      { x: 110, y: 30 },
      { x: 130, y: 140 },
      { x: 5, y: 120 },
    ];
    const H = fitHomography(src, dst)!;
    src.forEach((p, i) => expect(dist(applyH(H, p), dst[i])).toBeLessThan(1e-6));
    const back = invertH(H)!;
    dst.forEach((p, i) => expect(dist(applyH(back, p), src[i])).toBeLessThan(1e-6));
  });
});

describe('detectBoard', () => {
  it('finds a flat board and its corners', () => {
    const img = canvas(400, 800, [74, 140, 62]);
    const corners = tiles(img, 5, 30, 260, 62, 8);
    const b = detectBoard(img)!;
    expect(b.score).toBe(25);
    b.corners.forEach((p, i) => expect(dist(p, corners[i])).toBeLessThan(4));
  });

  it('finds a board that is off-centre, rotated and seen at an angle', () => {
    const screen = canvas(400, 800, [74, 140, 62]);
    const flat = tiles(screen, 5, 30, 260, 62, 8);
    const pose = { width: 1280, height: 720, scale: 0.9, angle: 12, tilt: 0.15, offset: [0.25, 0.04] as [number, number], blur: 1, noise: 4, glare: 0, seed: 3 };
    const { frame, corners: screenCorners } = cameraFrame(screen, pose);
    // Where the board's corners land in the frame.
    const H = fitHomography(
      [
        { x: 0, y: 0 },
        { x: 400, y: 0 },
        { x: 400, y: 800 },
        { x: 0, y: 800 },
      ],
      screenCorners,
    )!;
    const expected = flat.map((p) => applyH(H, p));
    const b = detectBoard(frame)!;
    expect(b).not.toBeNull();
    expect(b.score).toBeGreaterThanOrEqual(24);
    const size = dist(expected[0], expected[1]);
    b.corners.forEach((p, i) => expect(dist(p, expected[i])).toBeLessThan(size * 0.03));
  });

  it('ignores a larger grid (a keyboard or calendar is not a board)', () => {
    const img = canvas(700, 700, [74, 140, 62]);
    tiles(img, 7, 20, 20, 70, 20);
    expect(detectBoard(img)).toBeNull();
  });

  it('returns null without a board', () => {
    expect(detectBoard(canvas(300, 500, [74, 140, 62]))).toBeNull();
  });
});

describe('boardFromSquare', () => {
  it('spans the square edge to edge', () => {
    const b = boardFromSquare({ x: 100, y: 50, size: 500 });
    expect(dist(b.corners[0], { x: 100, y: 50 })).toBeLessThan(1e-6);
    expect(dist(b.corners[2], { x: 600, y: 550 })).toBeLessThan(1e-6);
  });
});
