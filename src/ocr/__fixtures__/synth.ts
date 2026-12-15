/**
 * Test helpers: load/save PNGs in Node, and turn a flat screenshot into realistic
 * camera frames (a phone screen photographed off-centre, rotated, at an angle, with
 * blur, sensor noise, uneven light and glare).
 */
import { readFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import type { RgbaImage } from '../detectGrid';
import { applyH, fitHomography, invertH } from '../homography';
import type { Point } from '../homography';

export function loadPng(path: string): RgbaImage {
  const png = PNG.sync.read(readFileSync(path));
  return { width: png.width, height: png.height, data: new Uint8ClampedArray(png.data) };
}

export function encodePng(img: RgbaImage): Buffer {
  const png = new PNG({ width: img.width, height: img.height });
  png.data = Buffer.from(img.data.buffer, img.data.byteOffset, img.data.byteLength);
  return PNG.sync.write(png);
}

export function rng(seed: number) {
  let s = seed >>> 0 || 1;
  const next = () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 0x100000000;
  };
  return { next, range: (a: number, b: number) => a + (b - a) * next(), gauss: () => next() + next() + next() - 1.5 };
}

export interface CameraOptions {
  width: number;
  height: number;
  /** Screen height as a fraction of the frame height. */
  scale: number;
  /** Rotation in degrees. */
  angle: number;
  /** Perspective: how much narrower the top edge is than the bottom (0..0.3). */
  tilt: number;
  /** Centre offset as a fraction of the frame size. */
  offset: [number, number];
  blur: number;
  noise: number;
  /** 0..1 strength of a soft white glare spot. */
  glare: number;
  seed: number;
}

function boxBlur(img: RgbaImage, r: number): RgbaImage {
  if (r < 1) return img;
  const { width: w, height: h } = img;
  const tmp = new Float32Array(w * h * 4);
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      for (let c = 0; c < 3; c++) {
        let s = 0;
        let n = 0;
        for (let k = -r; k <= r; k++) {
          const xx = Math.min(w - 1, Math.max(0, x + k));
          s += img.data[(y * w + xx) * 4 + c];
          n++;
        }
        tmp[(y * w + x) * 4 + c] = s / n;
      }
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      for (let c = 0; c < 3; c++) {
        let s = 0;
        let n = 0;
        for (let k = -r; k <= r; k++) {
          const yy = Math.min(h - 1, Math.max(0, y + k));
          s += tmp[(yy * w + x) * 4 + c];
          n++;
        }
        out[(y * w + x) * 4 + c] = s / n;
      }
      out[(y * w + x) * 4 + 3] = 255;
    }
  }
  return { width: w, height: h, data: out };
}

/** Photograph `screen` with the given camera pose. Returns the frame and the screen's corners in it. */
export function cameraFrame(screen: RgbaImage, o: CameraOptions): { frame: RgbaImage; corners: Point[] } {
  const r = rng(o.seed);
  const sh = o.height * o.scale;
  const sw = sh * (screen.width / screen.height);
  const cx = o.width / 2 + o.offset[0] * o.width;
  const cy = o.height / 2 + o.offset[1] * o.height;
  const a = (o.angle * Math.PI) / 180;
  const local: Point[] = [
    { x: -sw / 2 * (1 - o.tilt), y: -sh / 2 },
    { x: sw / 2 * (1 - o.tilt), y: -sh / 2 },
    { x: sw / 2, y: sh / 2 },
    { x: -sw / 2, y: sh / 2 },
  ];
  const corners = local.map((p) => ({
    x: cx + p.x * Math.cos(a) - p.y * Math.sin(a),
    y: cy + p.x * Math.sin(a) + p.y * Math.cos(a),
  }));
  const src: Point[] = [
    { x: 0, y: 0 },
    { x: screen.width, y: 0 },
    { x: screen.width, y: screen.height },
    { x: 0, y: screen.height },
  ];
  const H = fitHomography(src, corners)!;
  const Hi = invertH(H)!;

  const data = new Uint8ClampedArray(o.width * o.height * 4);
  const bezel = 0.03 * screen.width;
  const gx = r.range(0.2, 0.8) * o.width;
  const gy = r.range(0.2, 0.8) * o.height;
  const gr = Math.min(o.width, o.height) * 0.35;
  for (let y = 0; y < o.height; y++) {
    for (let x = 0; x < o.width; x++) {
      const p = applyH(Hi, { x: x + 0.5, y: y + 0.5 });
      let rgb: [number, number, number];
      if (p.x >= 0 && p.y >= 0 && p.x < screen.width && p.y < screen.height) {
        const o4 = (Math.floor(p.y) * screen.width + Math.floor(p.x)) * 4;
        rgb = [screen.data[o4], screen.data[o4 + 1], screen.data[o4 + 2]];
      } else if (p.x > -bezel && p.y > -bezel && p.x < screen.width + bezel && p.y < screen.height + bezel) {
        rgb = [18, 18, 20]; // phone bezel
      } else {
        const t = y / o.height;
        rgb = [120 - 40 * t, 100 - 30 * t, 85 - 25 * t]; // desk
      }
      // Uneven light: darker towards one side.
      const light = 0.78 + 0.25 * (x / o.width);
      const g = o.glare * Math.exp(-((x - gx) ** 2 + (y - gy) ** 2) / (gr * gr));
      const i = (y * o.width + x) * 4;
      for (let c = 0; c < 3; c++) data[i + c] = rgb[c] * light * (1 - g) + 255 * g;
      data[i + 3] = 255;
    }
  }
  const blurred = boxBlur({ width: o.width, height: o.height, data }, o.blur);
  if (o.noise > 0) {
    for (let i = 0; i < blurred.data.length; i += 4) {
      const n = r.gauss() * o.noise * 2;
      blurred.data[i] += n;
      blurred.data[i + 1] += n;
      blurred.data[i + 2] += n;
    }
  }
  return { frame: blurred, corners };
}

/** Several frames of a held camera: the same pose with hand shake and fresh noise each time. */
export function burst(screen: RgbaImage, base: CameraOptions, count: number): RgbaImage[] {
  const r = rng(base.seed * 7 + 3);
  return Array.from({ length: count }, (_, k) =>
    cameraFrame(screen, {
      ...base,
      seed: base.seed * 31 + k,
      angle: base.angle + r.range(-0.6, 0.6),
      offset: [base.offset[0] + r.range(-0.006, 0.006), base.offset[1] + r.range(-0.006, 0.006)],
    }).frame,
  );
}
