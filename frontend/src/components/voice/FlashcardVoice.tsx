/** "Hands-free" on the flashcards of Review: the button, and what keeps it off in an exam. */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { unlockDeviceVoice } from '../../hooks/useSpeechRecognition'
import { unlockBeep } from '../../services/beep'
import { examApi } from '../../services/exam-api'
import { loadNaturalVoices, within } from '../../services/natural-voice'
import { FlashcardHandsFree } from './FlashcardHandsFree'
import type { FlashcardHandsFreeProps } from './FlashcardHandsFree'
import { Icon } from './icons'
import { hasTalked } from './preferences'

/** Longer than this, and it starts: the exam can't be asked about. */
const EXAM_WAIT_MS = 3000

const examInProgress = () =>
  within(EXAM_WAIT_MS, examApi.getCurrentExam()).then((exam) => !!exam && !exam.expired, () => false)

type Props = Omit<FlashcardHandsFreeProps, 'onExit'> & {
  /** False while the flashcards are out of sight. */
  visible: boolean
  /** Hands-free has closed after the last card was graded. */
  onFinished: () => void
}

export function FlashcardVoice({ visible, onFinished, ...session }: Props) {
  const [on, setOn] = useState(false)
  const [examOn, setExamOn] = useState(false)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const canListen = 'SpeechRecognition' in window || 'webkitSpeechRecognition' in window

  const visibleRef = useRef(visible)
  useLayoutEffect(() => {
    visibleRef.current = visible
  })

  // Asked as the flashcards come into sight, and on the way back to the page or its window, where
  // an exam may have been started elsewhere meanwhile.
  useEffect(() => {
    if (!visible) {
      // Or it would open by itself on the way back.
      setOn(false)
      return
    }
    // So that the first card is not read by the device's voice while there is a better one.
    void loadNaturalVoices()
    let stale = false
    const ask = () => {
      if (document.hidden) return
      void examInProgress().then((exam) => {
        if (stale) return
        setExamOn(exam)
        if (exam) setOn(false)
      })
    }
    ask()
    document.addEventListener('visibilitychange', ask)
    window.addEventListener('focus', ask)
    return () => {
      stale = true
      document.removeEventListener('visibilitychange', ask)
      window.removeEventListener('focus', ask)
    }
  }, [visible])

  const start = async () => {
    // From the tap itself, which some browsers need before they play sound.
    unlockBeep()
    unlockDeviceVoice()
    const exam = await examInProgress()
    setExamOn(exam)
    if (!exam && buttonRef.current && visibleRef.current) setOn(true)
  }

  // However hands-free ends after the last card, whether by Exit or an exam, Review then finishes.
  const finishedRef = useRef(onFinished)
  useLayoutEffect(() => {
    finishedRef.current = onFinished
  })
  useEffect(() => {
    if (!on && session.finished) finishedRef.current()
  }, [on, session.finished])

  return (
    <>
      <button ref={buttonRef} type="button" className="review-handsfree" disabled={examOn} onClick={() => void start()}>
        <Icon name="headphones" />
        Hands-free
      </button>
      {examOn && <p className="review-handsfree-note exam">Off during your exam.</p>}
      {!examOn && canListen && !hasTalked() && (
        <p className="review-handsfree-note">
          Your browser may send your voice to its maker to turn it into text. The mic may also hear people near you.
        </p>
      )}
      {on && <FlashcardHandsFree {...session} onExit={() => setOn(false)} />}
    </>
  )
}
