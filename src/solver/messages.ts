import type { FoundWord } from './solve.ts'

/** Messages sent from the main thread to the solver worker. */
export type SolverRequest = { type: 'solve'; id: number; board: string[] }

/** Messages sent from the solver worker to the main thread. */
export type SolverResponse =
  | { type: 'ready'; wordCount: number }
  | { type: 'error'; message: string; id?: number }
  | { type: 'result'; id: number; words: FoundWord[]; ms: number }
