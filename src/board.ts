/** Pure helpers for editing an N x N board (row-major, '' = empty). Sizes come from the array. */

/** "QU" tiles are shown as "Qu". */
export const showTile = (letter: string) => (letter === 'QU' ? 'Qu' : letter)

export const lettersOf = (text: string): string[] => text.toUpperCase().replace(/[^A-Z]/g, '').split('')

/** Write `chars` into consecutive tiles starting at `start`; extra chars are dropped. */
export function fillFrom(letters: string[], start: number, chars: string[]): string[] {
  const next = [...letters]
  for (let k = 0; k < chars.length && start + k < next.length; k++) next[start + k] = chars[k]
  return next
}

/**
 * Type one letter without a focused tile: it goes in the first empty tile.
 * On a full board, typing starts a fresh board.
 */
export function typeLetter(letters: string[], ch: string): string[] {
  const at = letters.findIndex((l) => !l)
  if (at === -1) return fillFrom(letters.map(() => ''), 0, [ch])
  return fillFrom(letters, at, [ch])
}

/** Clear the last filled tile. */
export function backspace(letters: string[]): string[] {
  const at = letters.findLastIndex((l) => l)
  return at === -1 ? letters : fillFrom(letters, at, [''])
}

/**
 * The letter a user meant to type into a one-letter tile, from the input's new value.
 * `inserted` is InputEvent.data when the browser gives it. Without it (or when the
 * old letter wasn't replaced, e.g. iOS put the caret before it), drop the old letter.
 */
export function typedLetter(value: string, previous: string, inserted?: string | null): string {
  const fromEvent = lettersOf(inserted ?? '')
  if (fromEvent.length) return fromEvent[fromEvent.length - 1]
  const chars = lettersOf(value)
  if (chars.length > 1 && previous) {
    const k = chars.indexOf(previous)
    if (k !== -1) chars.splice(k, 1)
  }
  return chars[chars.length - 1] ?? ''
}
