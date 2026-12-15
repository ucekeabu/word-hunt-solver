/**
 * Words the game didn't accept. They're kept in this browser's localStorage and
 * hidden on every future board.
 */
import type { KeyValueStore } from './ocr/templates'

const KEY = 'whs.rejected.v1'

export class RejectedWords {
  private words = new Set<string>()
  private readonly storage: KeyValueStore | null

  constructor(storage: KeyValueStore | null = null) {
    this.storage = storage
    try {
      const raw = storage?.getItem(KEY)
      const list: unknown = raw ? JSON.parse(raw) : []
      if (Array.isArray(list)) for (const w of list) if (typeof w === 'string') this.words.add(w.toUpperCase())
    } catch {
      this.words.clear()
    }
  }

  get count(): number {
    return this.words.size
  }

  /** All rejected words, sorted. */
  list(): string[] {
    return [...this.words].sort()
  }

  has(word: string): boolean {
    return this.words.has(word.toUpperCase())
  }

  add(word: string): void {
    this.words.add(word.toUpperCase())
    this.save()
  }

  remove(word: string): void {
    this.words.delete(word.toUpperCase())
    this.save()
  }

  clear(): void {
    this.words.clear()
    this.save()
  }

  private save(): void {
    try {
      if (this.words.size) this.storage?.setItem(KEY, JSON.stringify([...this.words].sort()))
      else this.storage?.removeItem(KEY)
    } catch {
      // Storage full or unavailable: keep the list for this session.
    }
  }
}
