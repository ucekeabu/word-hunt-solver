import { describe, it, expect } from 'vitest'
import { solve, summarize } from './solve.ts'
import type { FoundWord } from './solve.ts'
import { buildTrie, parseWordList, Trie } from './trie.ts'
import dictText from '../../public/dict/enable1.txt?raw'
import { MAX_SIZE } from '../boardSize.ts'
import { swipeTime } from './timing.ts'

function adjacent(a: number, b: number, size: number): boolean {
  const dr = Math.abs(Math.floor(a / size) - Math.floor(b / size))
  const dc = Math.abs((a % size) - (b % size))
  return a !== b && dr <= 1 && dc <= 1
}

function expectValidPaths(words: FoundWord[], board: string[], size: number): void {
  for (const { word, path } of words) {
    expect(path.length, word).toBe(word.length)
    expect(new Set(path).size, word).toBe(path.length)
    for (const i of path) expect(i >= 0 && i < size * size, word).toBe(true)
    expect(path.map((i) => board[i].toUpperCase()).join(''), word).toBe(word)
    for (let k = 1; k < path.length; k++) {
      expect(adjacent(path[k - 1], path[k], size), `${word} step ${k}`).toBe(true)
    }
  }
}

function expectSorted(words: FoundWord[]): void {
  for (let k = 1; k < words.length; k++) {
    const a = words[k - 1]
    const b = words[k]
    const ok = a.score > b.score || (a.score === b.score && a.word < b.word)
    expect(ok, `${a.word}(${a.score}) before ${b.word}(${b.score})`).toBe(true)
  }
}

/** Independent reference: can `word` be traced on the board? Plain backtracking, no trie. */
function canTrace(word: string, board: string[], size: number): boolean {
  const n = size * size
  const used: boolean[] = new Array<boolean>(n).fill(false)
  const go = (i: number, k: number): boolean => {
    if (board[i] !== word[k]) return false
    if (k === word.length - 1) return true
    used[i] = true
    const r = Math.floor(i / size)
    const c = i % size
    for (let rr = r - 1; rr <= r + 1; rr++) {
      for (let cc = c - 1; cc <= c + 1; cc++) {
        if (rr < 0 || cc < 0 || rr >= size || cc >= size) continue
        const j = rr * size + cc
        if (!used[j] && go(j, k + 1)) {
          used[i] = false
          return true
        }
      }
    }
    used[i] = false
    return false
  }
  for (let i = 0; i < n; i++) if (go(i, 0)) return true
  return false
}

describe('trie', () => {
  it('parses word lists with CRLF, blanks and whitespace', () => {
    expect(parseWordList('cat\r\ndog\n\n  bird  \r\nfish')).toEqual(['cat', 'dog', 'bird', 'fish'])
  })

  it('builds with length limits and skips non a-z words', () => {
    const t = buildTrie(['at', 'Cat', 'dog!', "it's", 'élan', 'abcdef'], { maxLength: 5 })
    expect(t.has('cat')).toBe(true)
    expect(t.has('CAT')).toBe(true)
    expect(t.has('at')).toBe(false)
    expect(t.has('dog')).toBe(false)
    expect(t.has('abcdef')).toBe(false)
    expect(t.hasPrefix('ca')).toBe(true)
    expect(t.hasPrefix('cb')).toBe(false)
    expect(t.has('ca')).toBe(false)
    expect(t.size).toBe(1)
  })
})

describe('solve on small hand-built boards', () => {
  // C A T
  // X O D
  // G Q E
  const board = ['C', 'a', 'T', 'x', 'O', 'd', 'G', 'q', 'E']
  const upper = board.map((s) => s.toUpperCase())
  const trie = buildTrie(
    ['cat', 'act', 'cod', 'dog', 'tat', 'at', 'to', 'toe', 'dote', 'doe', 'coed', 'god', 'odd', 'cot', 'eqo'],
    { minLength: 1 },
  )

  it('finds exactly the traceable words, sorted by score then alpha', () => {
    const words = solve(board, trie, { size: 3 })
    expect(words.map((w) => w.word)).toEqual(['COED', 'CAT', 'COD', 'COT', 'DOE', 'DOG', 'EQO', 'GOD', 'TOE'])
    expect(words.map((w) => w.score)).toEqual([400, 100, 100, 100, 100, 100, 100, 100, 100])
    expect(words.find((w) => w.word === 'CAT')!.path).toEqual([0, 1, 2])
    expect(words.find((w) => w.word === 'COED')!.path).toEqual([0, 4, 8, 5])
    expectValidPaths(words, upper, 3)
    expectSorted(words)
    expect(summarize(words)).toEqual({ count: 9, totalScore: 1200 })
  })

  it('counts diagonals as adjacent (COT: C0 -> O4 diagonal, O4 -> T2 diagonal)', () => {
    const words = solve(board, trie, { size: 3 })
    expect(words.find((w) => w.word === 'COT')!.path).toEqual([0, 4, 2])
  })

  it('rejects non-adjacent steps (ACT, DOTE) and tile reuse (TAT, ODD)', () => {
    const found = new Set(solve(board, trie, { size: 3 }).map((w) => w.word))
    for (const w of ['ACT', 'DOTE', 'TAT', 'ODD']) expect(found.has(w), w).toBe(false)
  })

  it('enforces minimum length 3 by default, configurable via minLength', () => {
    const def = new Set(solve(board, trie, { size: 3 }).map((w) => w.word))
    expect(def.has('AT')).toBe(false)
    expect(def.has('TO')).toBe(false)
    const two = new Set(solve(board, trie, { size: 3, minLength: 2 }).map((w) => w.word))
    expect(two.has('AT')).toBe(true)
    expect(two.has('TO')).toBe(true)
  })

  it('treats empty / non-letter tiles as blocked', () => {
    const blocked = ['C', 'a', 'T', 'x', 'O', 'd', 'G', '', 'E']
    const words = solve(blocked, trie, { size: 3 })
    expect(words.map((w) => w.word)).toEqual(['COED', 'CAT', 'COD', 'COT', 'DOE', 'DOG', 'GOD', 'TOE'])

    // Middle row fully blocked: nothing can cross it.
    const t2 = buildTrie(['abc', 'def', 'abe', 'bed', 'fed', 'cab'])
    const b2 = ['A', 'B', 'C', '', '1', '?', 'D', 'E', 'F']
    expect(solve(b2, t2, { size: 3 }).map((w) => w.word)).toEqual(['ABC', 'DEF', 'FED'])
  })

  it('reads a "Qu" tile as two letters', () => {
    // Qu I
    // T  E   -> QUIT, QUITE (Qu counts as 2 letters toward length and score)
    const t = buildTrie(['quit', 'quite', 'qit', 'tie'])
    const words = solve(['QU', 'I', 'T', 'E'], t, { size: 2 })
    expect(words.map((w) => w.word)).toEqual(['QUITE', 'QUIT', 'TIE'])
    expect(words[0].path).toEqual([0, 1, 2, 3])
    expect(words[0].score).toBe(800)
  })

  it('keeps one path per word even when several exist', () => {
    // A A
    // B A   -> "aba" traceable many ways
    const t = buildTrie(['aba', 'baa'])
    const words = solve(['A', 'A', 'B', 'A'], t, { size: 2 })
    expect(words.map((w) => w.word)).toEqual(['ABA', 'BAA'])
    expectValidPaths(words, ['A', 'A', 'B', 'A'], 2)
  })

  it('works with an empty trie and an all-blocked board', () => {
    expect(solve(upper, new Trie(), { size: 3 })).toEqual([])
    expect(solve(new Array<string>(25).fill(''), buildTrie(['cat']))).toEqual([])
  })
})

describe('solve on a known 5x5 board with the real ENABLE dictionary', () => {
  const t0 = performance.now()
  const dict = parseWordList(dictText)
  const trie = buildTrie(dict)
  const buildMs = performance.now() - t0

  // S E R S P
  // A T G C L
  // N I E A T
  // D O R E S
  // P L S T E
  const board = 'SERSPATGCLNIEATDORESPLSTE'.split('')

  it('loads the full dictionary', () => {
    expect(dict.length).toBe(172823)
    expect(trie.size).toBe(dict.filter((w) => w.length >= 3 && w.length <= MAX_SIZE * MAX_SIZE + 1).length)
  })

  it('finds known words and rejects impossible ones', () => {
    const t1 = performance.now()
    const words = solve(board, trie)
    const solveMs = performance.now() - t1
    console.log(
      `[solver] trie build ${buildMs.toFixed(0)} ms, solve ${solveMs.toFixed(1)} ms, ` +
        `${words.length} words, ${summarize(words).totalScore} pts`,
    )
    const found = new Set(words.map((w) => w.word))
    for (const w of ['SEAT', 'EAT', 'TEA', 'SAT', 'ORE', 'ROD', 'TIE']) expect(found.has(w), w).toBe(true)
    // QUIZ: no Q/U/Z; XYZ: not a word; AA, AT: below minimum length.
    for (const w of ['QUIZ', 'XYZ', 'AA', 'AT']) expect(found.has(w), w).toBe(false)
    expectValidPaths(words, board, 5)
    expectSorted(words)
    expect(summarize(words)).toEqual({ count: 848, totalScore: 777600 })
  })

  it('matches an independent brute-force reference over every dictionary word', () => {
    const words = solve(board, trie)
    const expected = dict
      .filter((w) => w.length >= 3 && w.length <= 25)
      .map((w) => w.toUpperCase())
      .filter((w) => canTrace(w, board, 5))
      .sort()
    expect(words.map((w) => w.word).sort()).toEqual(expected)
  })
})

describe('solve on a known 4x4 board with the real ENABLE dictionary', () => {
  const dict = parseWordList(dictText)
  const trie = buildTrie(dict)

  // C A T S
  // O R E D
  // G N I P
  // L A M B
  const board = 'CATSOREDGNIPLAMB'.split('')

  it('infers the size from 16 tiles and finds known words', () => {
    const words = solve(board, trie)
    const found = new Map(words.map((w) => [w.word, w]))
    // Traced by hand: CAT/CATS along the top, RED across row 2, LAMB along the bottom,
    // CORE (C down to O, right to R, right to E), CART, TEAR, RATE, DIRE.
    for (const w of ['CAT', 'CATS', 'RED', 'LAMB', 'CORE', 'CART', 'TEAR', 'RATE', 'DIRE'])
      expect(found.has(w), w).toBe(true)
    // CAB: B is far from A. TRADE: no D next to A. QUIZ: no such letters.
    for (const w of ['CAB', 'TRADE', 'QUIZ']) expect(found.has(w), w).toBe(false)
    expect(found.get('CATS')!.path).toEqual([0, 1, 2, 3])
    expect(found.get('LAMB')!.path).toEqual([12, 13, 14, 15])
    expectValidPaths(words, board, 4)
    expectSorted(words)
  })

  it('times paths on the 4x4 grid: a row is straight, so it beats the same length bent', () => {
    const words = new Map(solve(board, trie).map((w) => [w.word, w]))
    // CATS is a straight row; CORE turns a corner.
    expect(words.get('CATS')!.time).toBeCloseTo(swipeTime([0, 1, 2, 3], 4))
    expect(words.get('CATS')!.time).toBeLessThan(words.get('CORE')!.time)
  })

  it('matches an independent brute-force reference over every dictionary word', () => {
    const expected = dict
      .filter((w) => w.length >= 3 && w.length <= 16)
      .map((w) => w.toUpperCase())
      .filter((w) => canTrace(w, board, 4))
      .sort()
    expect(expected.length).toBeGreaterThan(50)
    expect(solve(board, trie).map((w) => w.word).sort()).toEqual(expected)
  })

  it('rejects a tile count that is not a square', () => {
    expect(() => solve(board.slice(0, 15), trie)).toThrow(/needs/)
  })
})
