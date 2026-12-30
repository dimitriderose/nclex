import { createServer } from 'node:http'
import { VOICES } from './voices.mjs'

export const MAX_TEXT = 500
export const MAX_WAITING = 8
const MAX_BODY = 8192
/** How many milliseconds the caller will wait, so that work it has given up on is not done. */
const DEADLINE_HEADER = 'x-deadline-ms'

function reply(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(body))
}

async function readRequest(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > MAX_BODY) return null
    chunks.push(chunk)
  }
  try {
    const { text, voice = VOICES[0].id } = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    const valid = typeof text === 'string' && text.trim() && text.length <= MAX_TEXT
      && VOICES.some(({ id }) => id === voice)
    return valid ? { text, voice } : null
  } catch {
    return null
  }
}

/**
 * `speak` is (text, voice, stop) → MP3 bytes, or null while the model is loading. What is sent
 * here holds student data, so nothing of it is ever logged.
 */
export function createSpeechServer(getSpeak) {
  // Settles when the last queued synthesis has; only one runs at a time.
  let queue = Promise.resolve()
  let waiting = 0

  return createServer(async (req, res) => {
    const patience = Number(req.headers[DEADLINE_HEADER])
    const deadline = patience > 0 ? Date.now() + patience : Infinity
    if (req.method === 'GET' && req.url === '/health') {
      if (!getSpeak()) return reply(res, 503, { status: 'loading' })
      return reply(res, 200, { status: 'ok', voices: VOICES.map(({ id }) => id) })
    }
    if (req.method !== 'POST' || req.url !== '/speak') return reply(res, 404, { error: 'not found' })

    const request = await readRequest(req).catch(() => null)
    if (!request) return reply(res, 400, { error: 'bad request' })
    const speak = getSpeak()
    if (!speak || waiting >= MAX_WAITING) return reply(res, 503, { error: 'busy' })

    const gone = () => res.destroyed
    waiting++
    queue = queue.then(async () => {
      waiting--
      if (gone()) return
      if (Date.now() >= deadline) return reply(res, 503, { error: 'busy' })
      try {
        const audio = await speak(request.text, request.voice, gone)
        if (gone()) return
        res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Content-Length': audio.length, 'Cache-Control': 'no-store' })
        res.end(audio)
      } catch (err) {
        // The message could quote the text.
        console.error(`synthesis failed: ${err?.name} ${err?.code ?? ''}`)
        if (!gone()) reply(res, 500, { error: 'synthesis failed' })
      }
    })
  })
}
