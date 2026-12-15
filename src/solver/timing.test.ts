import { describe, expect, it } from 'vitest'
import { RejectedWords } from '../rejected'
import { TIMING } from '../timing.config.ts'
import { pointsPerSecond, rankWords } from './rank.ts'
import { solve } from './solve.ts'
import type { FoundWord } from './solve.ts'
import { swipeTime, turns } from './timing.ts'
import { buildTrie } from './trie.ts'

// Tile indices on a 5x5 board:
//  0  1  2  3  4
//  5  6  7  8  9
// 10 11 12 13 14
// 15 16 17 18 19
// 20 21 22 23 24

describe('swipeTime', () => {
  it('rates a straight word faster than a zig-zag of the same length', () => {
    const straight = [0, 1, 2, 3, 4]
    const zigzag = [0, 6, 2, 8, 4] // diagonal down, up, down, up: a right-angle turn at every tile
    expect(swipeTime(straight, 5)).toBeLessThan(swipeTime(zigzag, 5))
    expect(turns(straight, 5)).toBe(0)
    expect(turns(zigzag, 5)).toBe(3)
  })

  it('charges more for sharper turns: straight < gentle bend < right angle < reversal', () => {
    const straight = [10, 11, 12, 13]
    const gentle = [10, 11, 12, 18] // straight, then a 45-degree bend
    const corner = [10, 11, 12, 17] // a right angle
    const back = [10, 11, 12, 16] // a sharp turn back (135 degrees)
    const times = [straight, gentle, corner, back].map((p) => swipeTime(p, 5))
    expect(times).toEqual([...times].sort((a, b) => a - b))
    expect(new Set(times).size).toBe(4)
  })

  it('is built from the config: per word, per letter, diagonals and turns', () => {
    expect(swipeTime([0, 1, 2], 5)).toBeCloseTo(TIMING.perWord + 3 * TIMING.perLetter)
    expect(swipeTime([0, 6, 12], 5)).toBeCloseTo(TIMING.perWord + 3 * TIMING.perLetter + 2 * TIMING.diagonalStep)
    expect(swipeTime([0, 1, 5], 5)).toBeCloseTo(TIMING.perWord + 3 * TIMING.perLetter + TIMING.diagonalStep + TIMING.turn135)
    expect(swipeTime([0, 1, 6], 5)).toBeCloseTo(TIMING.perWord + 3 * TIMING.perLetter + TIMING.turn90)
    expect(swipeTime([0, 1, 2], 5, { ...TIMING, perLetter: 1 })).toBeCloseTo(TIMING.perWord + 3)
  })

  it('makes longer words take longer', () => {
    expect(swipeTime([0, 1, 2, 3], 5)).toBeGreaterThan(swipeTime([0, 1, 2], 5))
  })
})

describe('solve picks the easiest path', () => {
  it('prefers a straight path over a bent one for the same word', () => {
    // T E A
    // E A .   "TEA" can go 0-1-2 (straight), or 0-1-4 / 0-3-4 (each with a right angle)
    // . . .
    const board = ['T', 'E', 'A', 'E', 'A', '', '', '', '']
    const [tea] = solve(board, buildTrie(['tea']), { size: 3 })
    expect(tea.path).toEqual([0, 1, 2])
    expect(tea.time).toBeCloseTo(swipeTime([0, 1, 2], 3))
  })
})

describe('rankWords', () => {
  const w = (word: string, score: number, time: number): FoundWord => ({ word, score, time, path: [] })
  const words = [w('STRAIGHT', 2200, 2.4), w('ZIGZAGGY', 2200, 3.6), w('QUICK', 800, 1.0), w('CAT', 100, 1.0)]

  it('"Fastest points" ranks by points per second', () => {
    const ranked = rankWords(words, 'fast').map((x) => x.word)
    expect(ranked).toEqual(['STRAIGHT', 'QUICK', 'ZIGZAGGY', 'CAT'])
    expect(pointsPerSecond(words[0])).toBeCloseTo(2200 / 2.4)
  })

  it('"Biggest words" ranks by points, quicker first on ties', () => {
    expect(rankWords(words, 'big').map((x) => x.word)).toEqual(['STRAIGHT', 'ZIGZAGGY', 'QUICK', 'CAT'])
  })
})

describe('RejectedWords', () => {
  it('remembers rejected words across reloads, case-insensitively', () => {
    const m = new Map<string, string>()
    const storage = {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => void m.set(k, v),
      removeItem: (k: string) => void m.delete(k),
    }
    const a = new RejectedWords(storage)
    a.add('zax')
    a.add('QI')
    const b = new RejectedWords(storage)
    expect(b.has('ZAX')).toBe(true)
    expect(b.has('qi')).toBe(true)
    expect(b.count).toBe(2)
    b.remove('qi')
    b.clear()
    expect(new RejectedWords(storage).count).toBe(0)
  })
})

describe('rejected words on both board sizes', () => {
  it('hides a rejected word whether the board is 4x4 or 5x5', () => {
    const trie = buildTrie(['tea', 'eat', 'ate'])
    const store = new Map<string, string>()
    const rejected = new RejectedWords({
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => void store.set(k, v),
      removeItem: (k) => void store.delete(k),
    })
    rejected.add('ate')
    // T E / A in the top-left corner: all three are adjacent, so TEA, EAT and ATE all fit.
    const four = 'TEXX AXXX XXXX XXXX'.replace(/ /g, '').split('')
    const five = 'TEXXX AXXXX XXXXX XXXXX XXXXX'.replace(/ /g, '').split('')
    for (const board of [four, five]) {
      const all = solve(board, trie).map((w) => w.word)
      expect(all).toContain('ATE')
      expect(all.filter((w) => !rejected.has(w)).sort()).toEqual(['EAT', 'TEA'])
    }
  })
})
