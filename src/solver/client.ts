import type { SolverRequest, SolverResponse } from './messages.ts'
import type { FoundWord } from './solve.ts'

export interface SolverClient {
  ready: Promise<{ wordCount: number }>
  solve(board: string[]): Promise<{ words: FoundWord[]; ms: number }>
  dispose(): void
}

interface Pending {
  resolve: (v: { words: FoundWord[]; ms: number }) => void
  reject: (e: Error) => void
}

export function createSolver(): SolverClient {
  const worker = new Worker(new URL('./solver.worker.ts', import.meta.url), { type: 'module' })
  const pending = new Map<number, Pending>()
  let nextId = 1
  let disposed = false

  let resolveReady!: (v: { wordCount: number }) => void
  let rejectReady!: (e: Error) => void
  const ready = new Promise<{ wordCount: number }>((res, rej) => {
    resolveReady = res
    rejectReady = rej
  })
  // Avoid unhandled-rejection noise if the caller never awaits `ready`.
  ready.catch(() => {})

  const failAll = (err: Error): void => {
    rejectReady(err)
    for (const p of pending.values()) p.reject(err)
    pending.clear()
  }

  worker.addEventListener('message', (e: MessageEvent<SolverResponse>) => {
    const msg = e.data
    switch (msg.type) {
      case 'ready':
        resolveReady({ wordCount: msg.wordCount })
        break
      case 'result': {
        const p = pending.get(msg.id)
        if (p) {
          pending.delete(msg.id)
          p.resolve({ words: msg.words, ms: msg.ms })
        }
        break
      }
      case 'error': {
        const err = new Error(msg.message)
        if (msg.id !== undefined) {
          const p = pending.get(msg.id)
          if (p) {
            pending.delete(msg.id)
            p.reject(err)
          }
        } else {
          failAll(err)
        }
        break
      }
    }
  })
  worker.addEventListener('error', (e: ErrorEvent) => {
    failAll(new Error(e.message || 'Solver worker failed'))
  })

  return {
    ready,
    solve(board: string[]) {
      if (disposed) return Promise.reject(new Error('Solver disposed'))
      const id = nextId++
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject })
        const req: SolverRequest = { type: 'solve', id, board: [...board] }
        worker.postMessage(req)
      })
    },
    dispose() {
      if (disposed) return
      disposed = true
      worker.terminate()
      failAll(new Error('Solver disposed'))
    },
  }
}
