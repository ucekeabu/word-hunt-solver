import { useRef } from 'react'
import type { ChangeEvent, ClipboardEvent, KeyboardEvent } from 'react'
import { lettersOf, showTile, typedLetter } from '../board'

export const SIZE = 5
const CELLS = SIZE * SIZE

/** Why a tile should be checked: an unsure read, or frames that disagreed. */
export interface TileReview {
  flag: 'low' | 'disagree'
  /** The most likely other letter, shown as a hint. */
  alt: string | null
}

interface GridProps {
  letters: string[]
  /** Tile indices of the selected word, in spelling order. */
  path: number[]
  /** Tiles to flag for review after OCR. */
  review?: (TileReview | null)[]
  onChange: (index: number, letter: string) => void
  /** Several letters at once (pasted into a tile), written from `start` onwards. */
  onFill: (start: number, letters: string[]) => void
}

/** Center of a tile in the SVG overlay's 0..SIZE coordinate space. */
function center(index: number): [number, number] {
  return [(index % SIZE) + 0.5, Math.floor(index / SIZE) + 0.5]
}

export function Grid({ letters, path, review, onChange, onFill }: GridProps) {
  const inputs = useRef<(HTMLInputElement | null)[]>([])

  const focusTile = (i: number) => {
    const el = inputs.current[(i + CELLS) % CELLS]
    el?.focus()
    el?.select()
  }

  const handleChange = (i: number) => (e: ChangeEvent<HTMLInputElement>) => {
    const inserted = (e.nativeEvent as InputEvent).data
    const ch = typedLetter(e.target.value, letters[i], inserted)
    if (!ch) return
    onChange(i, ch)
    if (i < CELLS - 1) focusTile(i + 1)
    else e.target.blur()
  }

  // Pasting a run of letters into a tile fills forward from it.
  const handlePaste = (i: number) => (e: ClipboardEvent<HTMLInputElement>) => {
    const chars = lettersOf(e.clipboardData.getData('text')).slice(0, CELLS - i)
    if (chars.length < 2) return
    e.preventDefault()
    onFill(i, chars)
    const next = i + chars.length
    if (next < CELLS) focusTile(next)
    else e.currentTarget.blur()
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
        const check = review?.[i] ?? null
        const cls = [
          'tile',
          n !== undefined && 'lit',
          n === 0 && 'start',
          check && `check-${check.flag}`,
          letter === 'QU' && 'qu',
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
              value={showTile(letter)}
              onChange={handleChange(i)}
              onKeyDown={handleKeyDown(i)}
              onPaste={handlePaste(i)}
              onFocus={(e) => e.target.select()}
              inputMode="text"
              autoCapitalize="characters"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="next"
              aria-label={`Row ${Math.floor(i / SIZE) + 1}, column ${(i % SIZE) + 1}${
                check ? `, check this tile${check.alt ? `, maybe ${showTile(check.alt)}` : ''}` : ''
              }`}
            />
            {check?.alt && (
              <span className="alt-hint" aria-hidden="true">
                {showTile(check.alt)}?
              </span>
            )}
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
