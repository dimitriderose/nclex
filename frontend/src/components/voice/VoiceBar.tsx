import { useLayoutEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { Icon } from './icons'
import { VoiceWave } from './VoiceWave'
import type { WaveState } from './VoiceWave'
import './VoiceBar.css'

interface Props {
  status: string
  /** The status is already shown in the box, so the line is for screen readers only. */
  statusInBox: boolean
  /** Null where there is nothing to show: the mic off and nothing spoken. */
  wave: WaveState | null
  /** Thinking or speaking. */
  busy: boolean
  text: string
  placeholder: string
  /** Where the browser can listen. */
  canListen: boolean
  conversation: boolean
  micOn: boolean
  /** Whether there is anything for the X to end or stop. */
  canEnd: boolean
  canSend: boolean
  autoSend: boolean
  onAutoSend: (on: boolean) => void
  onStart: () => void
  onMic: () => void
  onEnd: () => void
  onSend: () => void
  onEdit: (value: string) => void
  /** The box was tapped or focused, before anything is typed. */
  onTouchBox: () => void
  /** Problems, above everything else. */
  children?: ReactNode
  /** Read before the mic is first opened: right above the box. */
  note?: ReactNode
}

/** The one bar: the words, every control, and how things stand above them. */
export function VoiceBar(props: Props) {
  const {
    status, statusInBox, wave, busy, text, placeholder, canListen, conversation, micOn, canEnd, canSend, autoSend,
    onAutoSend, onStart, onMic, onEnd, onSend, onEdit, onTouchBox, children, note,
  } = props
  const boxRef = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const box = boxRef.current
    if (!box) return
    box.style.height = ''
    if (box.scrollHeight > box.clientHeight) box.style.height = `${box.scrollHeight + 2}px`
    // Where the box is short, the words just heard are the ones to see.
    if (document.activeElement !== box) box.scrollTop = box.scrollHeight
  }, [text])

  return (
    <div className={`voice-bar${busy ? ' busy' : ''}`}>
      {children}
      {wave && <VoiceWave state={wave} />}
      {/* Always there, so that a screen reader hears it change. */}
      <p className={`voice-state${statusInBox || !status ? ' sr-only' : ''}`} role="status">{status}</p>
      {note}
      <form
        className="voice-box"
        onSubmit={(e) => {
          e.preventDefault()
          onSend()
        }}
      >
        <textarea
          ref={boxRef}
          rows={1}
          aria-label="Type a question"
          placeholder={placeholder}
          enterKeyHint="send"
          value={text}
          onFocus={onTouchBox}
          onClick={onTouchBox}
          onChange={(e) => onEdit(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
            e.preventDefault()
            onSend()
          }}
        />
        {canListen && !conversation && (
          <button type="button" className="voice-begin" onClick={onStart}>
            <Icon name="mic" size={20} />
            Start talking
          </button>
        )}
        {canListen && conversation && (
          // The shape and the label change with it, not the color alone.
          <button
            type="button"
            className={`voice-round ${micOn ? 'on' : 'off'}`}
            aria-label={micOn ? 'Turn mic off' : 'Turn mic on'}
            onClick={onMic}
          >
            <Icon name={micOn ? 'mic' : 'micOff'} size={22} />
          </button>
        )}
        {canEnd && (
          <button
            type="button"
            className="voice-round voice-end"
            aria-label="End conversation"
            title="End conversation"
            onClick={onEnd}
          >
            <Icon name="close" size={20} />
          </button>
        )}
        <button type="submit" className={`voice-round voice-send${canSend ? ' go' : ''}`} aria-label="Send" disabled={!canSend}>
          <Icon name="send" size={22} />
        </button>
      </form>
      {canListen && (
        <div className="voice-below">
          <label className="voice-auto">
            <input type="checkbox" checked={autoSend} onChange={(e) => onAutoSend(e.target.checked)} />
            Send when I stop talking
          </label>
          <span className="voice-key">Enter sends now</span>
        </div>
      )}
    </div>
  )
}
