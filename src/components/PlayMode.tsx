import { useEffect } from 'react'
import type { FoundWord } from '../solver/solve'
import { Grid } from './Grid'

interface PlayModeProps {
  letters: string[]
  /** The word to play now, or null when every word has been played. */
  current: FoundWord | null
  left: number
  usedPoints: number
  maxPoints: number
  canGoBack: boolean
  onNext: () => void
  onBack: () => void
  onReject: () => void
  onRestart: () => void
  onExit: () => void
}

const noop = () => {}
/** Play buttons don't keep focus after a click, so Space always means "next". */
const keepFocus = (e: { preventDefault: () => void }) => e.preventDefault()

/** One word at a time, very large, with its numbered path on the board. */
export function PlayMode(props: PlayModeProps) {
  const {
    letters,
    current,
    left,
    usedPoints,
    maxPoints,
    canGoBack,
    onNext,
    onBack,
    onReject,
    onRestart,
    onExit,
  } = props

  // Space / Enter / → next; Backspace / ← back; X didn't count; Escape leaves.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const k = e.key
      if (k === ' ' || k === 'Enter' || k === 'ArrowRight' || k === 'ArrowDown') {
        e.preventDefault()
        onNext()
      } else if (k === 'Backspace' || k === 'ArrowLeft' || k === 'ArrowUp') {
        e.preventDefault()
        onBack()
      } else if (k === 'x' || k === 'X') {
        e.preventDefault()
        onReject()
      } else if (k === 'Escape') {
        e.preventDefault()
        onExit()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onNext, onBack, onReject, onExit])

  const share = maxPoints ? Math.min(1, usedPoints / maxPoints) : 0
  const word = current?.word ?? ''

  return (
    <main className="app play">
      <div className="play-top">
        <button type="button" onMouseDown={keepFocus} className="button ghost" onClick={onExit}>
          Done
        </button>
        <div className="play-score" aria-live="polite">
          <strong>{usedPoints.toLocaleString()}</strong> / {maxPoints.toLocaleString()} pts
          <div className="play-bar" aria-hidden="true">
            <div style={{ width: `${share * 100}%` }} />
          </div>
        </div>
        <span className="play-left">{left} left</span>
      </div>

      {current ? (
        <>
          <button
            type="button"
            onMouseDown={keepFocus}
            className="play-word"
            onClick={onNext}
            aria-label={`${current.word}. Tap for next word`}
          >
            <span className={word.length > 8 ? 'play-letters long' : 'play-letters'}>{word}</span>
            <span className="play-meta">
              {current.score.toLocaleString()} pts · ~{current.time.toFixed(1)}s
            </span>
          </button>
          <div className="play-board" onClick={onNext}>
            <Grid letters={letters} path={current.path} onChange={noop} onFill={noop} readOnly />
          </div>
          <div className="play-controls">
            <button
              type="button"
              onMouseDown={keepFocus}
              className="button ghost"
              onClick={onBack}
              disabled={!canGoBack}
            >
              ← Back
            </button>
            <button
              type="button"
              onMouseDown={keepFocus}
              className="button ghost play-reject"
              onClick={onReject}
            >
              ✕ Didn't count
            </button>
            <button type="button" onMouseDown={keepFocus} className="button primary" onClick={onNext}>
              Next →
            </button>
          </div>
          <p className="play-keys">Space: next · Backspace: back · X: didn't count · Esc: done</p>
        </>
      ) : (
        <div className="play-done">
          <p>
            Every word played: <strong>{usedPoints.toLocaleString()}</strong> of {maxPoints.toLocaleString()}{' '}
            points.
          </p>
          <div className="play-controls">
            <button
              type="button"
              onMouseDown={keepFocus}
              className="button ghost"
              onClick={onBack}
              disabled={!canGoBack}
            >
              ← Back
            </button>
            <button type="button" onMouseDown={keepFocus} className="button ghost" onClick={onRestart}>
              Start over
            </button>
            <button type="button" onMouseDown={keepFocus} className="button primary" onClick={onExit}>
              Done
            </button>
          </div>
        </div>
      )}
    </main>
  )
}
