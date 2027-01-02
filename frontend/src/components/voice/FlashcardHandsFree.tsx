/**
 * Flashcards by ear, over the whole screen. It is separate from `VoiceAssistant`, which is built
 * round a question to answer and a conversation with Claude: here nothing goes to Claude, and the
 * only words understood are "show answer", the grades, "change that" and "repeat". The mic, the
 * speech, the grades and the screen's look are the ones hands-free practice uses.
 */
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { speak, stopSpeaking } from '../../hooks/useSpeechRecognition'
import { useWakeLock } from '../../hooks/useWakeLock'
import { beep } from '../../services/beep'
import { isWaitRequest } from '../../services/question-speech'
import type { Flashcard } from '../../types'
import { ReadChapterButton } from '../ReadChapterButton'
import { GradeButtons, SavedGradeBar } from './GradeControls'
import { CARD_GRADES, gradeChoices, isChangeRequest, parseGrade } from './grades'
import type { SavedGrade } from './grades'
import { RoundButton } from './HandsFreeView'
import { noteTalked, savedPause } from './preferences'
import { sendDelay } from './send-rules'
import { plainSpeech } from './spoken-text'
import { useModal } from './useModal'
import { useRefState, useVoiceMic } from './useVoiceMic'
import { VoiceWave } from './VoiceWave'
import './HandsFreeView.css'
import './FlashcardHandsFree.css'

/** Quiet for this long, and it beeps; as long again as the second, and the mic is turned off. */
const BEEP_AFTER_MS = 60_000
const STOP_AFTER_BEEP_MS = 15_000
/** Words that are no command may be the student thinking aloud, who is given longer. */
const THINKING_PAUSE_MS = 6000
/** How long it listens for "change that" after the last grade, before it closes. */
const CLOSE_AFTER_MS = 12_000
const CHOICES = gradeChoices(CARD_GRADES)
const LAST_ONE = 'That was the last one.'
const ASK = 'How well did you know this?'

/** At the end of anything, so that an attempt at the answer can run straight into it. */
const SHOW_ANSWER = /\bshow (me )?(the )?answer( please)?[\s.!?]*$/i
const REPEAT = /^(repeat|repeat that|say that again|say it again|read (it|that) again)[\s.!?]*$/i
const KEEP = /^(no|never mind|next|keep it)\W*$/i

export interface FlashcardHandsFreeProps {
  card: Flashcard
  /** Tells apart the cards. */
  cardKey: string
  topic?: string
  number: number
  total: number
  /** The answer has been asked for. */
  shown: boolean
  onReveal: () => void
  /** Once the answer is shown: saves the grade, which brings the next card. */
  onGrade?: (grade: number) => void
  /** The last grade saved, while it can be changed. */
  saved?: SavedGrade
  onChangeGrade: (grade: number) => void
  /** The last card has been graded: it listens once more, then closes. */
  finished: boolean
  onExit: () => void
}

export function FlashcardHandsFree(props: FlashcardHandsFreeProps) {
  const { card, cardKey, topic, number, total, shown, onReveal, onGrade, saved, onChangeGrade, finished, onExit } = props
  const [muted, mutedRef, setMuted] = useRefState(false)
  const [speaking, setSpeaking] = useState(false)
  const [unsaid, setUnsaid] = useState(false)
  const [changing, setChanging] = useState(false)
  // The textbook is open, and everything waits for it to close.
  const [paused, setPaused] = useState(false)
  // "Wait" after the last card puts off closing.
  const [longWait, setLongWait] = useState(false)
  const mic = useVoiceMic(useCallback(() => setMuted(true), [setMuted]))
  const { words: micWords, open, shut, clear, take, flush, lastWordAt, isSupported, flushing } = mic
  const viewRef = useRef<HTMLDivElement>(null)
  const titleId = useId()
  // How the grade just given is read back, ahead of whatever comes next.
  const readBackRef = useRef<string>()
  // The choices and how to change a grade are said once each.
  const toldRef = useRef({ show: false, grades: false, change: false })
  const lastSaidRef = useRef('')
  // The card and side last read, so that it is read once.
  const readRef = useRef<string>()

  const listen = useCallback(() => {
    if (!isSupported || mutedRef.current) return
    noteTalked()
    open(Date.now() + BEEP_AFTER_MS + STOP_AFTER_BEEP_MS)
  }, [isSupported, mutedRef, open])

  /** The mic and speech are never on together. */
  const speakOut = useCallback((text: string) => {
    shut()
    clear()
    setSpeaking(true)
    speak(text, (failed) => {
      setSpeaking(false)
      setUnsaid(!!failed)
      listen()
    })
  }, [shut, clear, listen])

  /** Says what "Repeat" then says again, without the lead-in. Passing remarks are not kept. */
  const say = useCallback((text: string, leadIn?: string) => {
    lastSaidRef.current = text
    speakOut([leadIn, text].filter(Boolean).join(' '))
  }, [speakOut])

  const hush = () => {
    stopSpeaking()
    setSpeaking(false)
  }

  const front = () => {
    const hint = !shown && !toldRef.current.show && "Say show answer when you're ready."
    if (hint) toldRef.current.show = true
    return [`Flashcard ${number} of ${total}.`, plainSpeech(card.front), hint].filter(Boolean).join(' ')
  }

  const takeReadBack = () => {
    const readBack = readBackRef.current
    readBackRef.current = undefined
    return readBack
  }

  useEffect(() => () => {
    readRef.current = undefined
    stopSpeaking()
  }, [])

  // The answer's words go to be spoken here, once it has been asked for, and nowhere before.
  useEffect(() => {
    const side = `${cardKey}:${shown}`
    if (finished || readRef.current === side) return
    const turned = readRef.current === `${cardKey}:false`
    readRef.current = side
    setChanging(false)
    // A card graded on the page behind takes the textbook link with it, which can't report the
    // book closed then.
    setPaused(false)
    if (!shown) {
      say(front(), takeReadBack())
      return
    }
    const ask = !toldRef.current.grades && `Say ${CHOICES.toLowerCase()}.`
    toldRef.current.grades = true
    say([!turned && front(), plainSpeech(card.back), ask].filter(Boolean).join(' '))
    // Read when the card or its side changes, and not again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cardKey, shown, finished, say])

  useEffect(() => {
    if (finished) say(LAST_ONE, takeReadBack())
  }, [finished, say])

  const grade = (value: number) => {
    const label = CARD_GRADES.find((g) => g.value === value)!.label
    readBackRef.current = `${label}.${toldRef.current.change ? '' : ' Say change that if I got it wrong.'}`
    toldRef.current.change = true
    // The next card, or the end, says the read-back.
    onGrade?.(value)
  }

  const savedLabel = CARD_GRADES.find((g) => g.value === saved?.value)?.label
  const startChanging = () => {
    setChanging(true)
    say(`Saved as ${savedLabel}. What should it be? ${CHOICES}.`)
  }

  /** The grade is changed, or left as it is (`value` left out), and the review goes on. */
  const doneChanging = (value?: number) => {
    setChanging(false)
    if (value !== undefined) onChangeGrade(value)
    const label = CARD_GRADES.find((g) => g.value === value)?.label
    const readBack = label && `${label}.`
    say(finished ? LAST_ONE : front(), readBack)
  }

  const grading = !!onGrade && !changing
  const isCommand = (words: string) =>
    REPEAT.test(words) || isWaitRequest(words) || isChangeRequest(words)
    || ((grading || changing) && !!parseGrade(words, CARD_GRADES)) || (!shown && SHOW_ANSWER.test(words))

  /** Everything said is dealt with here. None of it is judged, kept or sent anywhere. */
  const handle = (words: string) => {
    const said = parseGrade(words, CARD_GRADES)
    if (REPEAT.test(words)) say(lastSaidRef.current)
    else if (isWaitRequest(words)) {
      if (finished) setLongWait(true)
      speakOut('OK. Take your time.')
    }
    else if (changing) {
      if (said) doneChanging(said.value)
      else if (KEEP.test(words)) doneChanging()
      else speakOut(`I didn't catch that. ${CHOICES}?`)
    } else if (isChangeRequest(words)) {
      if (saved) startChanging()
      else speakOut("There's no grade to change.")
    } else if (grading) {
      if (said) grade(said.value)
      else if (SHOW_ANSWER.test(words)) say(plainSpeech(card.back))
      else speakOut(`I didn't catch that. ${CHOICES}?`)
    } else if (finished) speakOut('Say “change that”, or just wait.')
    else if (SHOW_ANSWER.test(words)) onReveal()
    else if (said && saved) speakOut('Say “change that” to change your last grade.')
    else speakOut("I didn't catch that. Say show answer when you're ready.")
  }

  const handleRef = useRef({ handle, isCommand })
  useLayoutEffect(() => {
    handleRef.current = { handle, isCommand }
  })

  // Acts on what was said, after a pause.
  useEffect(() => {
    const heardAt = lastWordAt.current
    const words = micWords().trim()
    if (!mic.on || flushing || !words || heardAt === null) return
    const command = handleRef.current.isCommand(words)
    const thinking = !command && !shown && !changing && !finished
    const delay = Math.max(sendDelay(words, savedPause(), command), thinking ? THINKING_PAUSE_MS : 0)
    const timer = setTimeout(() => flush(() => {
      const heard = micWords().trim()
      // Nothing after all: the guess was noise.
      if (!heard) listen()
      else {
        take()
        handleRef.current.handle(heard)
      }
    }), Math.max(0, heardAt + delay - Date.now()))
    return () => clearTimeout(timer)
  }, [mic.on, mic.text, flushing, shown, changing, finished, micWords, lastWordAt, flush, take, listen])

  // Quiet for a minute: a beep, then the mic is off, and the cards go on by tap.
  useEffect(() => {
    if (!mic.on || mic.text.trim()) return
    let stop: ReturnType<typeof setTimeout>
    const warn = setTimeout(() => {
      beep()
      stop = setTimeout(() => {
        shut()
        setMuted(true)
      }, STOP_AFTER_BEEP_MS)
    }, BEEP_AFTER_MS)
    return () => {
      clearTimeout(warn)
      clearTimeout(stop)
    }
  }, [mic.on, mic.text, shut, setMuted])

  // Closes after the last card, once it has been quiet for long enough.
  const exitRef = useRef(onExit)
  useLayoutEffect(() => {
    exitRef.current = onExit
  })
  useEffect(() => {
    if (!finished || changing || speaking || paused || mic.text.trim()) return
    const timer = setTimeout(() => exitRef.current(), longWait ? BEEP_AFTER_MS : CLOSE_AFTER_MS)
    return () => clearTimeout(timer)
  }, [finished, changing, speaking, paused, longWait, mic.text])

  // Words heard before the mic was lost must not hold the close, or join what is said next.
  useEffect(() => {
    if (muted) clear()
  }, [muted, clear])

  const readTextbook = (open: boolean) => {
    setPaused(open)
    if (open) {
      hush()
      shut()
      clear()
    } else if (grading) say(ASK)
    else listen()
  }

  const stop = () => {
    hush()
    listen()
  }

  const toggleMic = () => {
    if (mic.on) {
      shut()
      clear()
      setMuted(true)
      return
    }
    setMuted(false)
    hush()
    listen()
  }

  const screenWarning = useWakeLock(true)
  // On the first card of hands-free only.
  const [firstKey] = useState(cardKey)
  useModal(viewRef, !paused, onExit)
  useEffect(() => {
    if (viewRef.current) viewRef.current.scrollTop = 0
  }, [cardKey, changing, finished])

  const heard = mic.text
  const listening = mic.on && !speaking
  const thinking = listening && !shown && !changing && !finished && !heard
  const tapStatus = changing ? 'Tap the right one' : grading ? 'Tap how well you knew it'
    : finished ? 'Your turn' : "Tap Show answer when you're ready"
  const status = speaking ? 'Speaking' : !listening ? tapStatus : thinking ? 'Take your time' : 'Listening'
  const bar = saved && !changing && <SavedGradeBar saved={saved} grades={CARD_GRADES} onChange={startChanging} />

  return createPortal(
    <div ref={viewRef} className="hf" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} hidden={paused}>
      <div className="hf-inner">
        <div className="hf-header">
          <h2 id={titleId}>Flashcard {changing && saved ? saved.number : number} of {total}</h2>
          <button type="button" className="hf-btn hf-exit" onClick={onExit}>Exit</button>
        </div>

        <div className="hf-body">
          {screenWarning && firstKey === cardKey && (
            <p className="hf-warn">
              Your screen may turn off, and that can stop Voice. Set it to stay on longer in your phone's settings.
            </p>
          )}
          {changing && saved ? (
            <>
              <p className="hf-stem">{saved.text}</p>
              <div className="hf-result">
                <h3>Saved as {savedLabel}</h3>
                <p>Say or tap the right one.{!finished ? ` Then flashcard ${number} starts again.` : ''}</p>
              </div>
            </>
          ) : finished ? (
            <>
              {bar}
              <p className="hf-stem">That was the last one.</p>
            </>
          ) : (
            <>
              {bar}
              <div className={`hf-card${shown ? ' shown' : ''}`}>
                {!shown && <h3>Question</h3>}
                <p className="hf-card-front">{card.front}</p>
                {shown && (
                  <div className="hf-card-back">
                    <h3>Answer</h3>
                    <p>{card.back}</p>
                  </div>
                )}
              </div>
              {/* Only once the answer is shown: the section name can give it away. */}
              {shown && (
                <ReadChapterButton
                  key={cardKey}
                  topic={topic}
                  text={`${card.front}\n${card.back}`}
                  source={card.source}
                  bare
                  onOpenChange={readTextbook}
                />
              )}
            </>
          )}
        </div>

        <div className="hf-foot hf-cards">
          {(speaking || listening) && <VoiceWave state={speaking ? 'speaking' : 'listening'} dark />}
          <p className="hf-status" role="status">{status}</p>
          {heard && <p className="hf-said">“{heard}”</p>}
          {thinking && (
            <p className="hf-said">
              {saved ? 'Say “show answer” or “change that”.' : "Say “show answer” when you're ready."}
            </p>
          )}
          {finished && !changing && (
            <>
              <p className="hf-said">{listening ? 'Say “change that”, or just wait.' : 'Tap Change, or just wait.'}</p>
              <p className="hf-hint">Hands-free closes by itself.</p>
            </>
          )}
          {unsaid && <p className="hf-said hf-problem" role="alert">Voice can't speak right now. The text is on screen.</p>}
          {mic.error && muted && <p className="hf-said hf-problem" role="alert">Voice can't use the mic. Tap instead.</p>}
          {!isSupported && <p className="hf-said">This browser can't listen. Tap instead.</p>}
          {changing && <GradeButtons grades={CARD_GRADES} current={saved?.value} ask="What should it be?" onGrade={doneChanging} />}
          {grading && !finished && (
            <GradeButtons grades={CARD_GRADES} ask={speaking || listening ? ASK : undefined} onGrade={grade} />
          )}
          {!shown && !changing && !finished && (
            <button type="button" className="hf-btn hf-primary" onClick={onReveal}>Show answer</button>
          )}
          <div className="hf-rounds">
            <RoundButton icon="repeat" label="Repeat" onClick={() => say(lastSaidRef.current)} />
            {speaking && <RoundButton icon="stop" label="Stop" onClick={stop} />}
            {!speaking && isSupported && (
              <RoundButton
                icon={mic.on ? 'mic' : 'micOff'}
                label={mic.on ? 'Mic is on' : 'Mic is off'}
                on={mic.on}
                onClick={toggleMic}
              />
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}
