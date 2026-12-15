import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { backspace, fillFrom, typeLetter } from './board'
import { cameraSupported } from './camera/support'
import { Camera } from './components/Camera'
import { Grid, SIZE } from './components/Grid'
import { Upload } from './components/Upload'
import { WordList } from './components/WordList'
import { createSolver } from './solver/client'
import type { SolverClient } from './solver/client'
import { summarize } from './solver/solve'
import type { FoundWord } from './solver/solve'
import type { GridSquare } from './ocr/detectGrid'

const CELLS = SIZE * SIZE
const empty = () => Array<string>(CELLS).fill('')
const isFull = (letters: string[]) => letters.every((l) => /^[A-Z]$/.test(l))

/** OCR reads below this confidence get flagged for a quick check. Tesseract's
 *  single-character confidences are uneven even when right, so keep this low. */
const LOW_CONFIDENCE = 10

let solver: SolverClient | null = null
const getSolver = () => (solver ??= createSolver())

type DictState = 'loading' | 'ready' | 'error'

export default function App() {
  // Optional ?board=ABCDE... (25 letters, row by row) to prefill or share a board.
  const [letters, setLetters] = useState<string[]>(() => {
    const param = new URLSearchParams(location.search).get('board') ?? ''
    const chars = param.toUpperCase().replace(/[^A-Z]/g, '').slice(0, CELLS).split('')
    return [...chars, ...empty()].slice(0, CELLS)
  })
  const [uncertain, setUncertain] = useState<boolean[]>([])
  // Results are tagged with the board they belong to, so stale ones are never shown.
  const [result, setResult] = useState<{ board: string; words: FoundWord[] } | null>(null)
  const [selected, setSelected] = useState(0)
  const [dict, setDict] = useState<DictState>('loading')
  const [ocr, setOcr] = useState<{ progress: number; stage: string } | null>(null)
  const [message, setMessage] = useState('')
  const [camera, setCamera] = useState(false)
  const solveId = useRef(0)
  const ocrAbort = useRef<AbortController | null>(null)
  const words = result && result.board === letters.join('') ? result.words : null

  useEffect(() => {
    getSolver().ready.then(
      () => setDict('ready'),
      () => setDict('error'),
    )
  }, [])

  // Solve automatically whenever the board is complete.
  useEffect(() => {
    if (!isFull(letters)) return
    const board = letters.join('')
    const id = ++solveId.current
    getSolver()
      .solve(letters)
      .then(({ words }) => {
        if (id !== solveId.current) return
        setResult({ board, words })
        setSelected(0)
      })
      .catch(() => setMessage('Something went wrong while solving.'))
  }, [letters])

  // Arrow keys move through the word list (unless typing in a tile or text field).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!words?.length || e.target instanceof HTMLInputElement) return
      const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key]
      if (step !== undefined) {
        e.preventDefault()
        setSelected((s) => Math.min(words.length - 1, Math.max(0, s + step)))
      } else if (e.key === 'Home' || e.key === 'End') {
        e.preventDefault()
        setSelected(e.key === 'Home' ? 0 : words.length - 1)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [words])

  const setLetter = useCallback((index: number, letter: string) => {
    setLetters((prev) => prev.map((l, i) => (i === index ? letter : l)))
    setUncertain((prev) => prev.map((u, i) => (i === index ? false : u)))
  }, [])

  /** Replace the board, clearing OCR flags on every tile that changed. */
  const applyBoard = useCallback(
    (next: string[]) => {
      setUncertain((flags) => flags.map((u, i) => u && next[i] === letters[i]))
      setLetters(next)
    },
    [letters],
  )

  const fill = useCallback(
    (start: number, chars: string[]) => applyBoard(fillFrom(letters, start, chars)),
    [letters, applyBoard],
  )

  // Type anywhere (no tile focused): letters go into the next empty tile, in reading
  // order, and the board solves itself at 25. Backspace removes the last letter.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target
      if (camera || e.metaKey || e.ctrlKey || e.altKey) return
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement) return
      if (/^[a-z]$/i.test(e.key)) {
        e.preventDefault()
        applyBoard(typeLetter(letters, e.key.toUpperCase()))
      } else if (e.key === 'Backspace') {
        e.preventDefault()
        applyBoard(backspace(letters))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [letters, camera, applyBoard])

  const setAll = (text: string) => {
    const chars = text.toUpperCase().replace(/[^A-Z]/g, '').slice(0, CELLS).split('')
    setLetters([...chars, ...empty()].slice(0, CELLS))
    setUncertain([])
  }

  const onImage = useCallback(async (image: Blob, fallback?: GridSquare) => {
    ocrAbort.current?.abort()
    const abort = new AbortController()
    ocrAbort.current = abort
    setMessage('')
    setOcr({ progress: 0, stage: 'Loading reader…' })
    try {
      const { recognizeBoard } = await import('./ocr')
      const result = await recognizeBoard(image, {
        signal: abort.signal,
        fallback,
        onProgress: (progress, stage) => setOcr({ progress, stage }),
      })
      if (abort.signal.aborted) return
      const flags = result.letters.map((l, i) => !l || result.confidences[i] < LOW_CONFIDENCE)
      setLetters(result.letters)
      setUncertain(flags)
      const unsure = flags.filter(Boolean).length
      if (!result.grid) {
        setMessage(
          fallback
            ? 'Read the letters inside the guide. Check them below.'
            : "Couldn't find the grid clearly. Check the letters below.",
        )
      } else if (unsure) {
        setMessage(`Check the ${unsure} highlighted tile${unsure > 1 ? 's' : ''}, then tap to fix.`)
      }
    } catch (err) {
      if (!abort.signal.aborted) {
        console.error(err)
        setMessage("Couldn't read that image. Try again, or type the letters.")
      }
    } finally {
      if (ocrAbort.current === abort) setOcr(null)
    }
  }, [])

  const closeCamera = useCallback(() => setCamera(false), [])
  const onCapture = useCallback(
    (image: Blob, guide: GridSquare) => {
      setCamera(false)
      onImage(image, guide)
    },
    [onImage],
  )

  const summary = useMemo(() => (words ? summarize(words) : null), [words])
  const path = words?.[selected]?.path ?? []
  const filled = letters.filter(Boolean).length

  return (
    <main className="app">
      <header className="header">
        <h1>Word Hunt Solver</h1>
        <Upload
          onImage={onImage}
          busy={ocr !== null}
          progress={ocr?.progress ?? 0}
          stage={ocr?.stage ?? ''}
          onCamera={cameraSupported() ? () => setCamera(true) : undefined}
        />
      </header>

      <Grid letters={letters} path={path} uncertain={uncertain} onChange={setLetter} onFill={fill} />

      <div className="type-row">
        <input
          className="type-all"
          placeholder="…or type all 25 letters"
          value={letters.join('')}
          onChange={(e) => setAll(e.target.value)}
          autoCapitalize="characters"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          aria-label="Type all 25 letters, row by row"
        />
        {filled > 0 && (
          <button type="button" className="button ghost" onClick={() => setAll('')}>
            Clear
          </button>
        )}
      </div>

      {message && <p className="message">{message}</p>}

      <section className="results" aria-live="polite">
        {dict === 'error' ? (
          <p className="empty">Couldn't load the dictionary. Reload to try again.</p>
        ) : words && summary ? (
          <>
            <p className="summary">
              <strong>{summary.count.toLocaleString()}</strong> words ·{' '}
              <strong>{summary.totalScore.toLocaleString()}</strong> points
            </p>
            <WordList words={words} selected={selected} onSelect={setSelected} />
          </>
        ) : (
          <p className="empty">
            {dict === 'loading'
              ? 'Loading dictionary…'
              : filled === 0
                ? 'Use the camera, upload or paste a screenshot, or just type the letters.'
                : `${CELLS - filled} more letter${CELLS - filled === 1 ? '' : 's'} to go.`}
          </p>
        )}
      </section>
      {camera && (
        <Camera onClose={closeCamera} onCapture={onCapture} />
      )}
    </main>
  )
}
