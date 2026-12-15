import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { backspace, fillFrom, typeLetter } from './board'
import { DEFAULT_SIZE, SIZES, isBoardSize, sizeOf } from './boardSize'
import type { BoardSize } from './boardSize'
import { cameraSupported } from './camera/support'
import { Camera } from './components/Camera'
import type { CameraCapture } from './components/Camera'
import { Grid } from './components/Grid'
import { PlayMode } from './components/PlayMode'
import type { TileReview } from './components/Grid'
import { Upload } from './components/Upload'
import { WordList } from './components/WordList'
import type { BoardReading, OcrOptions } from './ocr'
import type { GridSquare, RgbaImage } from './ocr/detectGrid'
import { TemplateStore } from './ocr/templates'
import type { KeyValueStore } from './ocr/templates'
import { RejectedWords } from './rejected'
import { createSolver } from './solver/client'
import type { SolverClient } from './solver/client'
import { rankWords } from './solver/rank'
import type { RankMode } from './solver/rank'
import type { FoundWord } from './solver/solve'

const empty = (size: number) => Array<string>(size * size).fill('')
const sizeOfBoard = (letters: string[]) => Math.round(Math.sqrt(letters.length)) as BoardSize
/** `chars` laid out row by row on an empty size x size board (extra letters are dropped). */
const layout = (chars: string[], size: number) => fillFrom(empty(size), 0, chars)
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
/** Words the game didn't accept; hidden on every board. */
const rejected = new RejectedWords(storage())

const RANK_KEY = 'whs.rank'
const initialRank = (): RankMode => (storage()?.getItem(RANK_KEY) === 'big' ? 'big' : 'fast')

const SIZE_KEY = 'whs.size'
const savedSize = (): BoardSize => {
  const n = Number(storage()?.getItem(SIZE_KEY))
  return isBoardSize(n) ? n : DEFAULT_SIZE
}
const saveSize = (size: BoardSize) => {
  try {
    storage()?.setItem(SIZE_KEY, String(size))
  } catch {
    // not saved; fine
  }
}

/** The images behind the last OCR read, so it can be read again at another size. */
interface OcrSource {
  frames: RgbaImage[]
  guide?: GridSquare
  fromCamera: boolean
}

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
  // Optional ?board=ABCD... (16 or 25 letters, row by row) to prefill or share a board.
  // Its length picks the size; otherwise the last size used.
  const [letters, setLetters] = useState<string[]>(() => {
    const param = new URLSearchParams(location.search).get('board') ?? ''
    const chars = param.toUpperCase().replace(/[^A-Z]/g, '').split('')
    return layout(chars, sizeOf(chars.length) ?? savedSize())
  })
  const size = sizeOfBoard(letters)
  const cells = letters.length
  const [review, setReview] = useState<(TileReview | null)[]>([])
  // Results are tagged with the board they belong to, so stale ones are never shown.
  const [result, setResult] = useState<{ board: string; words: FoundWord[] } | null>(null)
  const [selected, setSelected] = useState(0)
  const [dict, setDict] = useState<DictState>('loading')
  const [ocr, setOcr] = useState<{ progress: number; stage: string } | null>(null)
  const [message, setMessage] = useState('')
  const [camera, setCamera] = useState(false)
  const [learned, setLearned] = useState(templates.count)
  const [rank, setRankState] = useState<RankMode>(initialRank)
  const [rejectedWords, setRejectedWords] = useState<string[]>(() => rejected.list())
  const rejectedCount = rejectedWords.length
  // Words played on the current board, in order (Play mode). Reset when the board changes.
  const [played, setPlayed] = useState<{ board: string; words: string[] }>({ board: '', words: [] })
  const [play, setPlay] = useState(false)
  const solveId = useRef(0)
  const ocrAbort = useRef<AbortController | null>(null)
  const session = useRef<OcrSession | null>(null)
  const ocrSource = useRef<OcrSource | null>(null)
  const boardKey = letters.join(',')
  const words = result && result.board === boardKey ? result.words : null

  // Ranked, without words the game rejected before.
  const visible = useMemo(() => {
    if (!words) return null
    const hidden = new Set(rejectedWords)
    return rankWords(
      words.filter((w) => !hidden.has(w.word)),
      rank,
    )
  }, [words, rank, rejectedWords])
  const usedWords = useMemo(() => (played.board === boardKey ? played.words : []), [played, boardKey])
  const used = useMemo(() => new Set(usedWords), [usedWords])
  const queue = useMemo(() => visible?.filter((w) => !used.has(w.word)) ?? [], [visible, used])
  const maxPoints = useMemo(() => visible?.reduce((t, w) => t + w.score, 0) ?? 0, [visible])
  const usedPoints = useMemo(
    () => visible?.reduce((t, w) => t + (used.has(w.word) ? w.score : 0), 0) ?? 0,
    [visible, used],
  )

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
      const words = visible
      if (!words?.length || camera || play || e.target instanceof HTMLInputElement) return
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
  }, [visible, camera, play])

  // Keep the selection inside the list as words are hidden.
  const selectedIndex = visible?.length ? Math.min(selected, visible.length - 1) : 0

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
  // order, and the board solves itself once full. Backspace removes the last letter.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target
      if (camera || play || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement) return
      if (t instanceof Element && t.closest('.words')) return // keys in the word list are for the list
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
  }, [letters, camera, play, applyBoard])

  const setAll = (text: string) => {
    setLetters(layout(text.toUpperCase().replace(/[^A-Z]/g, '').split(''), size))
    setReview([])
    session.current = null
  }

  /**
   * Read `source` and put the result on the board. The board takes the size found in
   * the images; with `force`, only that size is looked for (the user's override).
   */
  const runOcr = useCallback(
    async (
      source: OcrSource | (() => Promise<OcrSource>),
      assume: BoardSize,
      force = false,
      /** The board's size before this read, to say so when it changes. */
      previous: BoardSize = assume,
    ) => {
      ocrAbort.current?.abort()
      const abort = new AbortController()
      ocrAbort.current = abort
      setMessage('')
      setOcr({ progress: 0, stage: 'Loading reader…' })
      let fromCamera = false
      try {
        const m = await import('./ocr')
        const src = typeof source === 'function' ? await source() : source
        fromCamera = src.fromCamera
        const options: OcrOptions = {
          signal: abort.signal,
          templates,
          size: assume,
          forceSize: force,
          fallback: src.guide,
          onProgress: (progress, stage) => setOcr({ progress, stage }),
        }
        const reading: BoardReading = await m.recognizeImages(src.frames, options)
        if (abort.signal.aborted) return
        ocrSource.current = src
        const flags = reading.cells.map((c) => (c.flag ? { flag: c.flag, alt: c.alt } : null))
        const found = reading.size as BoardSize
        saveSize(found)
        setLetters(reading.letters)
        setReview(flags)
        session.current = { letters: reading.letters, samples: reading.samples, saved: new Map() }
        const switched =
          reading.detected && !force && found !== previous
            ? `Found a ${found}×${found} board. If it's really ${previous}×${previous}, tap ${previous}×${previous} above. `
            : ''
        setMessage(switched + reviewMessage(flags, reading.detected, fromCamera))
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
      runOcr(
        async () => ({ frames: [await (await import('./ocr')).decodeImage(image)], fromCamera: false }),
        size,
      ),
    [runOcr, size],
  )

  const closeCamera = useCallback(() => setCamera(false), [])
  const onCapture = useCallback(
    ({ frames, guide, size: seen, forced }: CameraCapture) => {
      setCamera(false)
      void runOcr({ frames, guide, fromCamera: true }, seen, forced, size)
    },
    [runOcr, size],
  )

  /**
   * The size toggle. Right after a read, it re-reads the same images at the chosen
   * size (the user overriding what was detected). Otherwise it re-lays out the letters
   * typed so far on the new board.
   */
  const chooseSize = (next: BoardSize) => {
    saveSize(next)
    if (next === size) return
    const source = ocrSource.current
    if (source && session.current && !ocr) {
      void runOcr(source, next, true)
      return
    }
    ocrSource.current = null
    session.current = null
    setReview([])
    setMessage('')
    setLetters(layout(letters.filter(Boolean), next))
  }

  const forget = () => {
    templates.clear()
    session.current?.saved.clear()
    setLearned(0)
  }

  const setRank = (mode: RankMode) => {
    setRankState(mode)
    setSelected(0)
    try {
      storage()?.setItem(RANK_KEY, mode)
    } catch {
      // not saved; fine
    }
  }

  const reject = useCallback((word: string) => {
    rejected.add(word)
    setRejectedWords(rejected.list())
  }, [])

  const restoreRejected = () => {
    rejected.clear()
    setRejectedWords([])
  }

  // Play mode: the current word is the first unplayed one in ranking order.
  const current = queue[0] ?? null
  const playNext = useCallback(() => {
    if (!current) return
    setPlayed({ board: boardKey, words: [...usedWords, current.word] })
  }, [current, boardKey, usedWords])
  const playBack = useCallback(() => {
    if (usedWords.length) setPlayed({ board: boardKey, words: usedWords.slice(0, -1) })
  }, [boardKey, usedWords])
  const playReject = useCallback(() => {
    if (current) reject(current.word)
  }, [current, reject])
  const exitPlay = useCallback(() => setPlay(false), [])
  const restartPlay = useCallback(() => setPlayed({ board: boardKey, words: [] }), [boardKey])

  const path = visible?.[selectedIndex]?.path ?? []
  const filled = letters.filter(Boolean).length

  if (play && visible) {
    return (
      <PlayMode
        letters={letters}
        current={current}
        left={queue.length}
        usedPoints={usedPoints}
        maxPoints={maxPoints}
        canGoBack={usedWords.length > 0}
        onNext={playNext}
        onBack={playBack}
        onReject={playReject}
        onRestart={restartPlay}
        onExit={exitPlay}
      />
    )
  }

  return (
    <main className="app">
      <header className="header">
        <div className="title-row">
          <h1>Word Hunt Solver</h1>
          <div className="segmented size-toggle" role="radiogroup" aria-label="Board size">
            {SIZES.map((n) => (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={size === n}
                className={size === n ? 'on' : undefined}
                onClick={() => chooseSize(n)}
                disabled={ocr !== null}
              >
                {n}×{n}
              </button>
            ))}
          </div>
        </div>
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
          placeholder={`…or type all ${cells} letters`}
          value={letters.join('')}
          onChange={(e) => setAll(e.target.value)}
          autoCapitalize="characters"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          aria-label={`Type all ${cells} letters, row by row`}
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
        ) : visible ? (
          <>
            <div className="results-bar">
              <p className="summary">
                <strong>{visible.length.toLocaleString()}</strong> words ·{' '}
                <strong>{maxPoints.toLocaleString()}</strong> points
                {usedPoints > 0 && <> · played {usedPoints.toLocaleString()}</>}
              </p>
              <div className="segmented" role="radiogroup" aria-label="Rank words by">
                {(
                  [
                    ['fast', 'Fastest points'],
                    ['big', 'Biggest words'],
                  ] as const
                ).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    role="radio"
                    aria-checked={rank === mode}
                    className={rank === mode ? 'on' : undefined}
                    onClick={() => setRank(mode)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {visible.length > 0 && (
                <button type="button" className="button primary play-start" onClick={() => setPlay(true)}>
                  ▶ Play
                </button>
              )}
            </div>
            <WordList
              words={visible}
              selected={selectedIndex}
              onSelect={setSelected}
              used={used}
              onReject={reject}
            />
          </>
        ) : (
          <p className="empty">
            {dict === 'loading'
              ? 'Loading dictionary…'
              : filled === 0
                ? 'Use the camera, upload or paste a screenshot, or just type the letters.'
                : `${cells - filled} more letter${cells - filled === 1 ? '' : 's'} to go.`}
          </p>
        )}
      </section>

      {rejectedCount > 0 && (
        <p className="learned">
          Hiding {rejectedCount} word{rejectedCount > 1 ? 's' : ''} that didn't count.{' '}
          <button type="button" className="link" onClick={restoreRejected}>
            Show them again
          </button>
        </p>
      )}

      {learned > 0 && (
        <p className="learned">
          Learned {learned} letter sample{learned > 1 ? 's' : ''} from your fixes.{' '}
          <button type="button" className="link" onClick={forget}>
            Forget them
          </button>
        </p>
      )}

      {camera && <Camera size={size} onClose={closeCamera} onCapture={onCapture} />}
    </main>
  )
}
