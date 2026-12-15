import { useRef } from 'react'
import type { ChangeEvent, KeyboardEvent } from 'react'

export const SIZE = 5
const CELLS = SIZE * SIZE

interface GridProps {
  letters: string[]
  /** Tile indices of the selected word, in spelling order. */
  path: number[]
  /** Tiles to flag for review (e.g. low OCR confidence). */
  uncertain?: boolean[]
  onChange: (index: number, letter: string) => void
}

/** Center of a tile in the SVG overlay's 0..SIZE coordinate space. */
function center(index: number): [number, number] {
  return [(index % SIZE) + 0.5, Math.floor(index / SIZE) + 0.5]
}

export function Grid({ letters, path, uncertain, onChange }: GridProps) {
  const inputs = useRef<(HTMLInputElement | null)[]>([])

  const focusTile = (i: number) => {
    const el = inputs.current[(i + CELLS) % CELLS]
    el?.focus()
    el?.select()
  }

  const handleChange = (i: number) => (e: ChangeEvent<HTMLInputElement>) => {
    const ch = e.target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(-1)
    if (!ch) return
    onChange(i, ch)
    if (i < CELLS - 1) focusTile(i + 1)
    else e.target.blur()
  }

  const handleKeyDown = (i: number) => (e: KeyboardEvent<HTMLInputElement>) => {
    const moves: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -SIZE,
      ArrowDown: SIZE,
    }
    if (e.key in moves) {
      e.preventDefault()
      focusTile(i + moves[e.key])
    } else if (e.key === 'Backspace') {
      e.preventDefault()
      if (letters[i]) onChange(i, '')
      else if (i > 0) {
        onChange(i - 1, '')
        focusTile(i - 1)
      }
    } else if (e.key === 'Enter' || e.key === 'Escape') {
      e.currentTarget.blur()
    }
  }

  const order = new Map(path.map((tile, n) => [tile, n]))
  const points = path.map((tile) => center(tile).join(',')).join(' ')
  const start = path.length ? center(path[0]) : null

  return (
    <div className="grid" role="group" aria-label="Letter grid">
      {letters.map((letter, i) => {
        const n = order.get(i)
        const cls = [
          'tile',
          n !== undefined && 'lit',
          n === 0 && 'start',
          uncertain?.[i] && 'uncertain',
        ]
          .filter(Boolean)
          .join(' ')
        return (
          <div className="cell" key={i}>
            {n !== undefined && (
              // Keyed by the path so the stagger animation replays for each word,
              // without re-mounting (and un-focusing) the input itself.
              <span
                key={path.join('.')}
                className={n === 0 ? 'glow start' : 'glow'}
                style={{ animationDelay: `${n * 70}ms` }}
              />
            )}
            <input
              ref={(el) => {
                inputs.current[i] = el
              }}
              className={cls}
              value={letter}
              onChange={handleChange(i)}
              onKeyDown={handleKeyDown(i)}
              onFocus={(e) => e.target.select()}
              inputMode="text"
              autoCapitalize="characters"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="next"
              aria-label={`Row ${Math.floor(i / SIZE) + 1}, column ${(i % SIZE) + 1}`}
            />
          </div>
        )
      })}
      {path.length > 1 && (
        <svg className="path" viewBox={`0 0 ${SIZE} ${SIZE}`} aria-hidden="true">
          <polyline key={path.join('.')} points={points} pathLength={1} />
          {start && <circle cx={start[0]} cy={start[1]} r={0.13} />}
        </svg>
      )}
    </div>
  )
}
