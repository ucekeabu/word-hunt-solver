import { useEffect, useRef } from 'react'
import type { FoundWord } from '../solver/solve'

interface WordListProps {
  words: FoundWord[]
  selected: number
  onSelect: (index: number) => void
}

export function WordList({ words, selected, onSelect }: WordListProps) {
  const listRef = useRef<HTMLOListElement>(null)

  useEffect(() => {
    const item = listRef.current?.children[selected] as HTMLElement | undefined
    item?.scrollIntoView({ block: 'nearest' })
  }, [selected, words])

  if (!words.length) return <p className="empty">No words on this board.</p>

  return (
    <ol className="words" ref={listRef} role="listbox" aria-label="Words found">
      {words.map((w, i) => (
        <li
          key={w.word}
          role="option"
          aria-selected={i === selected}
          className={i === selected ? 'word selected' : 'word'}
          onClick={() => onSelect(i)}
        >
          <span className="word-text">{w.word}</span>
          <span className="word-points">{w.score.toLocaleString()}</span>
        </li>
      ))}
    </ol>
  )
}
