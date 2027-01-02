import { http, HttpResponse } from 'msw'
import type { TwoFactorStatus } from '../../types'

export const CODES = [
  '7KQM-4XTP', 'R9WD-HN3C', '2VFJ-8LGY', 'MC6T-PX4R', 'HD3W-9KQN',
  '4YLG-JV7F', 'XT8P-3CMR', 'W5NH-RD9K', 'F7QJ-Y2VL', '9GXC-TM6P',
]

export const SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP'

export const authenticatorSetup = {
  setupId: 'setup-1',
  secret: SECRET,
  uri: `otpauth://totp/NCLEX%20Trainer:a@b.com?secret=${SECRET}&issuer=NCLEX%20Trainer`,
}

export const status = (changes: Partial<TwoFactorStatus> = {}): TwoFactorStatus => ({
  setUp: false, appSetUpAt: null, passkeyReady: false, recoveryCodesLeft: 0, required: true, ...changes,
})

export const refusal = (error: string, message: string, code = 400) =>
  HttpResponse.json({ error, message, requestId: 'r1' }, { status: code })

export const wrongCode = () => refusal('WrongCodeException', "That code isn't right. Check it and try again.")

export const twoFactorStatus = (changes: Partial<TwoFactorStatus> = {}) =>
  http.get('/api/account/two-factor', () => HttpResponse.json(status(changes)))
