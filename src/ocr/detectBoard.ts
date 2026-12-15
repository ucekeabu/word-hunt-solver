/**
 * Find an N x N board (each supported size: 4x4, 5x5) anywhere in a photo or
 * screenshot: off-centre, small, rotated or seen at an angle. Returns its size, a
 * homography from lattice coordinates (tile centres at integer (col, row), 0..N-1)
 * to image pixels, and the board's four outer corners.
 *
 *  1. Tile-like blobs come from the same brightness masks as `detectGrid`.
 *  2. Each blob's nearest roughly-horizontal and roughly-vertical neighbours give two
 *     lattice vectors (not assumed to be axis-aligned), which index nearby blobs.
 *  3. The fullest N x N window is fitted with a homography, then every blob is re-indexed
 *     through that fit and the fit repeated, which absorbs perspective.
 *  4. A lattice that continues past the N x N is rejected. This is what tells the sizes
 *     apart: a 5x5 board seen as 4x4 has a whole extra row and column around it, and a
 *     4x4 board can't fill a 5x5 lattice. It also rejects keyboards and calendars.
 */
import { SIZES } from '../boardSize';
import { buildMask, findBlobs, luma, otsuFromHistogram } from './detectGrid';
import type { GridSquare, RgbaImage, TileBlob } from './detectGrid';
import { applyH, fitHomography, invertH } from './homography';
import type { Homography, Point } from './homography';

export interface Board {
  /** Tiles per side. */
  n: number;
  /** Lattice (col, row) -> image pixels. Tile centres are at integer coordinates 0..n-1. */
  H: Homography;
  /** Tile side as a fraction of the lattice pitch (tile + gap). */
  tile: number;
  /** Outer corners of the board: top-left, top-right, bottom-right, bottom-left. */
  corners: [Point, Point, Point, Point];
  /** Tiles found on the lattice (out of n * n). */
  score: number;
  /** Mean fit error, as a fraction of the pitch. */
  residual: number;
}

/** Share of lattice positions that must hold a detected tile (18 of 25, 12 of 16). Allows for glare or a highlighted tile. */
const MIN_SHARE = 0.72;
const minMatches = (n: number) => Math.ceil(MIN_SHARE * n * n);
const TOL = 0.3;

export interface DetectOptions {
  /** Board sizes to look for. Default: every supported size. */
  sizes?: readonly number[];
  /** Accept a lattice that continues past N x N (used when the user insists on a size). */
  allowLarger?: boolean;
}

const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

export function cornersOf(H: Homography, tile: number, n: number): Board['corners'] {
  const e = tile / 2;
  return [
    applyH(H, { x: -e, y: -e }),
    applyH(H, { x: n - 1 + e, y: -e }),
    applyH(H, { x: n - 1 + e, y: n - 1 + e }),
    applyH(H, { x: -e, y: n - 1 + e }),
  ];
}

/** An axis-aligned n x n board filling `square` (e.g. a camera guide or a fallback guess). */
export function boardFromSquare(sq: GridSquare, n: number, tile = 0.84): Board {
  const pitch = sq.size / (n - 1 + tile);
  const x0 = sq.x + (tile * pitch) / 2;
  const y0 = sq.y + (tile * pitch) / 2;
  const H = [pitch, 0, x0, 0, pitch, y0, 0, 0, 1];
  return { n, H, tile, corners: cornersOf(H, tile, n), score: 0, residual: 1 };
}

/** Pick the shortest neighbour vector in a direction class, oriented consistently. */
function basisVector(a: TileBlob, others: TileBlob[], horizontal: boolean): Point | null {
  let best: Point | null = null;
  let bestLen = Infinity;
  for (const b of others) {
    if (b === a) continue;
    let dx = b.cx - a.cx;
    let dy = b.cy - a.cy;
    const len = Math.hypot(dx, dy);
    if (len < a.side * 0.9 || len > a.side * 2.4) continue;
    if (horizontal ? Math.abs(dx) < Math.abs(dy) : Math.abs(dy) <= Math.abs(dx)) continue;
    if (horizontal ? dx < 0 : dy < 0) {
      dx = -dx;
      dy = -dy;
    }
    if (len < bestLen) {
      bestLen = len;
      best = { x: dx, y: dy };
    }
  }
  return best;
}

interface Fit {
  H: Homography;
  cells: Map<string, TileBlob>;
  residual: number;
}

function fitCells(cells: Map<string, TileBlob>, n: number): Fit | null {
  const src: Point[] = [];
  const dst: Point[] = [];
  for (const [key, b] of cells) {
    const [i, j] = key.split(',').map(Number);
    src.push({ x: i, y: j });
    dst.push({ x: b.cx, y: b.cy });
  }
  const H = fitHomography(src, dst);
  if (!H) return null;
  // Residual relative to the pitch, measured across the whole board.
  const far = n - 1;
  const pitch =
    (Math.hypot(...diff(applyH(H, { x: far, y: far / 2 }), applyH(H, { x: 0, y: far / 2 }))) +
      Math.hypot(...diff(applyH(H, { x: far / 2, y: far }), applyH(H, { x: far / 2, y: 0 })))) /
    (2 * far);
  if (!(pitch > 0)) return null;
  let err = 0;
  for (let k = 0; k < src.length; k++) {
    const p = applyH(H, src[k]);
    err += Math.hypot(p.x - dst[k].x, p.y - dst[k].y);
  }
  return { H, cells, residual: err / src.length / pitch };
}

const diff = (a: Point, b: Point): [number, number] => [a.x - b.x, a.y - b.y];

/** Index blobs through the inverse of H. Returns n x n cells and how many fall on the ring around them. */
function reindex(
  H: Homography,
  blobs: TileBlob[],
  n: number,
): { cells: Map<string, TileBlob>; ring: number } | null {
  const Hi = invertH(H);
  if (!Hi) return null;
  const cells = new Map<string, TileBlob>();
  const err = new Map<string, number>();
  let ring = 0;
  for (const b of blobs) {
    const q = applyH(Hi, { x: b.cx, y: b.cy });
    const i = Math.round(q.x);
    const j = Math.round(q.y);
    const e = Math.hypot(q.x - i, q.y - j);
    if (e > TOL) continue;
    if (i < -1 || j < -1 || i > n || j > n) continue;
    if (i === -1 || j === -1 || i === n || j === n) {
      ring++;
      continue;
    }
    const key = `${i},${j}`;
    if (!cells.has(key) || e < err.get(key)!) {
      cells.set(key, b);
      err.set(key, e);
    }
  }
  return { cells, ring };
}

function findLattice(blobs: TileBlob[], n: number, allowLarger: boolean): Board | null {
  const MIN_MATCHES = minMatches(n);
  if (blobs.length < MIN_MATCHES) return null;
  let best: Board | null = null;
  const tried = new Set<TileBlob>();

  for (const a of blobs) {
    if (tried.has(a)) continue;
    const similar = blobs.filter((b) => b.side >= a.side * 0.75 && b.side <= a.side * 1.33);
    if (similar.length < MIN_MATCHES) continue;
    const u = basisVector(a, similar, true);
    const v = basisVector(a, similar, false);
    if (!u || !v) continue;
    const lu = Math.hypot(u.x, u.y);
    const lv = Math.hypot(v.x, v.y);
    if (lu / lv > 1.5 || lv / lu > 1.5) continue;
    const cos = (u.x * v.x + u.y * v.y) / (lu * lv);
    if (Math.abs(cos) > 0.5) continue; // basis must be roughly perpendicular
    const det = u.x * v.y - v.x * u.y;

    // Index similar blobs in the local (affine) lattice around `a`.
    const local = new Map<string, TileBlob>();
    for (const b of similar) {
      const dx = b.cx - a.cx;
      const dy = b.cy - a.cy;
      const fi = (dx * v.y - v.x * dy) / det;
      const fj = (u.x * dy - dx * u.y) / det;
      const i = Math.round(fi);
      const j = Math.round(fj);
      if (Math.abs(i) > n - 1 || Math.abs(j) > n - 1) continue;
      if (Math.abs(fi - i) > TOL || Math.abs(fj - j) > TOL) continue;
      const key = `${i},${j}`;
      if (!local.has(key)) local.set(key, b);
    }
    if (local.size < MIN_MATCHES) continue;

    // Fullest n x n window.
    let window: Map<string, TileBlob> | null = null;
    for (let oi = -(n - 1); oi <= 0; oi++) {
      for (let oj = -(n - 1); oj <= 0; oj++) {
        const cells = new Map<string, TileBlob>();
        for (let i = 0; i < n; i++) {
          for (let j = 0; j < n; j++) {
            const b = local.get(`${oi + i},${oj + j}`);
            if (b) cells.set(`${i},${j}`, b);
          }
        }
        if (!window || cells.size > window.size) window = cells;
      }
    }
    if (!window || window.size < MIN_MATCHES) continue;

    // Fit, re-index everything through the fit, and fit again.
    let fit = fitCells(window, n);
    let ring = 0;
    for (let iter = 0; fit && iter < 2; iter++) {
      const re = reindex(fit.H, similar, n);
      if (!re || re.cells.size < MIN_MATCHES) {
        fit = null;
        break;
      }
      ring = re.ring;
      fit = fitCells(re.cells, n);
    }
    if (!fit || fit.residual > 0.15) continue;
    for (const b of fit.cells.values()) tried.add(b);
    if (ring >= n && !allowLarger) continue; // part of a larger grid

    const score = fit.cells.size;
    if (best && (score < best.score || (score === best.score && fit.residual >= best.residual))) continue;

    // Tile size relative to the pitch. Blob sides are axis-aligned bounding boxes,
    // so undo the growth a rotated square's box gets.
    const ratios: number[] = [];
    for (const [key, b] of fit.cells) {
      const [i, j] = key.split(',').map(Number);
      const c = applyH(fit.H, { x: i, y: j });
      const r = applyH(fit.H, { x: i + 1, y: j });
      const d = applyH(fit.H, { x: i, y: j + 1 });
      const pitch = (Math.hypot(r.x - c.x, r.y - c.y) + Math.hypot(d.x - c.x, d.y - c.y)) / 2;
      const angle = Math.atan2(r.y - c.y, r.x - c.x);
      const grow = Math.abs(Math.cos(angle)) + Math.abs(Math.sin(angle));
      ratios.push(b.side / grow / pitch);
    }
    const tile = Math.min(0.97, Math.max(0.5, median(ratios)));
    best = { n, H: fit.H, tile, corners: cornersOf(fit.H, tile, n), score, residual: fit.residual };
  }
  return best;
}

/** Detect the board and its size. `null` if no N x N lattice of tiles is found. */
export function detectBoard(img: RgbaImage, opts: DetectOptions = {}): Board | null {
  // Largest size first: if two sizes both fit, the larger board is the real one.
  const sizes = [...(opts.sizes ?? SIZES)].sort((a, b) => b - a);
  for (const n of sizes) {
    const board = detectSize(img, n, opts.allowLarger ?? false);
    if (board) return board;
  }
  return null;
}

function detectSize(img: RgbaImage, n: number, allowLarger: boolean): Board | null {
  const { width, height, data } = img;
  if (width < 20 || height < 20 || data.length < width * height * 4) return null;

  const hist = new Uint32Array(256);
  for (let i = 0; i < width * height * 4; i += 4) hist[Math.round(luma(data[i], data[i + 1], data[i + 2]))]++;
  const otsu = otsuFromHistogram(hist);
  const thresholds = Array.from(new Set([otsu, 200, 180, 160, 215, 140, 120, 100].map((t) => Math.round(t))));

  let best: Board | null = null;
  for (const maxSat of [0.45, 0.6]) {
    for (const t of thresholds) {
      const board = findLattice(findBlobs(buildMask(img, t, maxSat), width, height), n, allowLarger);
      if (!board) continue;
      if (!best || board.score > best.score || (board.score === best.score && board.residual < best.residual)) {
        best = board;
      }
      if (best.score === n * n && best.residual < 0.03) return best;
    }
  }
  return best;
}
