import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { VoiceAssistant } from '../components/VoiceAssistant'
import { Icon } from '../components/voice/icons'
import { PlaceHeader } from '../components/PlaceHeader'
import { answersSaved } from '../services/answer-saves'
import { api } from '../services/api'
import type { StudyPlanItem } from '../types'

/** The plan's next unfinished topic; none without a plan, or once today's is done. */
function useNextInPlan(): StudyPlanItem | undefined {
  const [next, setNext] = useState<StudyPlanItem>()

  useEffect(() => {
    let stale = false
    answersSaved()
      .then(() => api.getStudyPlan())
      .then((plan) => {
        if (!stale && plan.answeredToday < plan.dailyQuestionGoal) setNext(plan.items[0])
      })
      // The card still starts practice, on any topic.
      .catch((e) => console.warn('Could not load the study plan:', e))
    return () => { stale = true }
  }, [])

  return next
}

// The tap on any of these also turns audio on, which Voice does for any tap on it.
function PracticeCard() {
  const next = useNextInPlan()
  return (
    <div className="voice-practice">
      <div className="voice-practice-top">
        <Icon name="headphones" size={28} />
        <span>
          <strong>Practice hands-free</strong>
          <small>
            {next
              ? `Next in today's plan: ${next.topic}, ${next.questionCount} question${next.questionCount === 1 ? '' : 's'}`
              : 'Voice reads each question, listens for your answer and explains it.'}
          </small>
        </span>
      </div>
      <div className="voice-practice-go">
        {next ? (
          <Link to={`/?${new URLSearchParams({ topic: next.topic, count: String(next.questionCount) })}`} state={{ handsFree: true }} className="voice-practice-start">
            Start today's plan
          </Link>
        ) : (
          <Link to="/practice" state={{ handsFree: 'any' }} className="voice-practice-start">Start practicing</Link>
        )}
        <Link to="/practice" state={{ handsFree: 'choose' }} className="voice-practice-choose">Choose a topic</Link>
      </div>
    </div>
  )
}

export function VoicePage() {
  return (
    <div className="voice-route">
      <PlaceHeader place="practice" />
      <div className="voice-page">
        <VoiceAssistant isQuestionActive={false} practiceCard={<PracticeCard />} />
      </div>
    </div>
  )
}
