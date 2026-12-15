import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { backspace, fillFrom, typeLetter } from './board'
import { cameraSupported } from './camera/support'
import { Camera } from './components/Camera'
import { Grid, SIZE } from './components/Grid'
import type { TileReview } from './components/Grid'
import { Upload } from './components/Upload'
import { WordList } from './components/WordList'
import type { Board } from './ocr/detectBoard'
import type { BoardReading, OcrOptions } from './ocr'
import { TemplateStore } from './ocr/templates'
import type { KeyValueStore } from './ocr/templates'
import { createSolver } from './solver/client'
import type { SolverClient } from './solver/client'
import { summarize } from './solver/solve'
import type { FoundWord } from './solver/solve'

const CELLS = SIZE * SIZE
const empty = () => Array<string>(CELLS).fill('')
const isFull = (letters: string[]) => letters.every((l) => /^(?:[A-Z]|QU)$/.test(l))

let solver: SolverClient | null = null
const getSolver = () => (solver ??= createSolver())

/** localStorage if it works here (not in some private modes), else none. */
function storage(): KeyValueStore | null {
  try {
    localStorage.setItem('whs.probe', '1')
    localStorage.removeItem('whs.probe')
    return localStorage
  } catch {
    return null
  }
}

/** Letters learned from the user's corrections, shared by every read. */
const templates = new TemplateStore(storage())

/** The last OCR read, so a tile the user fixes can be learned from. */
interface OcrSession {
  letters: string[]
  samples: (Uint8Array | null)[]
  /** Sample id saved for each corrected tile, so a re-correction replaces it. */
  saved: Map<number, string>
}

type DictState = 'loading' | 'ready' | 'error'

function reviewMessage(review: (TileReview | null)[], detected: boolean, fromCamera: boolean): string {
  const low = review.filter((r) => r?.flag === 'low').length
  const disagree = review.filter((r) => r?.flag === 'disagree').length
  const n = low + disagree
  const lost = detected
    ? ''
    : fromCamera
      ? "Couldn't find the board, so I read the area inside the guide. "
      : "Couldn't find the grid clearly. "
  if (!n) return lost ? `${lost}Check the letters below.` : ''
  const legend =
    low && disagree
      ? ' (orange: unsure, purple: the frames disagreed)'
      : disagree
        ? ' (purple: the frames disagreed)'
        : ''
  return `${lost}Check the ${n} highlighted tile${n > 1 ? 's' : ''}${legend}. Tap one and type to fix it; fixes teach the reader.`
}

export default function App() {
  // Optional ?board=ABCDE... (25 letters, row by row) to prefill or share a board.
  const [letters, setLetters] = useState<string[]>(() => {
    const param = new URLSearchParams(location.search).get('board') ?? ''
    const chars = param.toUpperCase().replace(/[^A-Z]/g, '').slice(0, CELLS).split('')
    return [...chars, ...empty()].slice(0, CELLS)
  })
  const [review, setReview] = useState<(TileReview | null)[]>([])
  // Results are tagged with the board they belong to, so stale ones are never shown.
  const [result, setResult] = useState<{ board: string; words: FoundWord[] } | null>(null)
  const [selected, setSelected] = useState(0)
  const [dict, setDict] = useState<DictState>('loading')
  const [ocr, setOcr] = useState<{ progress: number; stage: string } | null>(null)
  const [message, setMessage] = useState('')
  const [camera, setCamera] = useState(false)
  const [learned, setLearned] = useState(templates.count)
  const solveId = useRef(0)
  const ocrAbort = useRef<AbortController | null>(null)
  const session = useRef<OcrSession | null>(null)
  const boardKey = letters.join(',')
  const words = result && result.board === boardKey ? result.words : null

  useEffect(() => {
    getSolver().ready.then(
      () => setDict('ready'),
      () => setDict('error'),
    )
  }, [])

  // Solve automatically whenever the board is complete.
  useEffect(() => {
    if (!isFull(letters)) return
    const board = letters.join(',')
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
      if (!words?.length || camera || e.target instanceof HTMLInputElement) return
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
  }, [words, camera])

  /** A tile the user fixed after OCR: save its glyph under the right letter. */
  const learn = useCallback((index: number, letter: string) => {
    const s = session.current
    const sample = s?.samples[index]
    if (!s || !sample || !letter) return
    const previous = s.saved.get(index)
    if (previous) {
      templates.remove(previous)
      s.saved.delete(index)
    }
    if (letter !== s.letters[index]) s.saved.set(index, templates.add(letter, sample))
    setLearned(templates.count)
  }, [])

  // Typing into a tile.
  const setLetter = useCallback(
    (index: number, letter: string) => {
      setLetters((prev) => prev.map((l, i) => (i === index ? letter : l)))
      setReview((prev) => prev.map((r, i) => (i === index ? null : r)))
      learn(index, letter)
    },
    [learn],
  )

  /** Replace the board, clearing review flags on every tile that changed. */
  const applyBoard = useCallback(
    (next: string[]) => {
      const changed = next.filter((l, i) => l !== letters[i]).length
      if (changed > 1) session.current = null // a new board, not a correction
      setReview((flags) => flags.map((r, i) => (next[i] === letters[i] ? r : null)))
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
    setReview([])
    session.current = null
  }

  /** Run an OCR job and put its result on the board. */
  const runOcr = useCallback(
    async (job: (o: OcrOptions) => Promise<BoardReading>, fromCamera: boolean) => {
      ocrAbort.current?.abort()
      const abort = new AbortController()
      ocrAbort.current = abort
      setMessage('')
      setOcr({ progress: 0, stage: 'Loading reader…' })
      try {
        const reading = await job({
          signal: abort.signal,
          templates,
          onProgress: (progress, stage) => setOcr({ progress, stage }),
        })
        if (abort.signal.aborted) return
        const flags = reading.cells.map((c) => (c.flag ? { flag: c.flag, alt: c.alt } : null))
        setLetters(reading.letters)
        setReview(flags)
        session.current = { letters: reading.letters, samples: reading.samples, saved: new Map() }
        setMessage(reviewMessage(flags, reading.detected, fromCamera))
      } catch (err) {
        if (!abort.signal.aborted) {
          console.error(err)
          setMessage("Couldn't read that image. Try again, or type the letters.")
        }
      } finally {
        if (ocrAbort.current === abort) setOcr(null)
      }
    },
    [],
  )

  const onImage = useCallback(
    (image: Blob) =>
      runOcr(async (o) => (await import('./ocr')).recognizeBoard(image, o), false),
    [runOcr],
  )

  const closeCamera = useCallback(() => setCamera(false), [])
  const onCapture = useCallback(
    (frames: ImageData[], fallback: Board) => {
      setCamera(false)
      void runOcr(async (o) => (await import('./ocr')).recognizeImages(frames, { ...o, fallback }), true)
    },
    [runOcr],
  )

  const forget = () => {
    templates.clear()
    session.current?.saved.clear()
    setLearned(0)
  }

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

      <Grid letters={letters} path={path} review={review} onChange={setLetter} onFill={fill} />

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

      {learned > 0 && (
        <p className="learned">
          Learned {learned} letter sample{learned > 1 ? 's' : ''} from your fixes.{' '}
          <button type="button" className="link" onClick={forget}>
            Forget them
          </button>
        </p>
      )}

      {camera && <Camera onClose={closeCamera} onCapture={onCapture} />}
    </main>
  )
}
