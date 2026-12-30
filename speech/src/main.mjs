import { availableParallelism } from 'node:os'
import { encodeMp3 } from './mp3.mjs'
import { createSpeechServer } from './server.mjs'
import { createSynthesizer, SAMPLE_RATE } from './synthesizer.mjs'

let speak = null
const port = Number(process.env.PORT || 8090)
createSpeechServer(() => speak).listen(port, () => console.log(`speech: listening on ${port}`))
// As the container's first process, Node would otherwise ignore this.
process.on('SIGTERM', () => process.exit(0))

const synthesize = await createSynthesizer({
  modelDir: process.env.MODEL_DIR || new URL('../model', import.meta.url).pathname,
  threads: Number(process.env.SPEECH_THREADS) || Math.min(4, availableParallelism()),
})
speak = async (text, voice, stop) => encodeMp3(await synthesize(text, voice, stop), SAMPLE_RATE)
console.log('speech: ready')
// Loading British pronunciations on Emma's first sentence would make it too late for the app.
synthesize.prepare('emma').catch((err) => console.error(`British voice not loaded: ${err?.name}`))
