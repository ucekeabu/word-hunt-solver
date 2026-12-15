import { scoreWord } from './score.ts'
import { swipeTime } from './timing.ts'
import type { Trie, TrieNode } from './trie.ts'

export interface FoundWord {
  /** UPPERCASE word. */
  word: string
  /** Tile indices (row * size + col) in spelling order. */
  path: number[]
  score: number
  /** Estimated seconds to swipe `path` (the quickest path to swipe, when there are several). */
  time: number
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

/**
 * Letter codes 0..25 a tile spells (one letter, or Q+U for a "Qu" tile), or null if
 * the tile is blocked (empty / non-letter).
 */
function tileCodes(entry: string | null | undefined): number[] | null {
  if (typeof entry !== 'string') return null
  const t = entry.trim().toLowerCase()
  if (t === 'qu') return [16, 20]
  if (t.length !== 1) return null
  const code = t.charCodeAt(0) - 97
  return code >= 0 && code <= 25 ? [code] : null
}

/** Follow a tile's letters down the trie. */
function step(node: TrieNode, codes: number[]): TrieNode | undefined {
  let n: TrieNode | undefined = node
  for (let k = 0; k < codes.length && n; k++) n = n.children === null ? undefined : n.children[codes[k]]
  return n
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
  // The board is N x N; N comes from the number of tiles unless given.
  const size = opts.size ?? Math.round(Math.sqrt(board.length))
  const n = size * size
  if (n !== board.length) throw new Error(`A ${size}x${size} board needs ${n} tiles, got ${board.length}`)
  const codes = Array.from({ length: n }, (_, i) => tileCodes(board[i]))
  const spelled = codes.map((c) => (c ? String.fromCharCode(...c.map((x) => 65 + x)) : ''))
  const neighbors = neighborTable(size)

  const used = new Uint8Array(n)
  const path = new Int32Array(n)
  const letters: string[] = []
  const found = new Map<string, FoundWord>()

  const dfs = (tile: number, node: TrieNode, depth: number): void => {
    used[tile] = 1
    path[depth] = tile
    letters[depth] = spelled[tile]
    const len = depth + 1
    if (node.end) {
      const word = letters.slice(0, len).join('')
      if (word.length >= minLength) {
        // Keep the quickest-to-swipe path for each word (ties: the first found).
        const tiles = path.subarray(0, len)
        const time = swipeTime(tiles, size)
        const seen = found.get(word)
        if (!seen) found.set(word, { word, path: Array.from(tiles), score: scoreWord(word), time })
        else if (time < seen.time - 1e-9) {
          seen.path = Array.from(tiles)
          seen.time = time
        }
      }
    }
    if (node.children !== null) {
      const nb = neighbors[tile]
      for (let k = 0; k < nb.length; k++) {
        const next = nb[k]
        if (used[next]) continue
        const c = codes[next]
        if (c === null) continue
        const child = step(node, c)
        if (child !== undefined) dfs(next, child, len)
      }
    }
    used[tile] = 0
  }

  for (let i = 0; i < n; i++) {
    const c = codes[i]
    if (c === null) continue
    const child = step(trie.root, c)
    if (child !== undefined) dfs(i, child, 0)
  }

  return Array.from(found.values()).sort(compareFound)
}

export function summarize(words: FoundWord[]): { count: number; totalScore: number } {
  let totalScore = 0
  for (const w of words) totalScore += w.score
  return { count: words.length, totalScore }
}
