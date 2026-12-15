/** Points awarded for a word of the given length (Word Hunt scoring). */
const TABLE: Record<number, number> = { 3: 100, 4: 400, 5: 800, 6: 1400, 7: 1800, 8: 2200 }

export function scoreWord(word: string): number {
  const n = word.length
  if (n < 3) return 0
  if (n <= 8) return TABLE[n]
  return 2200 + (n - 8) * 400
}
