import type { FoundWord } from './solve.ts'

/** "Fastest points": points per second of swiping. "Biggest words": points. */
export type RankMode = 'fast' | 'big'

export const pointsPerSecond = (w: FoundWord): number => (w.time > 0 ? w.score / w.time : 0)

export function rankWords(words: FoundWord[], mode: RankMode): FoundWord[] {
  const byWord = (a: FoundWord, b: FoundWord) => (a.word < b.word ? -1 : a.word > b.word ? 1 : 0)
  return [...words].sort((a, b) =>
    mode === 'fast'
      ? pointsPerSecond(b) - pointsPerSecond(a) || b.score - a.score || byWord(a, b)
      : b.score - a.score || a.time - b.time || byWord(a, b),
  )
}
