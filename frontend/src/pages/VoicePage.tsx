import { Link } from 'react-router-dom'
import { VoiceAssistant } from '../components/VoiceAssistant'
import { Icon } from '../components/voice/icons'
import { PlaceHeader } from '../components/PlaceHeader'

export function VoicePage() {
  return (
    <div className="voice-route">
      <PlaceHeader place="practice" />
      <div className="voice-page">
        <VoiceAssistant
          isQuestionActive={false}
          practiceCard={
            // The tap also turns audio on, which Voice does for any tap on it.
            <Link className="voice-practice" to="/practice" state={{ handsFree: true }}>
              <Icon name="headphones" size={26} />
              <span>
                <strong>Practice hands-free</strong>
                <small>Voice reads each question, listens for your answer and explains it. Good for a commute.</small>
              </span>
              <Icon name="chevron" />
            </Link>
          }
        />
      </div>
    </div>
  )
}
