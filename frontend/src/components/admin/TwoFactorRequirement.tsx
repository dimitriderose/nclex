import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { adminApi } from '../../services/admin-api'
import { api } from '../../services/api'
import { logger } from '../../services/logger'
import { messageOf } from '../../services/sign-in-problems'
import { ConfirmSecondStep } from '../ConfirmSecondStep'
import { ConfirmDialog } from './ConfirmDialog'
import type { SecondStepProof, TwoFactorStatus } from '../../types'

const OWN_FIRST = 'Set up two-factor sign-in for your own account first.'

/** Whether everyone must have two-factor sign-in, or each person decides. */
export function TwoFactorRequirement() {
  const [required, setRequired] = useState<boolean | null>(null)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')
  const [askingOn, setAskingOn] = useState(false)
  // The admin's own setup, which says how they can confirm turning it off.
  const [own, setOwn] = useState<TwoFactorStatus | null>(null)
  const id = useId()

  const load = useCallback(async () => {
    setError('')
    try {
      setRequired((await adminApi.getTwoFactorRequirement()).required)
    } catch (err) {
      logger.error('Failed to load the two-factor setting', { error: String(err) })
      setError("Couldn't load this setting.")
    }
  }, [])

  useEffect(() => { load() }, [load])

  const change = async (next: boolean, proof?: SecondStepProof) => {
    setDone('')
    await adminApi.setTwoFactorRequired(next, proof)
    setRequired(next)
    setDone(next ? 'Everyone now has to use it.' : 'It is now optional.')
    // Asked again: an admin without it is refused now, which brings up the setup screen.
    await load()
  }

  const turnOn = async () => {
    setError('')
    try {
      await change(true)
    } catch (err) {
      setError(messageOf(err))
    }
  }

  const handleSwitch = async () => {
    setError('')
    setDone('')
    if (!required) {
      setAskingOn(true)
      return
    }
    try {
      const status = await api.getTwoFactor()
      if (status.setUp) setOwn(status)
      else setError(OWN_FIRST)
    } catch (err) {
      setError(messageOf(err))
    }
  }

  return (
    <section className="adm-card signup-card" aria-labelledby={id}>
      <h2 id={id}>Two-factor sign-in</h2>
      {required !== null && (
        <>
          <button type="button" role="switch" aria-checked={required} className="adm-switch" onClick={handleSwitch}>
            <span className="adm-switch-track" aria-hidden="true" />
            Require it for everyone
          </button>
          <p className="signup-help">
            {required
              ? "Everyone sets up two-factor sign-in and can't turn it off."
              : 'Each person decides in Settings. Anyone who has it set up keeps it until they turn it off.'}
          </p>
        </>
      )}
      {error && (
        <p className="admin-error" role="alert">
          {error}{' '}
          {required === null && <button type="button" className="adm-btn" onClick={load}>Try again</button>}
        </p>
      )}
      <p className="signup-done" role="status">{done}</p>
      {askingOn && (
        <ConfirmDialog
          title="Require two-factor sign-in?"
          confirmLabel="Require it"
          onConfirm={turnOn}
          onClose={() => setAskingOn(false)}
        >
          People who haven't set it up will have to do it before they can carry on.
        </ConfirmDialog>
      )}
      {own && <OptionalDialog own={own} onConfirm={(proof) => change(false, proof)} onClose={() => setOwn(null)} />}
    </section>
  )
}

function OptionalDialog({ own, onConfirm, onClose }: {
  own: TwoFactorStatus
  onConfirm: (proof: SecondStepProof) => Promise<void>
  onClose: () => void
}) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const id = useId()
  useEffect(() => { dialogRef.current?.showModal() }, [])
  const close = () => dialogRef.current?.close()

  return (
    <dialog
      ref={dialogRef}
      className="correct-dialog confirm-dialog"
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-body`}
      onClose={onClose}
    >
      <h3 id={`${id}-title`}>Make two-factor sign-in optional?</h3>
      <p id={`${id}-body`}>
        Each person can then turn it off for themselves. Confirm it's you with your second step.
      </p>
      <ConfirmSecondStep
        app={!!own.appSetUpAt}
        passkey={own.passkeyReady}
        submit="Make it optional"
        onConfirm={async (proof) => {
          await onConfirm(proof)
          close()
        }}
        onCancel={close}
      />
    </dialog>
  )
}
