/** Estimated swipe time for a path on the board (see src/timing.config.ts). */
import { TIMING } from '../timing.config.ts'
import type { Timing } from '../timing.config.ts'

/**
 * Angle between two consecutive steps on the grid, in multiples of 45 degrees
 * (0 = straight on, 2 = right angle, 4 = full reversal).
 */
function turnSteps(dr1: number, dc1: number, dr2: number, dc2: number): number {
  const a1 = Math.atan2(dr1, dc1)
  const a2 = Math.atan2(dr2, dc2)
  let d = Math.abs(a2 - a1)
  if (d > Math.PI) d = 2 * Math.PI - d
  return Math.round(d / (Math.PI / 4))
}

/** Seconds to swipe `path` (tile indices, row-major) on a `size` x `size` board. */
export function swipeTime(path: ArrayLike<number>, size: number, t: Timing = TIMING): number {
  const n = path.length
  if (!n) return 0
  let time = t.perWord + t.perLetter * n
  let pr = 0
  let pc = 0
  for (let k = 1; k < n; k++) {
    const dr = Math.floor(path[k] / size) - Math.floor(path[k - 1] / size)
    const dc = (path[k] % size) - (path[k - 1] % size)
    if (dr && dc) time += t.diagonalStep
    if (k > 1) {
      const steps = turnSteps(pr, pc, dr, dc)
      time += [0, t.turn45, t.turn90, t.turn135, t.turn180][steps] ?? 0
    }
    pr = dr
    pc = dc
  }
  return time
}

/** Number of direction changes along a path. */
export function turns(path: ArrayLike<number>, size: number): number {
  let count = 0
  for (let k = 2; k < path.length; k++) {
    const dr1 = Math.floor(path[k - 1] / size) - Math.floor(path[k - 2] / size)
    const dc1 = (path[k - 1] % size) - (path[k - 2] % size)
    const dr2 = Math.floor(path[k] / size) - Math.floor(path[k - 1] / size)
    const dc2 = (path[k] % size) - (path[k - 1] % size)
    if (dr1 !== dr2 || dc1 !== dc2) count++
  }
  return count
}
