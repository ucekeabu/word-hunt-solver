/**
 * How long a swipe takes, in seconds. These drive "Fastest points" ranking and the
 * choice of the easiest path for each word. Tweak them to match your hands:
 * if you find long straight words quicker than the app thinks, lower `perLetter`;
 * if zig-zags slow you down more than it thinks, raise the turn costs.
 */
export const TIMING = {
  /** Once per word: spot the start tile, put a finger down, lift it at the end. */
  perWord: 0.7,
  /** Each tile swiped through, including the first. */
  perLetter: 0.12,
  /** Extra for a diagonal step (it is a longer move than a straight one). */
  diagonalStep: 0.02,

  /** Extra for each change of direction, by how sharp it is. Straight on costs nothing. */
  turn45: 0.05,
  turn90: 0.1,
  /** A sharp turn back on yourself: 135 degrees... */
  turn135: 0.22,
  /** ...or a full reversal (back the way you came). */
  turn180: 0.3,
} as const

export type Timing = { [K in keyof typeof TIMING]: number }
