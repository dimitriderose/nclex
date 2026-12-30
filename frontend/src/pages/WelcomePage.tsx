import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../services/api'
import { errorMessage } from '../services/form-helpers'
import { getStudyDataUser, noteWelcomed } from '../services/user-study-data'
import type { StudyPlan } from '../types'
import { STUDY_MINUTES } from './StudyPlanPage'
import './WelcomePage.css'

// StudyPlanGenerator.MINUTES_PER_QUESTION in the backend, which rounds the daily goal down.
const MINUTES_PER_QUESTION = 1.5
const PAST_DATE = "Exam date can't be in the past. Choose today or a later date."
const INCOMPLETE_DATE = 'Finish the exam date, or choose "I don\'t have a date yet".'

/** Today as yyyy-mm-dd on the student's own calendar. */
function localToday(): string {
  const now = new Date()
  const two = (n: number) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`
}

/**
 * The two questions asked at first sign-in. `onDone` shows Today: with the saved plan where
 * there was nothing to start on, or with nothing when the student skips.
 */
export function WelcomePage({ minutes: initialMinutes, onDone }: {
  minutes: number
  onDone: (saved?: StudyPlan) => void
}) {
  const navigate = useNavigate()
  const [examDate, setExamDate] = useState('')
  const [noDate, setNoDate] = useState(false)
  const [minutes, setMinutes] = useState(initialMinutes)
  const [dateError, setDateError] = useState('')
  const [saveError, setSaveError] = useState('')
  const [saving, setSaving] = useState(false)
  const dateInput = useRef<HTMLInputElement>(null)
  // The student can skip, or leave the page, while the save is still on its way.
  const shown = useRef(true)

  useEffect(() => {
    shown.current = true
    return () => { shown.current = false }
  }, [])

  const refuseDate = (message: string) => {
    setDateError(message)
    dateInput.current?.focus()
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setSaveError('')
    // A half-typed date has no value, and must not be saved as no date.
    if (dateInput.current?.validity.badInput) return refuseDate(INCOMPLETE_DATE)
    if (examDate && examDate < localToday()) return refuseDate(PAST_DATE)
    setDateError('')
    setSaving(true)
    const student = getStudyDataUser()
    try {
      const saved = await api.updateStudyPreferences({ examDate: examDate || null, dailyStudyMinutes: minutes })
      noteWelcomed(student)
      const first = saved.items[0]
      // After a skip, Today is already up: it takes the saved plan and stays.
      if (first && shown.current) navigate(`/?${new URLSearchParams({ topic: first.topic, count: String(first.questionCount) })}`)
      else onDone(saved)
    } catch (err) {
      if (!shown.current) return
      setSaveError(errorMessage(err, 'Could not save your answers.'))
      setSaving(false)
    }
  }

  const skip = () => {
    noteWelcomed()
    onDone()
  }

  const chooseNoDate = () => {
    // Also empties a half-typed date, which the state does not hold.
    if (dateInput.current) dateInput.current.value = ''
    setExamDate('')
    setNoDate(true)
    setDateError('')
  }

  return (
    // The form checks the date itself, to word the problem plainly.
    <form className="welcome-page" onSubmit={handleSubmit} noValidate>
      <div className="welcome-body">
        <div>
          <h2>Let's plan your study</h2>
          <p className="welcome-note">Two questions, and your first set is ready.</p>
        </div>

        <div>
          <label htmlFor="welcome-date" className="welcome-question">When is your exam?</label>
          <input
            ref={dateInput}
            id="welcome-date"
            type="date"
            min={localToday()}
            max="9999-12-31"
            value={examDate}
            aria-invalid={!!dateError}
            aria-describedby={dateError ? 'welcome-date-error' : undefined}
            onChange={(e) => {
              setExamDate(e.target.value)
              setNoDate(false)
              setDateError('')
            }}
          />
          {dateError && <p id="welcome-date-error" className="welcome-error" role="alert">{dateError}</p>}
          <button type="button" className="welcome-no-date" aria-pressed={noDate} onClick={chooseNoDate}>
            I don't have a date yet
          </button>
          {noDate && <p className="welcome-note" role="status">That's fine. You can add it later in Study Plan.</p>}
        </div>

        <fieldset aria-describedby="welcome-goal">
          <legend className="welcome-question">How long can you study each day?</legend>
          <div className="welcome-times">
            {STUDY_MINUTES.map((m) => (
              <label key={m}>
                <input type="radio" name="minutes" value={m} checked={minutes === m} onChange={() => setMinutes(m)} />
                <span>{m} minutes</span>
              </label>
            ))}
          </div>
          <p id="welcome-goal" className="welcome-note" aria-live="polite">
            {minutes} minutes is about {Math.floor(minutes / MINUTES_PER_QUESTION)} questions a day.
          </p>
        </fieldset>
      </div>

      <div className="welcome-actions">
        {saveError && <p className="welcome-error" role="alert">{saveError}</p>}
        <button type="submit" className="welcome-start" disabled={saving}>
          {saving ? 'Saving...' : 'Start my first questions'}
        </button>
        <button type="button" className="welcome-skip" onClick={skip}>Skip for now</button>
      </div>
    </form>
  )
}
