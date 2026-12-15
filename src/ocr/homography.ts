/**
 * Planar homographies (3x3, row-major, H[8] normalised to 1): the perspective
 * mapping between the board's own lattice coordinates and image pixels.
 */

export interface Point {
  x: number;
  y: number;
}

export type Homography = number[];

export function applyH(H: Homography, p: Point): Point {
  const w = H[6] * p.x + H[7] * p.y + H[8];
  return {
    x: (H[0] * p.x + H[1] * p.y + H[2]) / w,
    y: (H[3] * p.x + H[4] * p.y + H[5]) / w,
  };
}

export function multiplyH(A: Homography, B: Homography): Homography {
  const out = new Array<number>(9);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      out[r * 3 + c] = A[r * 3] * B[c] + A[r * 3 + 1] * B[3 + c] + A[r * 3 + 2] * B[6 + c];
    }
  }
  return normalise(out);
}

export function invertH(H: Homography): Homography | null {
  const [a, b, c, d, e, f, g, h, i] = H;
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-12) return null;
  const inv = [
    A,
    -(b * i - c * h),
    b * f - c * e,
    B,
    a * i - c * g,
    -(a * f - c * d),
    C,
    -(a * h - b * g),
    a * e - b * d,
  ].map((v) => v / det);
  return normalise(inv);
}

/** Scale image coordinates by `s` (e.g. a homography found on a downscaled copy). */
export function scaleH(H: Homography, s: number): Homography {
  return multiplyH([s, 0, 0, 0, s, 0, 0, 0, 1], H);
}

function normalise(H: Homography): Homography {
  const k = H[8];
  return Math.abs(k) > 1e-12 ? H.map((v) => v / k) : H;
}

/** Similarity transform that centres points and scales their mean distance to sqrt(2). */
function conditioner(pts: Point[]): Homography {
  let mx = 0;
  let my = 0;
  for (const p of pts) {
    mx += p.x;
    my += p.y;
  }
  mx /= pts.length;
  my /= pts.length;
  let d = 0;
  for (const p of pts) d += Math.hypot(p.x - mx, p.y - my);
  d /= pts.length;
  const s = d > 1e-12 ? Math.SQRT2 / d : 1;
  return [s, 0, -s * mx, 0, s, -s * my, 0, 0, 1];
}

/** Solve the n x n system M x = v in place (Gaussian elimination, partial pivoting). */
function solveLinear(M: number[][], v: number[]): number[] | null {
  const n = v.length;
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(M[r][col]) > Math.abs(M[pivot][col])) pivot = r;
    if (Math.abs(M[pivot][col]) < 1e-12) return null;
    [M[col], M[pivot]] = [M[pivot], M[col]];
    [v[col], v[pivot]] = [v[pivot], v[col]];
    for (let r = col + 1; r < n; r++) {
      const f = M[r][col] / M[col][col];
      if (!f) continue;
      for (let c = col; c < n; c++) M[r][c] -= f * M[col][c];
      v[r] -= f * v[col];
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = v[r];
    for (let c = r + 1; c < n; c++) s -= M[r][c] * x[c];
    x[r] = s / M[r][r];
  }
  return x;
}

/**
 * Least-squares homography mapping `src[k]` to `dst[k]` (normalised DLT, H[8] = 1).
 * Exact for 4 points in general position; needs at least 4.
 */
export function fitHomography(src: Point[], dst: Point[]): Homography | null {
  const n = Math.min(src.length, dst.length);
  if (n < 4) return null;
  const Ts = conditioner(src.slice(0, n));
  const Td = conditioner(dst.slice(0, n));
  const AtA = Array.from({ length: 8 }, () => new Array<number>(8).fill(0));
  const Atb = new Array<number>(8).fill(0);
  const addRow = (row: number[], rhs: number) => {
    for (let r = 0; r < 8; r++) {
      if (!row[r]) continue;
      Atb[r] += row[r] * rhs;
      for (let c = 0; c < 8; c++) AtA[r][c] += row[r] * row[c];
    }
  };
  for (let k = 0; k < n; k++) {
    const { x, y } = applyH(Ts, src[k]);
    const { x: u, y: v } = applyH(Td, dst[k]);
    addRow([x, y, 1, 0, 0, 0, -x * u, -y * u], u);
    addRow([0, 0, 0, x, y, 1, -x * v, -y * v], v);
  }
  const h = solveLinear(AtA, Atb);
  if (!h || h.some((v) => !Number.isFinite(v))) return null;
  const Hn = [...h, 1];
  const TdInv = invertH(Td);
  if (!TdInv) return null;
  return multiplyH(multiplyH(TdInv, Hn), Ts);
}
