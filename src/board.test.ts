import { describe, expect, it } from 'vitest'
import { backspace, fillFrom, lettersOf, typedLetter, typeLetter } from './board'

const blank = () => Array<string>(25).fill('')

describe('fillFrom', () => {
  it('writes left-to-right, top-to-bottom from the start tile and drops the overflow', () => {
    const next = fillFrom(blank(), 23, ['A', 'B', 'C'])
    expect(next[23]).toBe('A')
    expect(next[24]).toBe('B')
    expect(next).toHaveLength(25)
  })
})

describe('typeLetter', () => {
  it('fills a whole board one letter at a time, in reading order', () => {
    let board = blank()
    for (const ch of lettersOf('SERSPATGCLNIEATDORESPLSTE')) board = typeLetter(board, ch)
    expect(board.join('')).toBe('SERSPATGCLNIEATDORESPLSTE')
  })

  it('fills the first gap', () => {
    const board = fillFrom(blank(), 0, ['A', '', 'C'])
    expect(typeLetter(board, 'B').slice(0, 3)).toEqual(['A', 'B', 'C'])
  })

  it('starts a fresh board when the board is full', () => {
    const full = fillFrom(blank(), 0, lettersOf('X'.repeat(25)))
    const next = typeLetter(full, 'Q')
    expect(next[0]).toBe('Q')
    expect(next.slice(1).every((l) => l === '')).toBe(true)
  })
})

describe('backspace', () => {
  it('clears the last filled tile, and is a no-op on an empty board', () => {
    expect(backspace(fillFrom(blank(), 0, ['A', 'B'])).slice(0, 2)).toEqual(['A', ''])
    expect(backspace(blank())).toEqual(blank())
  })
})

describe('typedLetter', () => {
  it('prefers the inserted text from the input event', () => {
    expect(typedLetter('AB', 'A', 'b')).toBe('B')
  })

  it('keeps the new letter when the caret was before the old one (iOS)', () => {
    expect(typedLetter('BA', 'A')).toBe('B')
    expect(typedLetter('AB', 'A')).toBe('B')
  })

  it('handles retyping the same letter and plain replacement', () => {
    expect(typedLetter('AA', 'A')).toBe('A')
    expect(typedLetter('c', '')).toBe('C')
    expect(typedLetter('1', '')).toBe('')
  })
})

describe('a 4x4 board (16 tiles)', () => {
  const empty16 = () => Array<string>(16).fill('')

  it('fills 16 letters in reading order and then starts fresh', () => {
    let b = empty16()
    for (const ch of 'CATSOREDGNIPLAMB') b = typeLetter(b, ch)
    expect(b.join('')).toBe('CATSOREDGNIPLAMB')
    expect(b).toHaveLength(16)
    expect(typeLetter(b, 'X')).toEqual(['X', ...Array(15).fill('')])
  })

  it('drops pasted letters past the 16th tile', () => {
    expect(fillFrom(empty16(), 14, ['A', 'B', 'C'])).toEqual([...Array(14).fill(''), 'A', 'B'])
  })

  it('backspaces from the last filled tile', () => {
    expect(backspace(fillFrom(empty16(), 0, ['A', 'B']))).toEqual(['A', ...Array(15).fill('')])
  })
})
