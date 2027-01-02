/** Only one thing speaks at a time: Voice, or a textbook section being read. */
let stopReading: (() => void) | null = null
const listeners = new Set<() => void>()

/** Lets Voice know that a section has started to be read. */
export function onReadingStarted(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Stops whatever else is speaking or listening. `stop` is called when Voice starts. */
export function startReading(stop: () => void): void {
  // Play after a pause starts the same one again.
  if (stopReading !== stop) voiceStarted()
  listeners.forEach((listener) => listener())
  // Only now: ending Voice above must not stop this.
  stopReading = stop
}

export const isReading = () => stopReading !== null

/** Call when a reading is over. */
export function readingEnded(stop: () => void): void {
  if (stopReading === stop) stopReading = null
}

/** Call when Voice speaks or opens the mic. */
export function voiceStarted(): void {
  const stop = stopReading
  stopReading = null
  stop?.()
}
