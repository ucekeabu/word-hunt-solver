/**
 * Pure n x n tile-grid detection on an RGBA buffer, axis-aligned only. The app now uses
 * detectBoard.ts (any position, tilt or perspective); this is kept as the baseline the
 * OCR accuracy test compares against, and for its shared blob helpers.
 *
 * Strategy:
 *  1. For several brightness thresholds (Otsu + fixed fallbacks), build a mask of
 *     "tile-like" pixels: bright and not strongly saturated (cream / beige / white).
 *  2. Label connected components of the mask; keep blobs that are roughly square,
 *     reasonably filled (a dark letter punches a hole, so not 100%) and of a plausible size.
 *  3. For every blob, take its nearest right and lower neighbours of similar size as
 *     lattice pitch candidates and count how many similar blobs fall on an n x n lattice.
 *  4. The best lattice (>= MIN_MATCHES tiles) is refined by least squares and turned
 *     into a bounding square.
 */

export interface RgbaImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface GridSquare {
  x: number;
  y: number;
  size: number;
}

export interface TileBlob {
  cx: number;
  cy: number;
  w: number;
  h: number;
  side: number;
  area: number;
}

interface Lattice {
  score: number;
  residual: number;
  grid: GridSquare;
}

/** Share of the n x n lattice positions that must hold a detected tile (20 of 25). */
const MIN_SHARE = 0.8;

/** Rec. 601 luma, 0-255. */
export function luma(r: number, g: number, b: number): number {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

/** Otsu threshold for a 256-bin histogram. Returns t such that "foreground" is value > t. */
export function otsuFromHistogram(hist: ArrayLike<number>): number {
  let total = 0;
  let sumAll = 0;
  for (let i = 0; i < 256; i++) {
    total += hist[i];
    sumAll += i * hist[i];
  }
  if (total === 0) return 127;
  let sumB = 0;
  let wB = 0;
  let best = -1;
  let bestT = 127;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sumAll - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) {
      best = between;
      bestT = t;
    }
  }
  return bestT;
}

export function findBlobs(mask: Uint8Array, width: number, height: number): TileBlob[] {
  const minDim = Math.min(width, height);
  const minSide = Math.max(6, minDim * 0.025);
  const maxSide = minDim / 3.5;
  const labels = new Int32Array(width * height);
  const stack = new Int32Array(width * height);
  const blobs: TileBlob[] = [];
  let label = 0;

  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || labels[start]) continue;
    label++;
    let sp = 0;
    stack[sp++] = start;
    labels[start] = label;
    let area = 0;
    let minX = width;
    let maxX = -1;
    let minY = height;
    let maxY = -1;
    while (sp > 0) {
      const p = stack[--sp];
      const x = p % width;
      const y = (p - x) / width;
      area++;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (x > 0 && mask[p - 1] && !labels[p - 1]) {
        labels[p - 1] = label;
        stack[sp++] = p - 1;
      }
      if (x < width - 1 && mask[p + 1] && !labels[p + 1]) {
        labels[p + 1] = label;
        stack[sp++] = p + 1;
      }
      if (y > 0 && mask[p - width] && !labels[p - width]) {
        labels[p - width] = label;
        stack[sp++] = p - width;
      }
      if (y < height - 1 && mask[p + width] && !labels[p + width]) {
        labels[p + width] = label;
        stack[sp++] = p + width;
      }
    }
    const w = maxX - minX + 1;
    const h = maxY - minY + 1;
    const side = (w + h) / 2;
    if (side < minSide || side > maxSide) continue;
    const aspect = w / h;
    if (aspect < 0.75 || aspect > 1.33) continue;
    const fill = area / (w * h);
    if (fill < 0.45) continue;
    blobs.push({ cx: minX + w / 2, cy: minY + h / 2, w, h, side, area });
  }
  return blobs;
}

export function buildMask(img: RgbaImage, lumaThreshold: number, maxSat: number): Uint8Array {
  const { width, height, data } = img;
  const mask = new Uint8Array(width * height);
  for (let i = 0, p = 0; p < width * height; p++, i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const l = luma(r, g, b);
    if (l <= lumaThreshold) continue;
    const mx = Math.max(r, g, b);
    const mn = Math.min(r, g, b);
    const sat = mx === 0 ? 0 : (mx - mn) / mx;
    if (sat <= maxSat) mask[p] = 1;
  }
  return mask;
}

/** Least-squares fit of v = v0 + k * pitch over (k, v) pairs. */
function fitLine(ks: number[], vs: number[]): { v0: number; pitch: number } {
  const n = ks.length;
  let sk = 0;
  let sv = 0;
  let skk = 0;
  let skv = 0;
  for (let i = 0; i < n; i++) {
    sk += ks[i];
    sv += vs[i];
    skk += ks[i] * ks[i];
    skv += ks[i] * vs[i];
  }
  const denom = n * skk - sk * sk;
  if (denom === 0) return { v0: sv / n, pitch: 0 };
  const pitch = (n * skv - sk * sv) / denom;
  return { v0: (sv - pitch * sk) / n, pitch };
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function findLattice(blobs: TileBlob[], width: number, height: number, gridN: number): Lattice | null {
  const MIN_MATCHES = Math.ceil(MIN_SHARE * gridN * gridN);
  let best: Lattice | null = null;
  if (blobs.length < MIN_MATCHES) return null;

  for (const a of blobs) {
    const similar = blobs.filter((b) => b.side >= a.side * 0.8 && b.side <= a.side * 1.25);
    if (similar.length < MIN_MATCHES) continue;

    // Nearest right / lower neighbours give the pitch.
    let px = Infinity;
    let py = Infinity;
    for (const b of similar) {
      const dx = b.cx - a.cx;
      const dy = b.cy - a.cy;
      if (Math.abs(dy) < a.side * 0.3 && dx > a.side * 0.9 && dx < a.side * 2.2 && dx < px) px = dx;
      if (Math.abs(dx) < a.side * 0.3 && dy > a.side * 0.9 && dy < a.side * 2.2 && dy < py) py = dy;
    }
    if (!Number.isFinite(px) || !Number.isFinite(py)) continue;
    if (px / py > 1.3 || py / px > 1.3) continue;

    // Map similar blobs to integer lattice coordinates relative to `a`.
    const cells = new Map<string, TileBlob>();
    const tol = 0.22;
    for (const b of similar) {
      const fi = (b.cx - a.cx) / px;
      const fj = (b.cy - a.cy) / py;
      const i = Math.round(fi);
      const j = Math.round(fj);
      if (Math.abs(i) > gridN - 1 || Math.abs(j) > gridN - 1) continue;
      if (Math.abs(fi - i) > tol || Math.abs(fj - j) > tol) continue;
      const key = `${i},${j}`;
      if (!cells.has(key)) cells.set(key, b);
    }
    if (cells.size < MIN_MATCHES) continue;

    // Slide an n x n window over the lattice coordinates and keep the fullest one.
    for (let oi = -(gridN - 1); oi <= 0; oi++) {
      for (let oj = -(gridN - 1); oj <= 0; oj++) {
        const ks: number[] = [];
        const ls: number[] = [];
        const xs: number[] = [];
        const ys: number[] = [];
        const sides: number[] = [];
        for (let i = 0; i < gridN; i++) {
          for (let j = 0; j < gridN; j++) {
            const b = cells.get(`${oi + i},${oj + j}`);
            if (!b) continue;
            ks.push(i);
            ls.push(j);
            xs.push(b.cx);
            ys.push(b.cy);
            sides.push(b.side);
          }
        }
        const score = ks.length;
        if (score < MIN_MATCHES) continue;
        if (best && score < best.score) continue;

        const fx = fitLine(ks, xs);
        const fy = fitLine(ls, ys);
        if (fx.pitch <= 0 || fy.pitch <= 0) continue;
        let residual = 0;
        for (let k = 0; k < score; k++) {
          residual += Math.abs(fx.v0 + ks[k] * fx.pitch - xs[k]);
          residual += Math.abs(fy.v0 + ls[k] * fy.pitch - ys[k]);
        }
        residual /= score;

        const tile = median(sides);
        const pitch = (fx.pitch + fy.pitch) / 2;
        const size = (gridN - 1) * pitch + tile;
        const centerX = fx.v0 + ((gridN - 1) / 2) * fx.pitch;
        const centerY = fy.v0 + ((gridN - 1) / 2) * fy.pitch;
        let x = centerX - size / 2;
        let y = centerY - size / 2;
        // Clamp into the image.
        x = Math.max(0, Math.min(x, width - size));
        y = Math.max(0, Math.min(y, height - size));
        const grid: GridSquare = {
          x: Math.round(x),
          y: Math.round(y),
          size: Math.round(Math.min(size, width, height)),
        };

        if (
          !best ||
          score > best.score ||
          (score === best.score && residual < best.residual)
        ) {
          best = { score, residual, grid };
        }
      }
    }
  }
  return best;
}

/**
 * Detect an n x n tile grid. Returns the bounding square (in the input image's pixel
 * coordinates) spanning the outer edges of the outer tiles, or null if no lattice is found.
 */
export function detectGrid(img: RgbaImage, n: number): GridSquare | null {
  const { width, height, data } = img;
  if (width < 20 || height < 20 || data.length < width * height * 4) return null;

  const hist = new Uint32Array(256);
  for (let i = 0; i < width * height * 4; i += 4) {
    hist[Math.round(luma(data[i], data[i + 1], data[i + 2]))]++;
  }
  const otsu = otsuFromHistogram(hist);

  // Try several thresholds; tiles are bright, so bias towards the upper range.
  const thresholds = Array.from(
    new Set([otsu, 200, 180, 160, 215, 140, 120].map((t) => Math.round(t))),
  );
  const saturations = [0.45, 0.6];

  let best: Lattice | null = null;
  for (const maxSat of saturations) {
    for (const t of thresholds) {
      const mask = buildMask(img, t, maxSat);
      const blobs = findBlobs(mask, width, height);
      const lattice = findLattice(blobs, width, height, n);
      if (!lattice) continue;
      if (
        !best ||
        lattice.score > best.score ||
        (lattice.score === best.score && lattice.residual < best.residual)
      ) {
        best = lattice;
      }
      if (best.score === n * n && best.residual < 1.5) return best.grid;
    }
  }
  return best ? best.grid : null;
}

/** Fallback square: the largest centered square in the lower-middle of the image. */
export function fallbackGrid(width: number, height: number): GridSquare {
  const size = Math.round(Math.min(width * 0.9, height * 0.6));
  const x = Math.round((width - size) / 2);
  // Center vertically at ~58% of the height (phone layouts put the board below the header).
  let y = Math.round(height * 0.58 - size / 2);
  y = Math.max(0, Math.min(y, height - size));
  return { x, y, size };
}
