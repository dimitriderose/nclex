import { useRef } from 'react'

/** The code as it is sent: authenticator apps show it with a space in the middle. */
export const codeDigits = (value: string) => value.replace(/\s/g, '')

export const isWholeCode = (value: string) => /^\d{6}$/.test(codeDigits(value))

export const CODE_NEEDED = 'Enter the 6-digit code.'

/** The authenticator app's code. With `onComplete`, calls it by itself once all six digits are in. */
export function CodeField({ value, onChange, onComplete }: {
  value: string
  onChange: (value: string) => void
  onComplete?: (code: string) => void
}) {
  // So that a code is not sent by itself twice.
  const completed = useRef('')

  return (
    <label className="acct-field">
      Code
      <input
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        className="code-input"
        value={value}
        onChange={(e) => {
          const next = e.target.value
          onChange(next)
          const code = codeDigits(next)
          if (!onComplete || !isWholeCode(code) || code === completed.current) return
          completed.current = code
          onComplete(code)
        }}
        autoFocus
      />
    </label>
  )
}
