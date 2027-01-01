import { useEffect, useId, useRef } from 'react'
import { createPortal } from 'react-dom'
import { confirmChoice, confirmDosage, spokenVerdict } from '../../services/question-speech'
import type { GeneratedQuestion } from '../../types/content'
import type { AnswerResult } from '../QuestionCard'
import { QUESTION_GRADES } from './grades'
import { Icon } from './icons'
import type { Message } from './suggestions'
import { useModal } from './useModal'
import './HandsFreeView.css'

interface Props {
  /** Null while the next one loads. */
  question: GeneratedQuestion | null
  questionNumber?: number
  result: AnswerResult | null
  /** What is chosen on the card. */
  picked: { ids: string[]; dosage: string }
  status: 'Listening' | 'Speaking' | 'Thinking' | 'Your turn'
  heard: string
  /** "Wait" was tapped with words still to send. */
  waiting: boolean
  lastMessage?: Message
  loadError?: string
  notice: string | null
  canListen: boolean
  onPick: (id: string) => void
  onDosage: (value: string) => void
  onSubmit: () => void
  onTalk: () => void
  onStopSpeaking: () => void
  onRepeat: () => void
  onRetry: (failed: Message) => void
  onReadQuestion?: () => void
  onWait: () => void
  onNext?: () => void
  /** On Review, where `onNext` after an answer means it was missed. */
  inReview?: boolean
  /** On Review, once answered: grades the question, which brings the next. */
  onGrade?: (grade: number) => void
  onExit: () => void
}

/** The line under the status: what was heard, or what Voice is asking. */
function saidLine({ question, result, picked, heard, lastMessage, status }: Props): string {
  if (heard) return `“${heard}”`
  if (!lastMessage) return ''
  if (lastMessage.role === 'user') return result && status !== 'Thinking' ? '' : `“${lastMessage.content}”`
  if (!question || result) return lastMessage.content
  if (picked.ids.length > 0 && lastMessage.content === confirmChoice(question, picked.ids)) {
    return `You chose ${picked.ids.join(', ')}. Say “yes” to submit, or ${question.type === 'sata' ? 'add another' : 'say another'} letter.`
  }
  if (picked.dosage && lastMessage.content === confirmDosage(question, picked.dosage)) {
    return `You answered ${`${picked.dosage} ${question.calculation?.unit ?? ''}`.trim()}. Say “yes” to submit, or say another number.`
  }
  return lastMessage.content
}

/** Hands-free practice, over the whole screen. The card stays mounted behind it: Voice acts on it. */
export function HandsFreeView(props: Props) {
  const {
    question, questionNumber, result, picked, status, heard, waiting, loadError, notice, canListen,
    onPick, onDosage, onSubmit, onTalk, onStopSpeaking, onRepeat, onWait, onNext, onGrade, onExit, inReview,
    onRetry, onReadQuestion, lastMessage,
  } = props
  const viewRef = useRef<HTMLDivElement>(null)
  const resultRef = useRef<HTMLDivElement>(null)
  const titleId = useId()
  useModal(viewRef, true, onExit)

  useEffect(() => {
    if (result) resultRef.current?.scrollIntoView?.({ block: 'start' })
    else if (viewRef.current) viewRef.current.scrollTop = 0
  }, [question, result])

  const title = [questionNumber && `Question ${questionNumber}`, question?.topic].filter(Boolean).join(', ')
  const said = saidLine(props)
  const dosage = question?.type === 'dosage'
  const unit = question?.calculation?.unit
  const hasAnswer = dosage ? !!picked.dosage : picked.ids.length > 0

  /** After submitting only: nothing about the right answer is shown before. */
  const mark = (option: { id: string; isCorrect: boolean }) => {
    const chosen = (result ? result.selectedIds : picked.ids).includes(option.id)
    if (!result) return { state: chosen ? 'chosen' : '', label: '' }
    if (option.isCorrect) return { state: 'right', label: chosen ? 'You picked' : 'Right answer' }
    return chosen ? { state: 'wrong', label: 'Wrong pick' } : { state: '', label: '' }
  }

  return createPortal(
    <div ref={viewRef} className="hf" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
      {/* "answered" makes room for the explanation. */}
      <div className={`hf-inner${result ? ' answered' : ''}`}>
        <div className="hf-header">
          <h2 id={titleId}>{title || 'Hands-free practice'}</h2>
          <button type="button" className="hf-btn hf-exit" onClick={onExit}>Exit</button>
        </div>

        <div className="hf-body">
          {!question && <p className="hf-stem">{loadError ?? 'Loading the next question...'}</p>}
          {!question && loadError && onNext && (
            <button type="button" className="hf-btn" onClick={onNext}>Try again</button>
          )}
          {question && (
            <>
              <p className="hf-stem">{question.stem}</p>
              {question.type === 'sata' && <p className="hf-hint">Select all that apply.</p>}
              {!dosage && (
                <ul className="hf-options">
                  {(question.options ?? []).map((option) => {
                    const { state, label } = mark(option)
                    return (
                      <li key={option.id}>
                        <button
                          type="button"
                          className={`hf-option ${state}`}
                          aria-pressed={result ? undefined : state === 'chosen'}
                          disabled={!!result}
                          onClick={() => onPick(option.id)}
                        >
                          <span className="hf-letter">{option.id}</span>
                          <span className="hf-text">{option.text}</span>
                          {label && <span className="hf-mark">{label}</span>}
                        </button>
                      </li>
                    )
                  })}
                </ul>
              )}
              {dosage && (
                <>
                  {question.calculation && <p className="hf-hint">Formula: {question.calculation.formula}</p>}
                  <label className="hf-dosage">
                    <span>Your answer</span>
                    <input
                      type="number"
                      step="any"
                      value={result ? result.dosageAnswer ?? '' : picked.dosage}
                      disabled={!!result}
                      onChange={(e) => onDosage(e.target.value)}
                    />
                    {unit && <span>{unit}</span>}
                  </label>
                </>
              )}
              {!result && hasAnswer && (
                <button type="button" className="hf-btn hf-primary" onClick={onSubmit}>Submit answer</button>
              )}
              {result && (
                <div ref={resultRef} className="hf-result">
                  <h3>{spokenVerdict(question, result).replace(/\.$/, '')}</h3>
                  {dosage && question.calculation && (
                    <p>Correct answer: {question.calculation.correctAnswer} {question.calculation.unit}</p>
                  )}
                  <p>{question.rationale}</p>
                </div>
              )}
              {result && !onNext && !onGrade && <p className="hf-hint">Exit to grade yourself and move on.</p>}
            </>
          )}
        </div>

        <div className="hf-foot">
          <p className="hf-status" role="status">{question || loadError ? status : 'Loading'}</p>
          {(status === 'Listening' || status === 'Speaking') && (
            <div className="hf-wave" aria-hidden="true">
              {[18, 34, 52, 28, 60, 40, 22, 46, 30, 16].map((height, i) => (
                <span key={i} style={{ height, animationDelay: `${i * -0.13}s` }} />
              ))}
            </div>
          )}
          {said && <p className="hf-said">{said}</p>}
          {heard && status === 'Listening' && <p className="hf-hint">{waiting ? 'OK. Take your time.' : 'Sends when you pause.'}</p>}
          {notice && <p className="hf-said hf-problem" role="alert">{notice}</p>}
          {!canListen && <p className="hf-said">This browser can't listen. Tap an answer instead.</p>}
          {status === 'Your turn' && canListen && (
            <button type="button" className="hf-btn hf-primary" onClick={onTalk}>
              <Icon name="mic" size={22} />
              Tap to talk
            </button>
          )}
          {result && onNext && inReview && <p className="hf-said">We'll bring this back soon.</p>}
          {result && onNext && (
            <button type="button" className="hf-btn hf-primary" onClick={onNext}>{inReview ? 'Next' : 'Next question'}</button>
          )}
          {result && onGrade && (
            <div className="hf-grades" role="group" aria-label="How well did you know this?">
              <p aria-hidden="true">How well did you know this?</p>
              {QUESTION_GRADES.map(({ label, value }) => (
                <button key={label} type="button" className="hf-btn" onClick={() => onGrade(value)}>
                  {label}
                </button>
              ))}
            </div>
          )}
          {lastMessage?.failed && !heard && status !== 'Thinking' && (
            <div className="hf-row">
              {onReadQuestion && <button type="button" className="hf-btn" onClick={onReadQuestion}>Read question</button>}
              <button type="button" className="hf-btn" onClick={() => onRetry(lastMessage)}>Try again</button>
            </div>
          )}
          <div className="hf-row">
            {status === 'Speaking' && (
              <button type="button" className="hf-btn" onClick={onStopSpeaking}>
                <Icon name="stop" />
                Stop speaking
              </button>
            )}
            <button type="button" className="hf-btn" onClick={onRepeat}>Repeat</button>
            {canListen && <button type="button" className="hf-btn" onClick={onWait}>Wait</button>}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}
