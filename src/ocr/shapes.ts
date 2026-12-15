/**
 * Shape checks for letters OCR commonly mixes up. Each check only chooses within its
 * own confusion group, and only when the geometry is clear-cut; otherwise it returns
 * null and the OCR reading stands (and may be flagged for review).
 */
import type { Box, Glyph } from './glyph';

export const CONFUSION_GROUPS: string[][] = [
  ['I', 'L', 'T'],
  ['E', 'F'],
  ['U', 'V'],
  ['O', 'Q', 'D', 'C'],
  ['M', 'W', 'N'],
];

const groupOf = (letter: string) => CONFUSION_GROUPS.find((g) => g.includes(letter)) ?? null;

/** Ink measurements over the glyph's bounding box, in 0..1 box-relative coordinates. */
class Ink {
  private readonly g: Glyph;
  private readonly b: Box;

  constructor(g: Glyph) {
    this.g = g;
    this.b = g.box;
  }

  private at(x: number, y: number): boolean {
    return this.g.bin.data[(this.b.y + y) * this.g.bin.width + this.b.x + x] === 0;
  }

  private rows(y0: number, y1: number): [number, number] {
    const a = Math.max(0, Math.floor(y0 * this.b.h));
    return [a, Math.max(a + 1, Math.min(this.b.h, Math.ceil(y1 * this.b.h)))];
  }

  private cols(x0: number, x1: number): [number, number] {
    const a = Math.max(0, Math.floor(x0 * this.b.w));
    return [a, Math.max(a + 1, Math.min(this.b.w, Math.ceil(x1 * this.b.w)))];
  }

  /** Mean horizontal extent of ink (leftmost to rightmost) over rows in the band. */
  extent(y0: number, y1: number): number {
    const [r0, r1] = this.rows(y0, y1);
    let sum = 0;
    let n = 0;
    for (let y = r0; y < r1; y++) {
      let lo = -1;
      let hi = -1;
      for (let x = 0; x < this.b.w; x++) {
        if (!this.at(x, y)) continue;
        if (lo < 0) lo = x;
        hi = x;
      }
      sum += lo < 0 ? 0 : (hi - lo + 1) / this.b.w;
      n++;
    }
    return n ? sum / n : 0;
  }

  /** Fraction of the region that is ink. */
  density(x0: number, x1: number, y0: number, y1: number): number {
    const [c0, c1] = this.cols(x0, x1);
    const [r0, r1] = this.rows(y0, y1);
    let ink = 0;
    for (let y = r0; y < r1; y++) for (let x = c0; x < c1; x++) if (this.at(x, y)) ink++;
    return ink / ((c1 - c0) * (r1 - r0));
  }

  /** Median over rows in the band of the rightmost ink position (0..1), or 0 for empty rows. */
  rightEdge(y0: number, y1: number): number {
    const [r0, r1] = this.rows(y0, y1);
    const edges: number[] = [];
    for (let y = r0; y < r1; y++) {
      let hi = -1;
      for (let x = this.b.w - 1; x >= 0; x--) {
        if (this.at(x, y)) {
          hi = x;
          break;
        }
      }
      edges.push(hi < 0 ? 0 : (hi + 1) / this.b.w);
    }
    edges.sort((a, b) => a - b);
    return edges[edges.length >> 1] ?? 0;
  }

  /** Vertical centre of mass (0 top .. 1 bottom) of the ink in a column band. */
  centroidY(x0: number, x1: number): number | null {
    const [c0, c1] = this.cols(x0, x1);
    let sum = 0;
    let n = 0;
    for (let y = 0; y < this.b.h; y++) {
      for (let x = c0; x < c1; x++) {
        if (this.at(x, y)) {
          sum += (y + 0.5) / this.b.h;
          n++;
        }
      }
    }
    return n ? sum / n : null;
  }

  /** Left-right mirror overlap (intersection over union of ink with its reflection). */
  mirrorIoU(): number {
    let inter = 0;
    let union = 0;
    for (let y = 0; y < this.b.h; y++) {
      for (let x = 0; x < this.b.w; x++) {
        const a = this.at(x, y);
        const b = this.at(this.b.w - 1 - x, y);
        if (a && b) inter++;
        if (a || b) union++;
      }
    }
    return union ? inter / union : 0;
  }
}

function inGroup(group: string[], letter: string | null): string | null {
  return letter && group.includes(letter) ? letter : null;
}

/**
 * Re-decide `letter` from the glyph's shape if it belongs to a confusion group.
 * Returns the decided letter (possibly the same, or P for a D/O that is really a P),
 * or null when the shape is not decisive.
 */
export function resolveConfusion(letter: string, glyph: Glyph): string | null {
  const group = groupOf(letter);
  if (!group || glyph.blank || glyph.box.w < 3 || glyph.box.h < 6) return null;
  const ink = new Ink(glyph);
  const aspect = glyph.box.w / glyph.box.h;

  switch (group[0]) {
    case 'I': {
      const top = ink.extent(0, 0.12);
      const mid = ink.extent(0.4, 0.6);
      const bottom = ink.extent(0.88, 1);
      if (aspect < 0.3) return 'I';
      if (top > 0.8 && bottom < 0.45 && mid < 0.45) return 'T';
      if (bottom > 0.75 && top < 0.45 && mid < 0.45) return 'L';
      if (top > 0.7 && bottom > 0.7 && mid < 0.45) return 'I'; // serif I
      return null;
    }
    case 'E': {
      const top = ink.extent(0, 0.12);
      const bottom = ink.extent(0.88, 1);
      if (top < 0.6) return null;
      if (bottom > 0.7) return 'E';
      if (bottom < 0.4) return 'F';
      return null;
    }
    case 'U': {
      // U keeps both sides apart low down; V's strokes have nearly met.
      const low = ink.extent(0.78, 0.9);
      if (low > 0.72) return 'U';
      if (low < 0.5) return 'V';
      return null;
    }
    case 'O': {
      // C: open on the right around mid-height (O, Q and D reach the right edge there).
      const reach = ink.rightEdge(0.42, 0.58);
      if (reach < 0.6) return 'C';
      if (reach < 0.85) return null;
      // P (often read as D): a bowl on top and nothing at the lower right.
      const tl0 = ink.density(0, 0.15, 0, 0.12);
      if (tl0 > 0.35 && ink.density(0.55, 1, 0.68, 1) < 0.02) return 'P';
      // D: square corners on the left (a straight stem); O and Q are round there.
      const tl = ink.density(0, 0.15, 0, 0.12);
      const bl = ink.density(0, 0.15, 0.88, 1);
      const tr = ink.density(0.85, 1, 0, 0.12);
      const br = ink.density(0.85, 1, 0.88, 1);
      if (tl > 0.35 && bl > 0.35 && tr < 0.15) return 'D';
      // Q: a tail in the bottom-right corner, none bottom-left.
      if (br > 0.18 && br > bl * 2.5 && tl < 0.15) return 'Q';
      if (tl < 0.12 && bl < 0.12 && tr < 0.12 && br < 0.12) return 'O';
      return null;
    }
    case 'M': {
      const sym = ink.mirrorIoU();
      if (sym < 0.55) return inGroup(group, 'N');
      if (sym < 0.7) return null;
      // The middle strokes: M's meet low (hanging from the top), W's meet high.
      const cy = ink.centroidY(0.42, 0.58);
      if (cy === null) return null;
      if (cy > 0.56) return 'M';
      if (cy < 0.44) return 'W';
      return null;
    }
  }
  return null;
}

/** Two separate parts, the first a capital and the second a smaller lowercase: a "Qu" tile. */
export function looksLikeQu(glyph: Glyph): boolean {
  if (glyph.blank || glyph.parts.length < 2) return false;
  if (glyph.box.w / glyph.box.h < 1.1) return false;
  const [first, second] = [...glyph.parts].sort((a, b) => b.w * b.h - a.w * a.h);
  const [left, right] = first.x <= second.x ? [first, second] : [second, first];
  return left === first && right.h < first.h * 0.85 && right.x >= left.x + left.w * 0.7;
}
