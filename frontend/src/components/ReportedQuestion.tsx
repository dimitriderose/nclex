import { NCJMM_STEPS } from '../types/content'

// questionData is untrusted JSON from students, so every field is checked before rendering.
const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const text = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '')

const SHOWN = ['stem', 'prompt', 'scenario', 'rationale', 'ncjmmStep']

export function ReportedQuestion({ data, label = 'View question' }: { data: unknown; label?: string }) {
  const q = isRecord(data) ? data : {}
  const answer = isRecord(q.correctAnswer) ? q.correctAnswer : {}
  const correctIds = Array.isArray(answer.correctOptionIds) ? answer.correctOptionIds.map(text) : []
  const options = Array.isArray(q.options) ? q.options.filter(isRecord) : []
  const calculation = isRecord(q.calculation) ? q.calculation : null
  const rest = options.length || calculation
    ? []
    : Object.entries(q).filter(([key]) => !SHOWN.includes(key))
  const stem = text(q.stem)
  const scenario = text(q.scenario)
  const rationale = text(q.rationale)
  const step = text(q.ncjmmStep)

  return (
    <details className="reported-question">
      <summary>{label}</summary>
      <p><strong>Stem:</strong> {stem || 'Not provided'}</p>
      {scenario && <p><strong>Scenario:</strong> {scenario}</p>}
      {options.length > 0 && (
        <ul>
          {options.map((option, i) => {
            const id = text(option.id)
            const correct = option.isCorrect === true || (id !== '' && correctIds.includes(id))
            return (
              <li key={i}>
                {id && `${id}. `}{text(option.text)}
                {correct && <strong> {'\u2713'} Correct</strong>}
              </li>
            )
          })}
        </ul>
      )}
      {calculation && (
        <p>
          <strong>Correct answer:</strong> {text(calculation.correctAnswer)} {text(calculation.unit)}
          <br />
          <strong>Formula:</strong> {text(calculation.formula)}
        </p>
      )}
      {rest.length > 0 && <pre>{JSON.stringify(Object.fromEntries(rest), null, 2)}</pre>}
      {rationale && <p><strong>Rationale:</strong> {rationale}</p>}
      {step && <p><strong>NCJMM step:</strong> {NCJMM_STEPS.find((s) => s.key === step)?.label ?? step}</p>}
    </details>
  )
}
