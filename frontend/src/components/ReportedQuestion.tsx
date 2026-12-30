import { NCJMM_STEPS } from '../types/content'

// questionData is untrusted JSON from students, so every field is checked before rendering.
const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const text = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '')

const SHOWN = ['stem', 'prompt', 'scenario', 'rationale', 'ncjmmStep']

interface Props {
  data: unknown
  /** Says which version this is, when two are shown. */
  label?: string
  /** A case study is long, so only how it opens shows until asked for. */
  caseStudy?: boolean
}

export function ReportedQuestion({ data, label, caseStudy = false }: Props) {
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

  const question = (
    <>
      <p className="rq-stem">{stem || 'Question text not provided'}</p>
      {!caseStudy && scenario && <p><strong>Scenario:</strong> {scenario}</p>}
      {options.length > 0 && (
        <ul className="rq-options">
          {options.map((option, i) => {
            const id = text(option.id)
            const correct = option.isCorrect === true || (id !== '' && correctIds.includes(id))
            return (
              <li key={i} className={correct ? 'correct' : undefined}>
                <span className="rq-id">{id}</span>
                <span className="rq-text">{text(option.text)}</span>
                {correct && <span className="rq-mark">{'\u2713'} Marked correct</span>}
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
      {rationale && <p className="rq-why"><strong>Why:</strong> {rationale}</p>}
      {step && <p className="rq-step">{NCJMM_STEPS.find((s) => s.key === step)?.label ?? step}</p>}
    </>
  )

  return (
    <div className="reported-question">
      {label && <h3>{label}</h3>}
      {caseStudy ? (
        <div className="rq-case">
          <span>Case study</span>
          <p className="rq-stem">{scenario || stem || 'Question text not provided'}</p>
          <details>
            <summary>Show the whole case</summary>
            {question}
          </details>
        </div>
      ) : question}
    </div>
  )
}
