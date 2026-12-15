/** Supported board sizes (N x N tiles). Everything else derives from these. */
export const SIZES = [4, 5] as const
export type BoardSize = (typeof SIZES)[number]

export const DEFAULT_SIZE: BoardSize = SIZES[SIZES.length - 1]
export const MAX_SIZE: BoardSize = Math.max(...SIZES) as BoardSize

export const isBoardSize = (n: unknown): n is BoardSize => SIZES.includes(n as BoardSize)

/** The board size for a row-major list of tiles, or null if it isn't a supported N x N. */
export function sizeOf(tiles: number): BoardSize | null {
  const n = Math.round(Math.sqrt(tiles))
  return n * n === tiles && isBoardSize(n) ? n : null
}
