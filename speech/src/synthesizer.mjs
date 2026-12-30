import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createPhonemizer } from './phonemes.mjs'
import { splitTokens, toTokens } from './tokens.mjs'
import { VOICES } from './voices.mjs'

// Turns off the Microsoft telemetry the runtime sends by default. Must be set before it loads.
process.env.ORT_DISABLE_TELEMETRY = '1'
const { default: ort } = await import('onnxruntime-node')

export const SAMPLE_RATE = 24000
const STYLE_SIZE = 256
const STYLE_BYTES = 510 * STYLE_SIZE * 4

/** The data of a .npy voice file: the floats after its header. */
async function loadStyles(path) {
  const file = await readFile(path)
  return new Float32Array(Uint8Array.from(file.subarray(file.length - STYLE_BYTES)).buffer)
}

/**
 * Returns (text, voice id, stop) → mono float samples; stop() true gives up between pieces. Its
 * `prepare(voice id)` loads ahead what the voice's accent needs.
 */
export async function createSynthesizer({ modelDir, threads }) {
  const session = await ort.InferenceSession.create(join(modelDir, 'kokoro-v1.0.int8.onnx'), {
    intraOpNumThreads: threads,
    // Keeps less memory when every text has a different length.
    enableMemPattern: false,
    // Idle threads would otherwise spin, taking CPU from whatever else runs here.
    extra: { session: { intra_op: { allow_spinning: '0' } } },
  })
  const styles = new Map(await Promise.all(
    VOICES.map(async ({ id, file }) => [id, await loadStyles(join(modelDir, `${file}.npy`))])
  ))
  const phonemizer = await createPhonemizer()

  const run = async (tokens, style) => {
    const padded = BigInt64Array.from([0, ...tokens, 0], (id) => BigInt(id))
    const row = style.slice(tokens.length * STYLE_SIZE, (tokens.length + 1) * STYLE_SIZE)
    const output = await session.run({
      tokens: new ort.Tensor('int64', padded, [1, padded.length]),
      style: new ort.Tensor('float32', row, [1, STYLE_SIZE]),
      speed: new ort.Tensor('float32', Float32Array.of(1), [1]),
    })
    return output[session.outputNames[0]].data
  }

  const prepare = (voice) => phonemizer(VOICES.find(({ id }) => id === voice).accent)
  const synthesize = async (text, voice, stop = () => false) => {
    const phonemize = await prepare(voice)
    const audio = []
    for (const piece of splitTokens(toTokens(phonemize(text)))) {
      if (stop()) break
      audio.push(await run(piece, styles.get(voice)))
    }
    const samples = new Float32Array(audio.reduce((total, part) => total + part.length, 0))
    let offset = 0
    for (const part of audio) {
      samples.set(part, offset)
      offset += part.length
    }
    return samples
  }
  return Object.assign(synthesize, { prepare })
}
