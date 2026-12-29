/** A short, soft tone. Silent where Web Audio is missing or refused. */
let context: AudioContext | undefined

function audio(): AudioContext {
  context ??= new AudioContext()
  return context
}

/** Call from a tap: some browsers keep audio off until then. */
export function unlockBeep(): void {
  try {
    void audio().resume().catch(() => {})
  } catch {
    // No sound here.
  }
}

export function beep(): void {
  try {
    const ctx = audio()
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
