import { useRef, useState } from 'react'
import type { ComponentProps } from 'react'
import { VoiceAssistant } from './VoiceAssistant'
import { Icon } from './voice/icons'

type QuestionVoiceProps = Omit<ComponentProps<typeof VoiceAssistant>, 'isQuestionActive' | 'onResponse' | 'onClose'>

/** Voice for the question on screen. Keep it mounted between questions, so hands-free carries on. */
export function QuestionVoice({ startHandsFree, ...props }: QuestionVoiceProps) {
  const [open, setOpen] = useState(!!startHandsFree)
  // Once: opening the panel again later does not start it.
  const [handsFreeWanted, setHandsFreeWanted] = useState(!!startHandsFree)
  const toggleRef = useRef<HTMLButtonElement>(null)
  if (!props.question && !open) return null

  const toggle = (next: boolean) => {
    setHandsFreeWanted(false)
    setOpen(next)
  }

  return (
    // "off" while out of sight, so that the page makes no room for the panel.
    <div className={`question-voice${props.active === false ? ' off' : ''}`}>
      <button
        ref={toggleRef}
        type="button"
        className="question-voice-toggle"
        aria-expanded={open}
        onClick={() => toggle(!open)}
      >
        <Icon name="mic" />
        Voice
      </button>
      {open && (
        <VoiceAssistant
          {...props}
          startHandsFree={handsFreeWanted}
          onClose={() => {
            toggle(false)
            toggleRef.current?.focus()
          }}
        />
      )}
    </div>
  )
}
