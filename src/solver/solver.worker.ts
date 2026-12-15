import type { SolverRequest, SolverResponse } from './messages.ts'
import { solve } from './solve.ts'
import { buildTrie, parseWordList } from './trie.ts'
import type { Trie } from './trie.ts'

interface WorkerScope {
  postMessage(message: SolverResponse): void
  addEventListener(type: 'message', listener: (e: MessageEvent<SolverRequest>) => void): void
}
const ctx = self as unknown as WorkerScope

let trie: Trie | null = null
let failed: string | null = null
const queue: SolverRequest[] = []

function handle(req: SolverRequest): void {
  if (failed !== null) {
    ctx.postMessage({ type: 'error', id: req.id, message: failed })
    return
  }
  if (trie === null) {
    queue.push(req)
    return
  }
  try {
    const t0 = performance.now()
    const words = solve(req.board, trie)
    const ms = performance.now() - t0
    ctx.postMessage({ type: 'result', id: req.id, words, ms })
  } catch (err) {
    ctx.postMessage({ type: 'error', id: req.id, message: String(err) })
  }
}

ctx.addEventListener('message', (e) => {
  const msg = e.data
  if (msg && msg.type === 'solve') handle(msg)
})

async function init(): Promise<void> {
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}dict/enable1.txt`)
    if (!res.ok) throw new Error(`Failed to load dictionary: HTTP ${res.status}`)
    const text = await res.text()
    trie = buildTrie(parseWordList(text))
    ctx.postMessage({ type: 'ready', wordCount: trie.size })
  } catch (err) {
    failed = err instanceof Error ? err.message : String(err)
    ctx.postMessage({ type: 'error', message: failed })
  }
  const pending = queue.splice(0)
  for (const req of pending) handle(req)
}

void init()
