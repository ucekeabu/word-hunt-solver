import { useId, useRef } from 'react'
import type { CSSProperties, ChangeEvent, ClipboardEvent, KeyboardEvent } from 'react'
import { lettersOf, showTile, typedLetter } from '../board'

/** Why a tile should be checked: an unsure read, or frames that disagreed. */
export interface TileReview {
  flag: 'low' | 'disagree'
  /** The most likely other letter, shown as a hint. */
  alt: string | null
}

interface GridProps {
  /** size * size tiles, row-major. The board's size comes from their count. */
  letters: string[]
  /** Tile indices of the selected word, in spelling order. */
  path: number[]
  /** Tiles to flag for review after OCR. */
  review?: (TileReview | null)[]
  onChange: (index: number, letter: string) => void
  /** Several letters at once (pasted into a tile), written from `start` onwards. */
  onFill: (start: number, letters: string[]) => void
  /** Show tiles without editing (Play mode): no inputs, no keyboard. */
  readOnly?: boolean
}

/** Center of a tile in the SVG overlay's 0..size coordinate space. */
function center(index: number, size: number): [number, number] {
  return [(index % size) + 0.5, Math.floor(index / size) + 0.5]
}

/**
 * Arrow segments between consecutive tiles of a path, trimmed so they sit in the gaps
 * and leave the letters (and step numbers) readable.
 */
function arrows(path: number[], size: number): { x1: number; y1: number; x2: number; y2: number }[] {
  const out = []
  for (let k = 1; k < path.length; k++) {
    const [ax, ay] = center(path[k - 1], size)
    const [bx, by] = center(path[k], size)
    const len = Math.hypot(bx - ax, by - ay)
    const trim = 0.3 / len
    out.push({
      x1: ax + (bx - ax) * trim,
      y1: ay + (by - ay) * trim,
      x2: bx - (bx - ax) * trim,
      y2: by - (by - ay) * trim,
    })
  }
  return out
}

export function Grid({ letters, path, review, onChange, onFill, readOnly = false }: GridProps) {
  const markerId = `arrow-${useId().replace(/:/g, '')}`
  const inputs = useRef<(HTMLInputElement | null)[]>([])
  const cells = letters.length
  const size = Math.round(Math.sqrt(cells))

  const focusTile = (i: number) => {
    const el = inputs.current[(i + cells) % cells]
    el?.focus()
    el?.select()
  }

  const handleChange = (i: number) => (e: ChangeEvent<HTMLInputElement>) => {
    const inserted = (e.nativeEvent as InputEvent).data
    const ch = typedLetter(e.target.value, letters[i], inserted)
    if (!ch) return
    onChange(i, ch)
    if (i < cells - 1) focusTile(i + 1)
    else e.target.blur()
  }

  // Pasting a run of letters into a tile fills forward from it.
  const handlePaste = (i: number) => (e: ClipboardEvent<HTMLInputElement>) => {
    const chars = lettersOf(e.clipboardData.getData('text')).slice(0, cells - i)
    if (chars.length < 2) return
    e.preventDefault()
    onFill(i, chars)
    const next = i + chars.length
    if (next < cells) focusTile(next)
    else e.currentTarget.blur()
  }

  const handleKeyDown = (i: number) => (e: KeyboardEvent<HTMLInputElement>) => {
    const moves: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -size,
      ArrowDown: size,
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
  const key = path.join('.')

  return (
    <div
      className={readOnly ? 'grid read-only' : 'grid'}
      style={{ '--n': size } as CSSProperties}
      role="group"
      aria-label={`${size} by ${size} letter grid`}
    >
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
              // without re-mounting (and un-focusing) the input itself. Sibling keys
              // must differ (glow vs step), or React leaves stale spans behind.
              <span
                key={`${key}-glow`}
                className={n === 0 ? 'glow start' : 'glow'}
                style={{ animationDelay: `${n * 70}ms` }}
              />
            )}
            {readOnly ? (
              <div className={`${cls} static`}>{showTile(letter)}</div>
            ) : (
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
                aria-label={`Row ${Math.floor(i / size) + 1}, column ${(i % size) + 1}${
                  check ? `, check this tile${check.alt ? `, maybe ${showTile(check.alt)}` : ''}` : ''
                }`}
              />
            )}
            {n !== undefined && (
              <span
                key={`${key}-step`}
                className={n === 0 ? 'step first' : 'step'}
                style={{ animationDelay: `${n * 70}ms` }}
              >
                {n + 1}
              </span>
            )}
            {check?.alt && !readOnly && (
              <span className="alt-hint" aria-hidden="true">
                {showTile(check.alt)}?
              </span>
            )}
          </div>
        )
      })}
      {path.length > 1 && (
        <svg className="path" viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
          <defs>
            <marker
              id={markerId}
              viewBox="0 0 10 10"
              refX="7"
              refY="5"
              markerWidth="3.2"
              markerHeight="3.2"
              orient="auto"
            >
              <path d="M0,0 L10,5 L0,10 z" />
            </marker>
          </defs>
          <g key={key}>
            {arrows(path, size).map((a, k) => (
              <line
                key={k}
                {...a}
                markerEnd={`url(#${markerId})`}
                style={{ animationDelay: `${(k + 1) * 70}ms` }}
              />
            ))}
          </g>
        </svg>
      )}
    </div>
  )
}
