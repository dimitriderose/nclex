import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { confirmChoice, confirmDosage, spokenVerdict } from '../../services/question-speech'
import type { GeneratedQuestion } from '../../types/content'
import type { AnswerResult } from '../QuestionCard'
import { ReadChapterButton } from '../ReadChapterButton'
import { GradeButtons, SavedGradeBar } from './GradeControls'
import { QUESTION_GRADES } from './grades'
import type { SavedGrade } from './grades'
import { Icon } from './icons'
import { VoiceWave } from './VoiceWave'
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
  micOn: boolean
  /** The question put to Claude while a grade was being waited for. */
  asked?: string
  onPick: (id: string) => void
  onDosage: (value: string) => void
  onSubmit: () => void
  onTalk: () => void
  onMute: () => void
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
  /** The last grade saved, while it can be changed. */
  saved?: SavedGrade
  /** The student is changing it. */
  changing: boolean
  onChange: () => void
  onChangeGrade: (grade: number) => void
  /** The last question has been graded. */
  finished?: boolean
  /** Said once today's plan topic is done. */
  planNote?: string
  /** The screen can't be kept on. */
  screenWarning: boolean
  /** Out of the way while the textbook is read. */
  paused: boolean
  onReading: (open: boolean) => void
  onExit: () => void
}

/** The line under the status: what was heard, or what Voice is asking. */
function saidLine({
  question, result, picked, heard, lastMessage, status, changing, finished, saved, planNote,
}: Props): string {
  if (heard) return `“${heard}”`
  if (changing) return ''
  if (finished) return 'Say “change that”, or just wait.'
  if (!lastMessage) {
    if (result) return planNote ?? ''
    return saved && status === 'Listening' ? 'Say your answer, or “change that”.' : ''
  }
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

export function RoundButton({ icon, label, on, onClick }: {
  icon: 'repeat' | 'wait' | 'stop' | 'mic' | 'micOff'
  label: string
  on?: boolean
  onClick: () => void
}) {
  return (
    <button type="button" className={`hf-round${on ? ' on' : ''}`} onClick={onClick}>
      <i><Icon name={icon} size={25} /></i>
      {label}
    </button>
  )
}

const WAVES = { Listening: 'listening', Speaking: 'speaking', Thinking: 'thinking', 'Your turn': null } as const

/** Hands-free practice, over the whole screen. The card stays mounted behind it: Voice acts on it. */
export function HandsFreeView(props: Props) {
  const {
    question, questionNumber, result, picked, status, heard, waiting, loadError, notice, canListen, micOn, asked,
    onPick, onDosage, onSubmit, onTalk, onMute, onStopSpeaking, onRepeat, onWait, onNext, onGrade, onExit, inReview,
    onRetry, onReadQuestion, lastMessage, saved, changing, onChange, onChangeGrade, finished, screenWarning, paused,
    onReading,
  } = props
  const viewRef = useRef<HTMLDivElement>(null)
  const resultRef = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const [formulaOpen, setFormulaOpen] = useState(false)
  useModal(viewRef, !paused, onExit)

  useEffect(() => setFormulaOpen(false), [question])

  useEffect(() => {
    if (result && !changing && !finished) resultRef.current?.scrollIntoView?.({ block: 'start' })
    else if (viewRef.current) viewRef.current.scrollTop = 0
  }, [question, result, changing, finished])

  const shown = changing && saved ? { number: saved.number, topic: saved.topic } : { number: questionNumber, topic: question?.topic }
  const title = [shown.number && `Question ${shown.number}`, shown.topic].filter(Boolean).join(', ')
  const said = saidLine(props)
  const dosage = question?.type === 'dosage'
  const unit = question?.calculation?.unit
  const formula = question?.calculation?.formula
  const hasAnswer = dosage ? !!picked.dosage : picked.ids.length > 0
  const grading = !!result && !!onGrade && !changing
  const speaking = status === 'Speaking'
  const wave = WAVES[status]
  const savedLabel = QUESTION_GRADES.find((g) => g.value === saved?.value)?.label
  const bar = saved && !changing && <SavedGradeBar saved={saved} grades={QUESTION_GRADES} onChange={onChange} />

  /** After submitting only: nothing about the right answer is shown before. */
  const mark = (option: { id: string; isCorrect: boolean }) => {
    const chosen = (result ? result.selectedIds : picked.ids).includes(option.id)
    if (!result) return { state: chosen ? 'chosen' : '', label: '' }
    if (option.isCorrect) return { state: 'right', label: chosen ? 'You picked' : 'Right answer' }
    return chosen ? { state: 'wrong', label: 'Wrong pick' } : { state: '', label: '' }
  }

  const questionBody = question && (
    <>
      {!result && bar}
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
          {formula && !result && (
            <button type="button" className="hf-formula" aria-expanded={formulaOpen} onClick={() => setFormulaOpen(!formulaOpen)}>
              {formulaOpen ? 'Hide formula' : 'Show formula'}
            </button>
          )}
          {formula && (result || formulaOpen) && <p className="hf-hint">Formula: {formula}</p>}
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
        <>
          <div ref={resultRef} className="hf-result">
            <h3>{spokenVerdict(question, result).replace(/\.$/, '')}</h3>
            {dosage && question.calculation && (
              <p>Correct answer: {question.calculation.correctAnswer} {question.calculation.unit}</p>
            )}
            <p>{question.rationale}</p>
          </div>
          {/* Only once answered: the section name can give the answer away. */}
          <ReadChapterButton
            topic={question.topic}
            subtopic={question.subtopic}
            text={`${question.stem}\n${question.rationale}`}
            source={question.source}
            bare
            onOpenChange={onReading}
          />
        </>
      )}
      {result && !onNext && !onGrade && <p className="hf-hint">Exit to grade yourself and move on.</p>}
    </>
  )

  return createPortal(
    <div ref={viewRef} className="hf" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} hidden={paused}>
      {/* "answered" leaves room to bring the explanation to the top. */}
      <div className={`hf-inner${result ? ' answered' : ''}`}>
        <div className="hf-header">
          <h2 id={titleId}>{title || 'Hands-free practice'}</h2>
          <button type="button" className="hf-btn hf-exit" onClick={onExit}>Exit</button>
        </div>

        <div className="hf-body">
          {screenWarning && (
            <p className="hf-warn">
              Your screen may turn off, and that can stop Voice. Set it to stay on longer in your phone's settings.
            </p>
          )}
          {changing && saved ? (
            <>
              <p className="hf-stem">{saved.text}</p>
              <div className="hf-result">
                <h3>Saved as {savedLabel}</h3>
                <p>
                  Say or tap the right one.
                  {!finished && questionNumber ? ` Then question ${questionNumber} starts again from the top.` : ''}
                </p>
              </div>
            </>
          ) : finished ? (
            <>
              {bar}
              <p className="hf-stem">That was the last one.</p>
            </>
          ) : (
            <>
              {!question && bar}
              {!question && <p className="hf-stem">{loadError ?? 'Loading the next question...'}</p>}
              {!question && loadError && onNext && (
                <button type="button" className="hf-btn" onClick={onNext}>Try again</button>
              )}
              {questionBody}
            </>
          )}
        </div>

        <div className="hf-foot">
          {wave && <VoiceWave state={wave} dark />}
          <p className="hf-status" role="status">{question || loadError ? status : 'Loading'}</p>
          {said && <p className="hf-said">{said}</p>}
          {asked && !heard && <p className="hf-hint">You asked: “{asked}”</p>}
          {heard && status === 'Listening' && !grading && !changing && (
            <p className="hf-hint">{waiting ? 'OK. Take your time.' : 'Sends when you pause.'}</p>
          )}
          {heard && waiting && (grading || changing) && <p className="hf-hint">OK. Take your time.</p>}
          {finished && !changing && <p className="hf-hint">Hands-free closes by itself.</p>}
          {notice && <p className="hf-said hf-problem" role="alert">{notice}</p>}
          {!canListen && <p className="hf-said">This browser can't listen. Tap an answer instead.</p>}
          {changing && <GradeButtons grades={QUESTION_GRADES} current={saved?.value} ask="What should it be?" onGrade={onChangeGrade} />}
          {grading && !finished && (
            <GradeButtons
              grades={QUESTION_GRADES}
              ask={speaking ? undefined : `How well did you know this?${canListen ? ' Say it, or tap.' : ''}`}
              onGrade={onGrade}
            />
          )}
          {result && onNext && inReview && <p className="hf-said">We'll bring this back soon.</p>}
          {result && onNext && (
            <button type="button" className="hf-btn hf-primary" onClick={onNext}>{inReview ? 'Next' : 'Next question'}</button>
          )}
          {lastMessage?.failed && !heard && status !== 'Thinking' && (
            <div className="hf-row">
              {onReadQuestion && <button type="button" className="hf-btn" onClick={onReadQuestion}>Read question</button>}
              <button type="button" className="hf-btn" onClick={() => onRetry(lastMessage)}>Try again</button>
            </div>
          )}
          <div className="hf-rounds">
            <RoundButton icon="repeat" label="Repeat" onClick={onRepeat} />
            {speaking && <RoundButton icon="stop" label="Stop" onClick={onStopSpeaking} />}
            {!speaking && canListen && (micOn
              ? <RoundButton icon="mic" label="Mic is on" on onClick={onMute} />
              : <RoundButton icon="micOff" label="Mic is off" onClick={onTalk} />)}
            {canListen && <RoundButton icon="wait" label="Wait" onClick={onWait} />}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}
