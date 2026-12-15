import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { boxToVideo, expandClamped, guideRect, isSteady, normalise } from '../camera/geometry'
import type { Rect, Sample } from '../camera/geometry'
import { detectGrid } from '../ocr/detectGrid'
import type { GridSquare } from '../ocr/detectGrid'

interface CameraProps {
  /** A frame cropped around the guide, and the guide's square inside that crop. */
  onCapture: (image: Blob, guide: GridSquare) => void
  onClose: () => void
}

/** How often the live preview is checked for a grid, and the size it is checked at. */
const SCAN_MS = 320
const SCAN_MAX_DIM = 400
/** Extra frame kept around the guide, so a board slightly outside it is still found. */
const MARGIN = 0.12

type Status =
  | { kind: 'starting' }
  | { kind: 'live'; found: boolean }
  | { kind: 'error'; message: string }

function errorMessage(err: unknown): string {
  const name = err instanceof DOMException ? err.name : ''
  if (name === 'NotAllowedError' || name === 'SecurityError')
    return 'Camera access was blocked. Allow it for this site in your browser settings, then try again.'
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No camera was found on this device.'
  if (name === 'NotReadableError') return 'The camera is being used by another app. Close it and try again.'
  return "Couldn't start the camera."
}

function drawRegion(video: HTMLVideoElement, r: Rect, maxDim: number): HTMLCanvasElement {
  const scale = Math.min(1, maxDim / Math.max(r.w, r.h))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(r.w * scale))
  canvas.height = Math.max(1, Math.round(r.h * scale))
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('Canvas 2D context is not available')
  ctx.drawImage(video, r.x, r.y, r.w, r.h, 0, 0, canvas.width, canvas.height)
  return canvas
}

export function Camera({ onCapture, onClose }: CameraProps) {
  const boxRef = useRef<HTMLDivElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const samples = useRef<(Sample | null)[]>([])
  const captured = useRef(false)
  const [box, setBox] = useState({ w: 0, h: 0 })
  const [status, setStatus] = useState<Status>({ kind: 'starting' })

  // Track the viewport size: the guide, and the crop it maps to, follow it.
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
    let stream: MediaStream | null = null
    let cancelled = false
    navigator.mediaDevices
      .getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
      })
      .then(async (s) => {
        if (cancelled) return s.getTracks().forEach((t) => t.stop())
        stream = s
        const video = videoRef.current
        if (!video) return
        video.srcObject = s
        await video.play()
        if (!cancelled) setStatus({ kind: 'live', found: false })
      })
      .catch((err) => {
        if (!cancelled) setStatus({ kind: 'error', message: errorMessage(err) })
      })
    // Load the letter reader while the user lines up the board.
    import('../ocr').then((m) => m.preloadOcr()).catch(() => undefined)
    document.body.style.overflow = 'hidden'
    return () => {
      cancelled = true
      stream?.getTracks().forEach((t) => t.stop())
      document.body.style.overflow = ''
    }
  }, [])

  const guide = guideRect(box.w, box.h)

  /** The guide in video pixels, plus a margin, and the guide's square inside that crop. */
  const regions = useCallback(() => {
    const video = videoRef.current
    if (!video || !video.videoWidth || !box.w) return null
    const g = guideRect(box.w, box.h)
    const inVideo = boxToVideo(g, box.w, box.h, video.videoWidth, video.videoHeight)
    const crop = expandClamped(inVideo, MARGIN, video.videoWidth, video.videoHeight)
    if (crop.w < 20 || crop.h < 20) return null
    const square: GridSquare = {
      x: Math.round(inVideo.x - crop.x),
      y: Math.round(inVideo.y - crop.y),
      size: Math.round(Math.min(inVideo.w, crop.w, crop.h)),
    }
    return { video, crop, square }
  }, [box.w, box.h])

  const capture = useCallback(() => {
    const r = regions()
    if (!r || captured.current) return
    captured.current = true
    const canvas = drawRegion(r.video, r.crop, Infinity)
    canvas.toBlob((blob) => {
      if (blob) onCapture(blob, r.square)
      else captured.current = false
    }, 'image/png')
  }, [regions, onCapture])

  // Scan the preview for a grid; capture once it has held still for a few scans.
  useEffect(() => {
    if (status.kind !== 'live') return
    const timer = window.setInterval(() => {
      const r = regions()
      if (!r || r.video.readyState < 2 || captured.current) return
      const canvas = drawRegion(r.video, r.crop, SCAN_MAX_DIM)
      const ctx = canvas.getContext('2d', { willReadFrequently: true })!
      const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height)
      const found = detectGrid({ width: canvas.width, height: canvas.height, data })
      const sample = found && normalise(found, canvas.width, canvas.height)
      samples.current = [...samples.current.slice(-5), sample]
      setStatus((s) => (s.kind === 'live' && s.found !== !!sample ? { kind: 'live', found: !!sample } : s))
      if (isSteady(samples.current)) capture()
    }, SCAN_MS)
    return () => window.clearInterval(timer)
  }, [status.kind, regions, capture])

  // Escape closes; Space or Enter captures.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      else if ((e.key === ' ' || e.key === 'Enter') && status.kind === 'live') {
        e.preventDefault()
        capture()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, capture, status.kind])

  const found = status.kind === 'live' && status.found
  const hint =
    status.kind === 'starting'
      ? 'Starting camera…'
      : status.kind === 'error'
        ? status.message
        : found
          ? 'Board found. Hold steady…'
          : 'Fit the board inside the grid'

  return (
    <div className="camera" role="dialog" aria-modal="true" aria-label="Camera">
      <div className="camera-view" ref={boxRef}>
        <video ref={videoRef} className="camera-video" playsInline muted autoPlay />
        {status.kind !== 'error' && box.w > 0 && (
          <div
            className={found ? 'camera-guide found' : 'camera-guide'}
            style={{ left: guide.x, top: guide.y, width: guide.w, height: guide.h }}
            aria-hidden="true"
          >
            {Array.from({ length: 25 }, (_, i) => (
              <span key={i} />
            ))}
          </div>
        )}
      </div>

      <div className="camera-top">
        <button type="button" className="button ghost camera-close" onClick={onClose}>
          Close
        </button>
      </div>

      <div className="camera-bottom">
        <p className="camera-hint" role="status">
          {hint}
        </p>
        {status.kind !== 'error' && (
          <button
            type="button"
            className="camera-shutter"
            onClick={capture}
            disabled={status.kind !== 'live'}
            aria-label="Capture"
          >
            <span>Capture</span>
          </button>
        )}
      </div>
    </div>
  )
}
