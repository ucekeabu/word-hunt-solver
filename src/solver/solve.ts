import { scoreWord } from './score.ts'
import type { Trie, TrieNode } from './trie.ts'

export interface FoundWord {
  /** UPPERCASE word. */
  word: string
  /** Tile indices (row * size + col) in spelling order. */
  path: number[]
  score: number
}

/** Precompute the neighbor list (8-connected) for every tile of an NxN board. */
function neighborTable(size: number): number[][] {
  const table: number[][] = []
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const list: number[] = []
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          if (dr === 0 && dc === 0) continue
          const rr = r + dr
          const cc = c + dc
          if (rr >= 0 && rr < size && cc >= 0 && cc < size) list.push(rr * size + cc)
        }
      }
      table.push(list)
    }
  }
  return table
}

/** Letter code 0..25 for a tile, or -1 if the tile is blocked (empty / non-letter). */
function tileCode(entry: string | null | undefined): number {
  if (typeof entry !== 'string') return -1
  const t = entry.trim().toLowerCase()
  if (t.length !== 1) return -1
  const code = t.charCodeAt(0) - 97
  return code >= 0 && code <= 25 ? code : -1
}

export function compareFound(a: FoundWord, b: FoundWord): number {
  if (a.score !== b.score) return b.score - a.score
  return a.word < b.word ? -1 : a.word > b.word ? 1 : 0
}

export function solve(
  board: string[],
  trie: Trie,
  opts: { minLength?: number; size?: number } = {},
): FoundWord[] {
  const minLength = Math.max(1, opts.minLength ?? 3)
  const size = opts.size ?? 5
  const n = size * size
  const codes = new Int8Array(n)
  for (let i = 0; i < n; i++) codes[i] = tileCode(board[i])
  const neighbors = neighborTable(size)

  const used = new Uint8Array(n)
  const path = new Int32Array(n)
  const letters: string[] = []
  const found = new Map<string, FoundWord>()

  const dfs = (tile: number, node: TrieNode, depth: number): void => {
    used[tile] = 1
    path[depth] = tile
    letters[depth] = String.fromCharCode(65 + codes[tile])
    const len = depth + 1
    if (node.end && len >= minLength) {
      const word = letters.slice(0, len).join('')
      if (!found.has(word)) {
        found.set(word, { word, path: Array.from(path.subarray(0, len)), score: scoreWord(word) })
      }
    }
    const kids = node.children
    if (kids !== null) {
      const nb = neighbors[tile]
      for (let k = 0; k < nb.length; k++) {
        const next = nb[k]
        if (used[next]) continue
        const code = codes[next]
        if (code < 0) continue
        const child = kids[code]
        if (child !== undefined) dfs(next, child, len)
      }
    }
    used[tile] = 0
  }

  const rootKids = trie.root.children
  if (rootKids !== null) {
    for (let i = 0; i < n; i++) {
      const code = codes[i]
      if (code < 0) continue
      const child = rootKids[code]
      if (child !== undefined) dfs(i, child, 0)
    }
  }

  return Array.from(found.values()).sort(compareFound)
}

export function summarize(words: FoundWord[]): { count: number; totalScore: number } {
  let totalScore = 0
  for (const w of words) totalScore += w.score
  return { count: words.length, totalScore }
}
