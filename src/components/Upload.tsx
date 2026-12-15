import { useEffect, useRef, useState } from 'react'
import type { DragEvent } from 'react'

interface UploadProps {
  onImage: (image: Blob) => void
  busy: boolean
  progress: number
  stage: string
  /** Shown as a "Camera" button when set. */
  onCamera?: () => void
}

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

export function Upload({ onImage, busy, progress, stage, onCamera }: UploadProps) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)

  // Paste a screenshot anywhere on the page.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const item = [...(e.clipboardData?.items ?? [])].find((it) => it.type.startsWith('image/'))
      const file = item?.getAsFile()
      if (file) {
        e.preventDefault()
        onImage(file)
      }
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [onImage])

  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setDragging(false)
    const file = [...e.dataTransfer.files].find((f) => f.type.startsWith('image/'))
    if (file) onImage(file)
  }

  return (
    <div
      className={dragging ? 'upload dragging' : 'upload'}
      onDragOver={(e) => {
        e.preventDefault()
        setDragging(true)
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
    >
      <button
        type="button"
        className="button primary"
        onClick={() => fileRef.current?.click()}
        disabled={busy}
      >
        {busy ? 'Reading…' : 'Upload screenshot'}
      </button>
      {onCamera && (
        <button type="button" className="button primary" onClick={onCamera} disabled={busy}>
          Camera
        </button>
      )}
      <span className="hint">or paste with {isMac ? '⌘' : 'Ctrl'}+V</span>
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) onImage(file)
          e.target.value = ''
        }}
      />
      {busy && (
        <div className="progress" role="progressbar" aria-valuenow={Math.round(progress * 100)}>
          <div className="progress-bar" style={{ width: `${Math.round(progress * 100)}%` }} />
          <span className="progress-label">{stage}</span>
        </div>
      )}
    </div>
  )
}
