import { describe, it, expect } from 'vitest'
import { scoreWord } from './score.ts'

describe('scoreWord', () => {
  it('scores by length per the Word Hunt table', () => {
    const table: [number, number][] = [
      [0, 0], [1, 0], [2, 0],
      [3, 100], [4, 400], [5, 800], [6, 1400], [7, 1800], [8, 2200],
      [9, 2600], [10, 3000], [11, 3400], [12, 3800], [25, 2200 + 17 * 400],
    ]
    for (const [len, pts] of table) {
      expect(scoreWord('A'.repeat(len)), `length ${len}`).toBe(pts)
    }
  })

  it('scores real words', () => {
    expect(scoreWord('CAT')).toBe(100)
    expect(scoreWord('TRAINERS')).toBe(2200)
    expect(scoreWord('STRAINERS')).toBe(2600)
    expect(scoreWord('RESTRAINTS')).toBe(3000)
  })
})
