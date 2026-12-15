import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { boxToVideo, guideRect, quadSteady, videoToBox, visibleRegion } from '../camera/geometry'
import type { Rect } from '../camera/geometry'
import { SIZES } from '../boardSize'
import type { BoardSize } from '../boardSize'
import { detectBoard } from '../ocr/detectBoard'
import type { GridSquare } from '../ocr/detectGrid'
import type { Point } from '../ocr/homography'

/** What the camera hands over: frames, where to read if no board is found, and the size. */
export interface CameraCapture {
  /** A burst of frames of the board (un-mirrored, the visible part of the video). */
  frames: ImageData[]
  /** The guide, in those frames' coordinates. */
  guide: GridSquare
  /** The size seen on the board (or chosen by the user, or the app's current size). */
  size: BoardSize
  /** True when the user picked the size: read only that size, whatever the tile layout says. */
  forced: boolean
}

interface CameraProps {
  /** The app's current board size: assumed if the board is never found. */
  size: BoardSize
  onCapture: (capture: CameraCapture) => void
  onClose: () => void
}

/** How often the preview is scanned for the board, and at what size. */
const SCAN_MS = 250
const SCAN_MAX_DIM = 480
/** Frames read per capture, how far apart, and their maximum size. */
const BURST = 6
const BURST_GAP_MS = 150
const FRAME_MAX_DIM = 1280

type Phase = 'starting' | 'live' | 'reading' | 'error'

function errorMessage(err: unknown): string {
  const name = err instanceof DOMException ? err.name : ''
  if (name === 'NotAllowedError' || name === 'SecurityError')
    return 'Camera access was blocked. Allow it for this site in your browser settings, then try again.'
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No camera was found on this device.'
  if (name === 'NotReadableError') return 'The camera is being used by another app. Close it and try again.'
  return "Couldn't start the camera."
}

/** The visible part of the current video frame, scaled so its longest side is at most maxDim. */
function grab(video: HTMLVideoElement, region: Rect, maxDim: number): { image: ImageData; scale: number } {
  const scale = Math.min(1, maxDim / Math.max(region.w, region.h))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(region.w * scale))
  canvas.height = Math.max(1, Math.round(region.h * scale))
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('Canvas 2D context is not available')
  ctx.drawImage(video, region.x, region.y, region.w, region.h, 0, 0, canvas.width, canvas.height)
  return { image: ctx.getImageData(0, 0, canvas.width, canvas.height), scale }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export function Camera({ size: appSize, onCapture, onClose }: CameraProps) {
  const rootRef = useRef<HTMLDivElement>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const history = useRef<(Point[] | null)[]>([])
  const phaseRef = useRef<Phase>('starting')
  const alive = useRef(true)
  const [phase, setPhaseState] = useState<Phase>('starting')
  const [error, setError] = useState('')
  const [mirrored, setMirrored] = useState(false)
  const [box, setBox] = useState({ w: 0, h: 0 })
  const [outline, setOutline] = useState<{ points: Point[]; locked: boolean; n: number } | null>(null)
  // null = detect the size from the tile layout; otherwise the user's override.
  const [forced, setForced] = useState<BoardSize | null>(null)
  const seen = useRef<BoardSize | null>(null)
  const [shots, setShots] = useState(0)
  const [fullscreen, setFullscreen] = useState(false)
  const canFullscreen = typeof document !== 'undefined' && !!document.fullscreenEnabled

  const setPhase = (p: Phase) => {
    phaseRef.current = p
    setPhaseState(p)
  }

  // Track the view's size: the guide and the scanned region follow it.
  useLayoutEffect(() => {
    const el = boxRef.current
    if (!el) return
    const update = () => setBox({ w: el.clientWidth, h: el.clientHeight })
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Start the camera (back camera on phones, the webcam on laptops); stop it on close.
  useEffect(() => {
    alive.current = true
    let stream: MediaStream | null = null
    navigator.mediaDevices
      .getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
      })
      .then(async (s) => {
        if (!alive.current) return s.getTracks().forEach((t) => t.stop())
        stream = s
        // Mirror a selfie / laptop webcam so moving the phone feels natural.
        const facing = s.getVideoTracks()[0]?.getSettings().facingMode
        const touch = window.matchMedia('(pointer: coarse)').matches
        setMirrored(facing === 'user' || (!facing && !touch))
        const video = videoRef.current
        if (!video) return
        video.srcObject = s
        await video.play()
        if (alive.current) setPhase('live')
      })
      .catch((err) => {
        if (!alive.current) return
        setError(errorMessage(err))
        setPhase('error')
      })
    // Load the letter reader while the user lines up the board.
    import('../ocr').then((m) => m.preloadOcr()).catch(() => undefined)
    document.body.style.overflow = 'hidden'
    const root = rootRef.current
    return () => {
      alive.current = false
      stream?.getTracks().forEach((t) => t.stop())
      document.body.style.overflow = ''
      if (root && document.fullscreenElement === root) document.exitFullscreen().catch(() => undefined)
    }
  }, [])

  useEffect(() => {
    const onChange = () => setFullscreen(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', onChange)
    return () => document.removeEventListener('fullscreenchange', onChange)
  }, [])

  const toggleFullscreen = () => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined)
    else rootRef.current?.requestFullscreen().catch(() => undefined)
  }

  /** The visible region of the video, or null before the video has a size. */
  const region = useCallback((): { video: HTMLVideoElement; rect: Rect } | null => {
    const video = videoRef.current
    if (!video || !video.videoWidth || !box.w || video.readyState < 2) return null
    return { video, rect: visibleRegion(box.w, box.h, video.videoWidth, video.videoHeight) }
  }, [box.w, box.h])

  /** Grab a burst of frames and hand them over with the guide as a fallback board. */
  const capture = useCallback(async () => {
    const r = region()
    if (!r || phaseRef.current !== 'live') return
    setPhase('reading')
    const frames: ImageData[] = []
    let scale = 1
    for (let k = 0; k < BURST; k++) {
      if (!alive.current) return
      const shot = grab(r.video, r.rect, FRAME_MAX_DIM)
      frames.push(shot.image)
      scale = shot.scale
      setShots(k + 1)
      if (k < BURST - 1) await sleep(BURST_GAP_MS)
    }
    if (!alive.current) return
    const g = boxToVideo(guideRect(box.w, box.h), box.w, box.h, r.video.videoWidth, r.video.videoHeight)
    onCapture({
      frames,
      guide: { x: (g.x - r.rect.x) * scale, y: (g.y - r.rect.y) * scale, size: Math.min(g.w, g.h) * scale },
      size: forced ?? seen.current ?? appSize,
      forced: forced !== null,
    })
  }, [region, box.w, box.h, onCapture, forced, appSize])

  // Scan the preview for the board; once it holds still, capture.
  useEffect(() => {
    if (phase !== 'live') return
    const timer = window.setInterval(() => {
      const r = region()
      if (!r || phaseRef.current !== 'live') return
      const { image, scale } = grab(r.video, r.rect, SCAN_MAX_DIM)
      const found = detectBoard(image, forced ? { sizes: [forced], allowLarger: true } : {})
      // A change of size between scans is a different board: start the steadiness count again.
      if (found && found.n !== seen.current) history.current = []
      history.current = [...history.current.slice(-5), found ? found.corners : null]
      if (!found) {
        setOutline(null)
        return
      }
      seen.current = found.n as BoardSize
      const locked = quadSteady(history.current, image.width, image.height)
      const points = found.corners.map((c) =>
        videoToBox(
          { x: r.rect.x + c.x / scale, y: r.rect.y + c.y / scale },
          box.w,
          box.h,
          r.video.videoWidth,
          r.video.videoHeight,
          mirrored,
        ),
      )
      setOutline({ points, locked, n: found.n })
      if (locked) void capture()
    }, SCAN_MS)
    return () => window.clearInterval(timer)
  }, [phase, region, capture, box.w, box.h, mirrored, forced])

  const chooseSize = (choice: BoardSize | null) => {
    setForced(choice)
    seen.current = null
    history.current = []
    setOutline(null)
  }

  // Escape closes; Space or Enter captures.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      else if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault()
        void capture()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, capture])

  const guide = guideRect(box.w, box.h)
  const locked = phase === 'reading' || !!outline?.locked
  const hint =
    phase === 'starting'
      ? 'Starting camera…'
      : phase === 'error'
        ? error
        : phase === 'reading'
          ? `Hold still… ${shots} of ${BURST}`
          : outline
            ? `${outline.n}×${outline.n} board found. Hold steady…`
            : 'Point the camera at the board. It can be anywhere in view.'
  // The guide's faint tile lines: the size being looked for, else the app's.
  const guideN = outline?.n ?? forced ?? appSize

  return (
    <div className="camera" ref={rootRef} role="dialog" aria-modal="true" aria-label="Camera">
      <div className="camera-view" ref={boxRef}>
        <video
          ref={videoRef}
          className={mirrored ? 'camera-video mirrored' : 'camera-video'}
          playsInline
          muted
          autoPlay
        />
        {phase !== 'error' && box.w > 0 && (
          <div
            className="camera-guide"
            style={
              { left: guide.x, top: guide.y, width: guide.w, height: guide.h, '--n': guideN } as CSSProperties
            }
            aria-hidden="true"
          />
        )}
        {outline && phase !== 'error' && (
          <svg className="camera-outline" width={box.w} height={box.h} aria-hidden="true">
            <polygon
              className={locked ? 'locked' : undefined}
              points={outline.points.map((p) => `${p.x},${p.y}`).join(' ')}
            />
          </svg>
        )}
      </div>

      <div className="camera-top">
        <button type="button" className="button ghost camera-chip" onClick={onClose}>
          Close
        </button>
        <div className="segmented camera-sizes" role="radiogroup" aria-label="Board size">
          {([null, ...SIZES] as const).map((n) => (
            <button
              key={n ?? 'auto'}
              type="button"
              role="radio"
              aria-checked={forced === n}
              className={forced === n ? 'on' : undefined}
              onClick={() => chooseSize(n)}
            >
              {n ? `${n}×${n}` : 'Auto'}
            </button>
          ))}
        </div>
        {canFullscreen && (
          <button type="button" className="button ghost camera-chip" onClick={toggleFullscreen}>
            {fullscreen ? 'Exit full screen' : 'Full screen'}
          </button>
        )}
      </div>

      <div className="camera-bottom">
        <p className="camera-hint" role="status">
          {hint}
        </p>
        {phase !== 'error' && (
          <button
            type="button"
            className="camera-shutter"
            onClick={() => void capture()}
            disabled={phase !== 'live'}
          >
            {phase === 'reading' ? 'Capturing…' : 'Capture'}
          </button>
        )}
      </div>
    </div>
  )
}
