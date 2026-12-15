import { useEffect, useRef } from 'react'
import type { KeyboardEvent } from 'react'
import type { FoundWord } from '../solver/solve'

interface WordListProps {
  words: FoundWord[]
  selected: number
  onSelect: (index: number) => void
  /** Words already played on this board: shown dimmed. */
  used: Set<string>
  /** "Didn't count": hide this word now and on future boards. */
  onReject: (word: string) => void
}

export function WordList({ words, selected, onSelect, used, onReject }: WordListProps) {
  const listRef = useRef<HTMLOListElement>(null)

  useEffect(() => {
    const item = listRef.current?.children[selected] as HTMLElement | undefined
    item?.scrollIntoView({ block: 'nearest' })
  }, [selected, words])

  if (!words.length) return <p className="empty">No words on this board.</p>

  // With the list focused (after clicking a word), X marks the selected word as not counted.
  const onKeyDown = (e: KeyboardEvent<HTMLOListElement>) => {
    if ((e.key === 'x' || e.key === 'X') && words[selected] && !e.metaKey && !e.ctrlKey) {
      e.preventDefault()
      onReject(words[selected].word)
    }
  }

  return (
    <ol
      className="words"
      ref={listRef}
      role="listbox"
      tabIndex={0}
      aria-label="Words found. X marks the selected word as not counted."
      onKeyDown={onKeyDown}
    >
      {words.map((w, i) => {
        const cls = ['word', i === selected && 'selected', used.has(w.word) && 'used'].filter(Boolean).join(' ')
        return (
          <li
            key={w.word}
            role="option"
            aria-selected={i === selected}
            className={cls}
            onClick={() => {
              onSelect(i)
              listRef.current?.focus({ preventScroll: true })
            }}
          >
            <span className="word-text">{w.word}</span>
            <span className="word-time" title="Estimated swipe time">
              {w.time.toFixed(1)}s
            </span>
            <span className="word-points">{w.score.toLocaleString()}</span>
            <button
              type="button"
              className="reject"
              title="Didn't count (X): hide this word from now on"
              aria-label={`${w.word} didn't count`}
              onClick={(e) => {
                e.stopPropagation()
                onReject(w.word)
              }}
            >
              ✕
            </button>
          </li>
        )
      })}
    </ol>
  )
}
