import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import type { BankQuestion, QuestionCorrection } from '../types/admin'

interface Props {
  question: BankQuestion
  // Resolves to why the save failed, or ''.
  onSave: (correction: QuestionCorrection) => Promise<string>
  onClose: () => void
}

export function CorrectQuestionDialog({ question, onSave, onClose }: Props) {
  const multiple = question.type === 'sata'
  const dosage = question.type === 'dosage'
  const [stem, setStem] = useState(question.stem)
  const [options, setOptions] = useState(() => {
    // Radios can't show two marks, so a row with the wrong number starts unmarked.
    const unmark = !multiple && question.options.filter((o) => o.isCorrect).length !== 1
    return question.options.map((o) => (unmark ? { ...o, isCorrect: false } : o))
  })
  const [rationale, setRationale] = useState(question.rationale)
  const [formula, setFormula] = useState(question.calculation?.formula ?? '')
  const [answer, setAnswer] = useState(String(question.calculation?.correctAnswer ?? ''))
  const [unit, setUnit] = useState(question.calculation?.unit ?? '')
  const [tolerance, setTolerance] = useState(String(question.calculation?.tolerance ?? ''))
  const [notes, setNotes] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const dialogRef = useRef<HTMLDialogElement>(null)
  const inFlight = useRef(false)
  const id = useId()

  useEffect(() => { dialogRef.current?.showModal() }, [])

  const setText = (index: number, text: string) =>
    setOptions((all) => all.map((o, i) => (i === index ? { ...o, text } : o)))

  const mark = (index: number, checked: boolean) =>
    setOptions((all) => all.map((o, i) => {
      if (i === index) return { ...o, isCorrect: checked }
      return multiple ? o : { ...o, isCorrect: false }
    }))

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (inFlight.current) return
    inFlight.current = true
    setSaving(true)
    setError('')
    const failure = await onSave({
      stem,
      options,
      rationale,
      calculation: dosage
        ? { formula, correctAnswer: Number(answer), unit, tolerance: tolerance === '' ? null : Number(tolerance) }
        : null,
      // As opened, so a save over someone else's correction keeps being refused.
      correctedAt: question.correctedAt,
      reviewNotes: notes.trim() || undefined,
    })
    inFlight.current = false
    setSaving(false)
    if (failure) setError(failure)
    else dialogRef.current?.close()
  }

  return (
    <dialog
      ref={dialogRef}
      className="correct-dialog"
      aria-labelledby={`${id}-title`}
      onClose={onClose}
      // Escape must not hide the dialog before we know whether the save failed.
      onCancel={(e) => {
        if (inFlight.current) e.preventDefault()
      }}
    >
      <form onSubmit={handleSubmit}>
        <h3 id={`${id}-title`}>Correct this question</h3>
        <label>
          Question
          <textarea value={stem} onChange={(e) => setStem(e.target.value)} rows={4} required />
        </label>
        {options.map((option, i) => (
          <fieldset key={option.id}>
            <legend>Option {option.id}</legend>
            <label>
              Text of option {option.id}
              <textarea value={option.text} onChange={(e) => setText(i, e.target.value)} rows={3} required />
            </label>
            <label className="correct-mark">
              <input
                type={multiple ? 'checkbox' : 'radio'}
                name={`${id}-correct`}
                checked={option.isCorrect}
                onChange={(e) => mark(i, e.target.checked)}
                required={!multiple && !dosage}
              />
              Option {option.id} is correct
            </label>
          </fieldset>
        ))}
        <label>
          Rationale
          <textarea value={rationale} onChange={(e) => setRationale(e.target.value)} rows={4} required />
        </label>
        {dosage && (
          <>
            <label>
              Formula
              <textarea value={formula} onChange={(e) => setFormula(e.target.value)} rows={2} />
            </label>
            <label>
              Correct answer
              <input type="number" step="any" value={answer} onChange={(e) => setAnswer(e.target.value)} required />
            </label>
            <label>
              Unit
              <input type="text" value={unit} onChange={(e) => setUnit(e.target.value)} required />
            </label>
            <label>
              Tolerance (blank uses 0.1)
              <input
                type="number"
                step="any"
                value={tolerance}
                onChange={(e) => setTolerance(e.target.value)}
                // HTML has no "greater than" limit.
                ref={(el) => el?.setCustomValidity(tolerance !== '' && Number(tolerance) <= 0 ? 'Enter a number above 0, or leave blank' : '')}
              />
            </label>
          </>
        )}
        <label>
          Review notes (optional)
          <textarea value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} rows={2} />
        </label>
        <p>Students will get this version. Copies already saved for offline practice can last up to a day.</p>
        {error && <p className="correct-error" role="alert">{error}</p>}
        <div className="correct-dialog-actions">
          <button type="button" className="adm-btn" onClick={() => dialogRef.current?.close()} disabled={saving}>Cancel</button>
          <button type="submit" className="adm-btn filled" disabled={saving}>{saving ? 'Saving...' : 'Save and use'}</button>
        </div>
      </form>
    </dialog>
  )
}
