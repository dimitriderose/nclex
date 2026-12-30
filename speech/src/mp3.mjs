import { spawn } from 'node:child_process'

/** Encodes mono float samples with the lame program, which stays a separate process. */
export function encodeMp3(samples, sampleRate, command = 'lame') {
  const pcm = Buffer.alloc(samples.length * 2)
  samples.forEach((sample, i) => pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, sample)) * 32767), i * 2))
  return new Promise((resolve, reject) => {
    const lame = spawn(command, [
      '--quiet', '-r', '-s', String(sampleRate / 1000), '--bitwidth', '16', '--signed', '--little-endian',
      '-m', 'm', '-b', '48', '-', '-',
    ], { stdio: ['pipe', 'pipe', 'ignore'] })
    const chunks = []
    lame.on('error', reject)
    // A failed encoder closes its input; the exit code reports it.
    lame.stdin.on('error', () => {})
    lame.stdout.on('data', (chunk) => chunks.push(chunk))
    lame.on('close', (code) => (code === 0 ? resolve(Buffer.concat(chunks)) : reject(new Error(`lame exited ${code}`))))
    lame.stdin.end(pcm)
  })
}
