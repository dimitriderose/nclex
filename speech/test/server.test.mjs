import assert from 'node:assert/strict'
import { once } from 'node:events'
import { afterEach, test } from 'node:test'
import { encodeMp3 } from '../src/mp3.mjs'
import { createSpeechServer, MAX_TEXT, MAX_WAITING } from '../src/server.mjs'

let server

async function start(speak) {
  server = createSpeechServer(() => speak)
  server.listen(0)
  await once(server, 'listening')
  return `http://127.0.0.1:${server.address().port}`
}

afterEach(() => {
  server.closeAllConnections()
  server.close()
})

const post = (base, body, options) =>
  fetch(`${base}/speak`, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), ...options })

/** A synthesiser that waits to be released. */
function held() {
  const calls = []
  const speak = (text) => new Promise((resolve) => calls.push({ text, release: () => resolve(Buffer.from(text)) }))
  return { calls, speak }
}

const until = async (condition) => {
  while (!condition()) await new Promise((resolve) => setTimeout(resolve, 5))
}

test('returns MP3 bytes in the voice asked for, heart by default', async () => {
  const asked = []
  const base = await start(async (text, voice) => {
    asked.push([text, voice])
    return Buffer.from('mp3')
  })
  const response = await post(base, { text: 'Hello.' })
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('content-type'), 'audio/mpeg')
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.equal(await response.text(), 'mp3')
  await post(base, { text: 'Hi.', voice: 'michael' })
  assert.deepEqual(asked, [['Hello.', 'heart'], ['Hi.', 'michael']])
})

test('refuses what it should not say', async () => {
  const base = await start(async () => Buffer.from('mp3'))
  const bad = ['nonsense', {}, { text: '  ' }, { text: 1 }, { text: 'a'.repeat(MAX_TEXT + 1) },
    { text: 'Hi.', voice: 'other' }, `{"text":"${'a'.repeat(10_000)}"}`]
  for (const body of bad) assert.equal((await post(base, body)).status, 400)
  assert.equal((await post(base, { text: 'a'.repeat(MAX_TEXT) })).status, 200)
  assert.equal((await fetch(`${base}/other`)).status, 404)
})

test('is unavailable while the model loads', async () => {
  const base = await start(null)
  assert.equal((await fetch(`${base}/health`)).status, 503)
  assert.equal((await post(base, { text: 'Hi.' })).status, 503)
})

test('lists its voices once ready', async () => {
  const base = await start(async () => Buffer.from(''))
  assert.deepEqual(await (await fetch(`${base}/health`)).json(), { status: 'ok', voices: ['heart', 'bella', 'emma', 'michael'] })
})

test('says one thing at a time and turns away a long queue', async () => {
  const { calls, speak } = held()
  const base = await start(speak)
  const first = post(base, { text: 'first' })
  await until(() => calls.length === 1)
  const queued = Array.from({ length: MAX_WAITING }, (_, i) => post(base, { text: `n${i}` }))
  await new Promise((resolve) => setTimeout(resolve, 200))
  assert.equal(calls.length, 1)
  assert.equal((await post(base, { text: 'one too many' })).status, 503)
  for (let i = 0; i <= MAX_WAITING; i++) {
    await until(() => calls.length === i + 1)
    calls[i].release()
  }
  for (const response of await Promise.all([first, ...queued])) assert.equal(response.status, 200)
})

test('drops queued work whose client has gone', async () => {
  const { calls, speak } = held()
  const base = await start(speak)
  const first = post(base, { text: 'first' })
  await until(() => calls.length === 1)
  const controller = new AbortController()
  const gone = post(base, { text: 'gone' }, { signal: controller.signal }).catch((err) => err.name)
  const last = post(base, { text: 'last' })
  await new Promise((resolve) => setTimeout(resolve, 100))
  controller.abort()
  assert.equal(await gone, 'AbortError')
  await new Promise((resolve) => setTimeout(resolve, 100))
  calls[0].release()
  await until(() => calls.length === 2)
  assert.equal(calls[1].text, 'last')
  calls[1].release()
  assert.equal((await last).status, 200)
  await first
})

test('skips queued work whose caller has stopped waiting', async () => {
  const { calls, speak } = held()
  const base = await start(speak)
  const first = post(base, { text: 'first' })
  await until(() => calls.length === 1)
  const late = post(base, { text: 'late' }, { headers: { 'X-Deadline-Ms': '50' } })
  const last = post(base, { text: 'last' }, { headers: { 'X-Deadline-Ms': '60000' } })
  await new Promise((resolve) => setTimeout(resolve, 150))
  calls[0].release()
  assert.equal((await late).status, 503)
  await until(() => calls.length === 2)
  assert.equal(calls[1].text, 'last')
  calls[1].release()
  assert.equal((await last).status, 200)
  await first
})

test('reports a failure without logging the text, and carries on', async (t) => {
  const logged = t.mock.method(console, 'error', () => {})
  let fail = true
  const base = await start(async (text) => {
    if (fail) throw new Error(`could not say ${text}`)
    return Buffer.from('mp3')
  })
  assert.equal((await post(base, { text: 'secret' })).status, 500)
  assert.ok(!JSON.stringify(logged.mock.calls.map((call) => call.arguments)).includes('secret'))
  fail = false
  assert.equal((await post(base, { text: 'again' })).status, 200)
})

test('reports a missing or failing encoder', async () => {
  await assert.rejects(encodeMp3(new Float32Array(10), 24000, 'no-such-encoder'))
  await assert.rejects(encodeMp3(new Float32Array(10), 24000, 'false'), /exited 1/)
})
