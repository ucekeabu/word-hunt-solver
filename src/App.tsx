import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Grid, SIZE } from './components/Grid'
import { Upload } from './components/Upload'
import { WordList } from './components/WordList'
import { createSolver } from './solver/client'
import type { SolverClient } from './solver/client'
import { summarize } from './solver/solve'
import type { FoundWord } from './solver/solve'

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

  const setAll = (text: string) => {
    const chars = text.toUpperCase().replace(/[^A-Z]/g, '').slice(0, CELLS).split('')
    setLetters([...chars, ...empty()].slice(0, CELLS))
    setUncertain([])
  }

  const onImage = useCallback(async (image: Blob) => {
    ocrAbort.current?.abort()
    const abort = new AbortController()
    ocrAbort.current = abort
    setMessage('')
    setOcr({ progress: 0, stage: 'Loading reader…' })
    try {
      const { recognizeBoard } = await import('./ocr')
      const result = await recognizeBoard(image, {
        signal: abort.signal,
        onProgress: (progress, stage) => setOcr({ progress, stage }),
      })
      if (abort.signal.aborted) return
      const flags = result.letters.map((l, i) => !l || result.confidences[i] < LOW_CONFIDENCE)
      setLetters(result.letters)
      setUncertain(flags)
      const unsure = flags.filter(Boolean).length
      if (!result.grid) {
        setMessage("Couldn't find the grid clearly. Check the letters below.")
      } else if (unsure) {
        setMessage(`Check the ${unsure} highlighted tile${unsure > 1 ? 's' : ''}, then tap to fix.`)
      }
    } catch (err) {
      if (!abort.signal.aborted) {
        console.error(err)
        setMessage("Couldn't read that image. Try another screenshot or type the letters.")
      }
    } finally {
      if (ocrAbort.current === abort) setOcr(null)
    }
  }, [])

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
        />
      </header>

      <Grid letters={letters} path={path} uncertain={uncertain} onChange={setLetter} />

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
                ? 'Upload or paste a screenshot, or type the letters.'
                : `${CELLS - filled} more letter${CELLS - filled === 1 ? '' : 's'} to go.`}
          </p>
        )}
      </section>
    </main>
  )
}
