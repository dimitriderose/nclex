/** A short, soft tone. Silent where Web Audio is missing or refused. */
let context: AudioContext | undefined

/** Shared with the natural voice, so that one tap unlocks both. */
export function audioContext(): AudioContext {
  context ??= new AudioContext()
  return context
}

/**
 * For iOS, where the silent switch mutes Web Audio unless the page says it is playing something.
 * Other browsers have no audio session.
 */
export function setAudioSession(type: 'auto' | 'playback' | 'play-and-record'): void {
  try {
    const { audioSession } = navigator as Navigator & { audioSession?: { type: string } }
    if (audioSession) audioSession.type = type
  } catch {
    // Left as it was.
  }
}

/** Call from a tap: some browsers keep audio off until then. */
export function unlockBeep(): void {
  try {
    void audioContext().resume().catch(() => {})
  } catch {
    // No sound here.
  }
}

export function beep(): void {
  try {
    const ctx = audioContext()
    const tone = ctx.createOscillator()
    const volume = ctx.createGain()
    tone.frequency.value = 660
    volume.gain.value = 0.05
    tone.connect(volume)
    volume.connect(ctx.destination)
    tone.start()
    tone.stop(ctx.currentTime + 0.15)
  } catch {
    // No sound here.
  }
}
