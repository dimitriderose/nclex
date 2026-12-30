import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'

const synthesizer = new URL('../src/synthesizer.mjs', import.meta.url).href

test('the model runtime sends no telemetry', async (t) => {
  const home = await mkdtemp(join(tmpdir(), 'speech-home-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const script = `
    import assert from 'node:assert/strict'
    import { createSynthesizer } from '${synthesizer}'
    await assert.rejects(createSynthesizer({ modelDir: 'no-such-model', threads: 1 }), /no-such-model/)
  `
  // A clean environment: CI variables or ORT_DISABLE_TELEMETRY would turn telemetry off by themselves.
  await promisify(execFile)(process.execPath, ['--input-type=module', '-e', script], {
    env: { PATH: process.env.PATH, HOME: home },
  })
  assert.deepEqual(await readdir(home), [])
})
