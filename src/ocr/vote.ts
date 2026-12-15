/** Combine one cell's readings from several frames into a single answer. */

export interface Reading {
  /** 'A'..'Z', 'QU', or '' for a blank/unreadable cell. */
  letter: string;
  /** 0..1 */
  confidence: number;
  /** The reader's second choice, if it had one. */
  alt?: string;
}

export type CellFlag = 'low' | 'disagree' | null;

export interface CellResult {
  letter: string;
  /** Mean confidence of the readings that agree with the winner. */
  confidence: number;
  /** Winner's share of the total (confidence-weighted) vote, 0..1. */
  agreement: number;
  /** Most likely other letter, to suggest when the cell is flagged. */
  alt: string | null;
  flag: CellFlag;
}

/** Below this confidence a tile is flagged for review. */
export const LOW_CONFIDENCE = 0.6;
/** Below this share of the vote, frames are considered to disagree. */
export const MIN_AGREEMENT = 0.7;

export function vote(readings: Reading[]): CellResult {
  if (!readings.length) return { letter: '', confidence: 0, agreement: 0, alt: null, flag: 'low' };
  const weight = new Map<string, number>();
  const count = new Map<string, number>();
  const confSum = new Map<string, number>();
  let total = 0;
  for (const r of readings) {
    const w = Math.max(0.05, r.confidence);
    weight.set(r.letter, (weight.get(r.letter) ?? 0) + w);
    count.set(r.letter, (count.get(r.letter) ?? 0) + 1);
    confSum.set(r.letter, (confSum.get(r.letter) ?? 0) + r.confidence);
    total += w;
  }
  const ranked = [...weight.entries()].sort((a, b) => b[1] - a[1]);
  const [letter, top] = ranked[0];
  const confidence = confSum.get(letter)! / count.get(letter)!;
  const agreement = top / total;

  // Suggest the runner-up of the vote; failing that, the readers' own second choice.
  let alt: string | null = ranked.find(([l]) => l && l !== letter)?.[0] ?? null;
  if (!alt) {
    const alts = new Map<string, number>();
    for (const r of readings) if (r.alt && r.alt !== letter) alts.set(r.alt, (alts.get(r.alt) ?? 0) + 1);
    alt = [...alts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  }

  const flag: CellFlag =
    readings.length > 1 && agreement < MIN_AGREEMENT
      ? 'disagree'
      : !letter || confidence < LOW_CONFIDENCE
        ? 'low'
        : null;
  return { letter, confidence, agreement, alt, flag };
}

/** A cell is settled once `n` readings agree with good confidence: no need to read more frames. */
export function settled(readings: Reading[], n = 3): boolean {
  if (readings.length < n) return false;
  const first = readings[0].letter;
  return readings.every((r) => r.letter === first && r.confidence >= 0.75);
}
