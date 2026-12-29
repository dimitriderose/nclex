import { useState } from 'react';
import type { ComponentProps } from 'react';
import { VoiceAssistant } from './VoiceAssistant';

type QuestionVoiceProps = Omit<ComponentProps<typeof VoiceAssistant>, 'isQuestionActive' | 'onResponse'>;

/** Voice for the question on screen. Keep it mounted between questions, so hands-free carries on. */
export function QuestionVoice(props: QuestionVoiceProps) {
  const [open, setOpen] = useState(false);
  if (!props.question && !open) return null;

  return (
    <div className="question-voice">
      <button type="button" className="question-voice-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        Voice
      </button>
      {open && <VoiceAssistant {...props} />}
    </div>
  );
}
