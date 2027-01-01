import { Link } from 'react-router-dom'
import type { TextbookChapter } from '../../services/textbook'
import { Icon } from './icons'
import type { Message, Suggestion } from './suggestions'

interface Props {
  messages: Message[]
  showSuggestions: boolean
  /** A card was opened. */
  onLeave: () => void
  onRead: (chapter: TextbookChapter) => void
  onRetry: (failed: Message) => void
  /** Where a question is open. */
  onReadQuestion?: () => void
}

const ICONS = { CHAPTER: 'book', PRACTICE: 'practice', VIDEO: 'video' } as const

function Card({ suggestion: s, onLeave, onRead }: { suggestion: Suggestion } & Pick<Props, 'onLeave' | 'onRead'>) {
  const body = (
    <>
      <Icon name={ICONS[s.kind]} size={22} />
      <span className="suggestion-text">
        <span className="suggestion-title">{s.title}</span>
        <span className="suggestion-detail">{s.detail}</span>
        {s.kind === 'VIDEO' && <span className="suggestion-detail">Opens in a new tab</span>}
      </span>
      <Icon name="chevron" size={16} />
    </>
  )
  if (s.kind === 'VIDEO') {
    return (
      <a className="voice-suggestion" href={s.url} target="_blank" rel="noopener noreferrer" onClick={onLeave}>
        {body}
      </a>
    )
  }
  if (s.chapter) {
    return (
      <button
        type="button"
        className="voice-suggestion"
        onClick={() => {
          onLeave()
          onRead(s.chapter!)
        }}
      >
        {body}
      </button>
    )
  }
  return (
    // The state makes Practice start over even when it is already at this address.
    <Link className="voice-suggestion" to={s.url} state={{ suggestion: true }} onClick={onLeave}>
      {body}
    </Link>
  )
}

export function VoiceConversation({ messages, showSuggestions, onLeave, onRead, onRetry, onReadQuestion }: Props) {
  return (
    <>
      {messages.map((msg, i) => (
        <div key={i} className={`voice-msg voice-msg-${msg.role}`}>
          <div className="msg-content">{msg.content}</div>
          {msg.source && <div className="msg-source">Source: {msg.source}</div>}
          {/* Only on the last: further up, the moment has passed. */}
          {msg.failed && i === messages.length - 1 && (
            <div className="voice-next">
              {onReadQuestion && (
                <button type="button" className="voice-pill primary" onClick={onReadQuestion}>Read question</button>
              )}
              {!onReadQuestion && msg.failed.practice && (
                <Link className="voice-pill primary" to="/practice" onClick={onLeave}>Start practicing</Link>
              )}
              <button type="button" className="voice-pill" onClick={() => onRetry(msg)}>Try again</button>
            </div>
          )}
          {showSuggestions && !!msg.suggestions?.length && (
            <ul className="voice-suggestions" aria-label="Suggestions">
              {msg.suggestions.map((s, j) => (
                <li key={j}>
                  <Card suggestion={s} onLeave={onLeave} onRead={onRead} />
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}
    </>
  )
}
