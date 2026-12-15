/**
 * Compact letter trie over a–z. Pure: no DOM, no React.
 *
 * Nodes expose `children` (26 slots, indexed by letter code 0..25, allocated
 * lazily; `null` for leaves) and `end` (a word terminates here), so a DFS can
 * walk node-to-node without ever re-looking-up a prefix from the root.
 */
export interface TrieNode {
  /** 26 slots indexed by letter (a=0 … z=25), or null when the node has no children. */
  children: (TrieNode | undefined)[] | null
  /** True when the path from the root to this node spells a full word. */
  end: boolean
}

import { MAX_SIZE } from '../boardSize.ts'

const A = 97 // 'a'

function newNode(): TrieNode {
  return { children: null, end: false }
}

/** Return the child for letter code 0..25, or undefined. */
export function childOf(node: TrieNode, code: number): TrieNode | undefined {
  const c = node.children
  return c === null ? undefined : c[code]
}

export class Trie {
  readonly root: TrieNode = newNode()
  /** Number of distinct words stored. */
  size = 0

  /** Insert a word (case-insensitive). Words containing non a–z characters are ignored. */
  insert(word: string): void {
    const w = word.toLowerCase()
    for (let i = 0; i < w.length; i++) {
      const code = w.charCodeAt(i) - A
      if (code < 0 || code > 25) return
    }
    let node = this.root
    for (let i = 0; i < w.length; i++) {
      const code = w.charCodeAt(i) - A
      let kids = node.children
      if (kids === null) {
        kids = new Array<TrieNode | undefined>(26)
        node.children = kids
      }
      let next = kids[code]
      if (next === undefined) {
        next = newNode()
        kids[code] = next
      }
      node = next
    }
    if (!node.end) {
      node.end = true
      this.size++
    }
  }

  private find(s: string): TrieNode | undefined {
    const w = s.toLowerCase()
    let node: TrieNode | undefined = this.root
    for (let i = 0; i < w.length && node !== undefined; i++) {
      const code = w.charCodeAt(i) - A
      if (code < 0 || code > 25) return undefined
      node = childOf(node, code)
    }
    return node
  }

  has(word: string): boolean {
    const n = this.find(word)
    return n !== undefined && n.end
  }

  hasPrefix(prefix: string): boolean {
    return this.find(prefix) !== undefined
  }
}

const VALID = /^[a-z]+$/

export function buildTrie(
  words: Iterable<string>,
  opts: { minLength?: number; maxLength?: number } = {},
): Trie {
  const minLength = opts.minLength ?? 3
  // Longest word that fits the biggest board (every tile once, plus the U of a Qu tile).
  const maxLength = opts.maxLength ?? MAX_SIZE * MAX_SIZE + 1
  const trie = new Trie()
  for (const raw of words) {
    const w = raw.trim().toLowerCase()
    if (w.length < minLength || w.length > maxLength) continue
    if (!VALID.test(w)) continue
    trie.insert(w)
  }
  return trie
}

/** Split a newline-separated word list (LF or CRLF), trimming and dropping blank lines. */
export function parseWordList(text: string): string[] {
  const out: string[] = []
  for (const line of text.split(/\r?\n|\r/)) {
    const w = line.trim()
    if (w) out.push(w)
  }
  return out
}
