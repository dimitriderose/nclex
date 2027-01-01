import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { applyVoiceChange } from '../../hooks/useSpeechRecognition'
import {
  loadNaturalVoices, naturalVoiceURI, naturalVoices, onNaturalVoices, selectedNaturalVoice,
} from '../../services/natural-voice'
import {
  englishVoices, isOnline, onSavedVoiceChange, saveVoiceURI, savedVoiceURI, voiceLabels,
} from '../../services/speech-voices'
import { Icon } from './icons'
import type { Pause } from './send-rules'
import { useModal } from './useModal'
import './VoiceSettings.css'

const ANSWER_LENGTHS = [
  { value: 'short', label: 'Short', description: 'A sentence or two' },
  { value: 'full', label: 'Full', description: 'Step by step' },
] as const
export type AnswerLength = (typeof ANSWER_LENGTHS)[number]['value']

const PAUSES: { value: Pause; label: string; description: string }[] = [
  { value: 'normal', label: 'Normal', description: '2 seconds' },
  { value: 'longer', label: 'Longer', description: '6 seconds' },
]

function voiceMaker({ name }: SpeechSynthesisVoice): string {
  if (/google/i.test(name)) return 'Google'
  return /microsoft/i.test(name) ? 'Microsoft' : "your browser's maker"
}

interface RowProps {
  group: string
  label: string
  description?: string
  checked: boolean
  onChoose: () => void
  onTry?: () => void
  tryDisabled?: boolean
}

function Row({ group, label, description, checked, onChoose, onTry, tryDisabled }: RowProps) {
  const id = useId()
  return (
    <div className={`voice-option${checked ? ' checked' : ''}`}>
      <label>
        <input type="radio" name={group} checked={checked} onChange={onChoose} />
        <span>
          <span className="voice-option-name" id={id}>{label}</span>
          {description && <span className="voice-option-about">{description}</span>}
        </span>
      </label>
      {onTry && (
        <button type="button" className="voice-try" aria-label={`Try it: ${label}`} disabled={tryDisabled} onClick={onTry}>
          Try it
        </button>
      )}
    </div>
  )
}

interface Props {
  open: boolean
  onClose: () => void
  answerLength: AnswerLength
  onAnswerLength: (value: AnswerLength) => void
  pause: Pause
  onPause: (value: Pause) => void
  /** Says a sample in that voice, without choosing it. */
  onTry: (voiceURI: string) => void
  /** Trying a voice would discard words not yet sent. */
  tryDisabled: boolean
}

/** Kept mounted while Voice is, so that a choice made in another tab takes effect at once. */
export function VoiceSettings({ open, onClose, answerLength, onAnswerLength, pause, onPause, onTry, tryDisabled }: Props) {
  const [voices, setVoices] = useState(englishVoices)
  const [voiceURI, setVoiceURI] = useState(savedVoiceURI)
  const natural = useSyncExternalStore(onNaturalVoices, naturalVoices)
  // Null until the student opens or closes the list themselves.
  const [expandedChoice, setExpandedChoice] = useState<boolean | null>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const voiceGroup = useId()
  const lengthGroup = useId()
  const pauseGroup = useId()
  const listId = useId()
  useModal(dialogRef, open, onClose)

  useEffect(() => {
    void loadNaturalVoices()
  }, [])

  // Browsers load their voices after the page, some in more than one batch.
  useEffect(() => {
    const synth = window.speechSynthesis
    const load = () => setVoices(englishVoices())
    load()
    synth?.addEventListener?.('voiceschanged', load)
    return () => synth?.removeEventListener?.('voiceschanged', load)
  }, [])

  useEffect(
    () => onSavedVoiceChange(() => {
      setVoiceURI(savedVoiceURI())
      applyVoiceChange()
    }),
    []
  )

  useEffect(() => {
    if (!open) setExpandedChoice(null)
  }, [open])

  if (!open) return null

  const chooseVoice = (uri: string) => {
    setVoiceURI(uri)
    saveVoiceURI(uri)
    applyVoiceChange()
  }

  const voice = voices.find((v) => v.voiceURI === voiceURI) ?? voices.find((v) => !isOnline(v))
  const noDeviceVoice = voices.length > 0 && voices.every(isOnline)
  const naturalVoice = selectedNaturalVoice()
  const shownVoice = naturalVoice ? naturalVoiceURI(naturalVoice) : voice?.voiceURI ?? ''
  const labels = voiceLabels(voices)
  const expanded = expandedChoice ?? (natural.length === 0 || (!naturalVoice && !!voice))

  const row = (uri: string, label: string, description?: string) => (
    <Row
      key={uri}
      group={voiceGroup}
      label={label}
      description={description}
      checked={shownVoice === uri}
      onChoose={() => chooseVoice(uri)}
      onTry={() => onTry(uri)}
      tryDisabled={tryDisabled}
    />
  )
  const browserVoices = (online: boolean, title: string) =>
    voices.some((v) => isOnline(v) === online) && (
      <div role="group" aria-label={title} className="voice-options">
        <h4>{title}</h4>
        {voices.map((v, i) => isOnline(v) === online && row(v.voiceURI, labels[i]))}
      </div>
    )

  return createPortal(
    <div className="voice-sheet-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={dialogRef} className="voice-sheet" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
        <div className="voice-sheet-header">
          <h2 id={titleId}>Voice settings</h2>
          <button type="button" className="voice-sheet-close" aria-label="Close" onClick={onClose}>
            <Icon name="close" size={20} />
          </button>
        </div>

        {(natural.length > 0 || voices.length >= 2 || noDeviceVoice) && (
          <>
            <h3>How Voice sounds</h3>
            <div role="radiogroup" aria-label="Voice" className="voice-options">
              {natural.length > 0 && (
                <div role="group" aria-label="Natural" className="voice-options">
                  {natural.map(({ id, name, description }) => row(naturalVoiceURI(id), name, description))}
                </div>
              )}
              {!voice && natural.length === 0 && row('', 'Browser default')}
              {voices.length > 0 && (
                <button
                  type="button"
                  className="voice-more"
                  aria-expanded={expanded}
                  aria-controls={listId}
                  onClick={() => setExpandedChoice(!expanded)}
                >
                  Voices on this device
                </button>
              )}
              <div id={listId} className="voice-options" hidden={!expanded}>
                {browserVoices(false, 'On this device')}
                {browserVoices(true, natural.length > 0 ? 'Online' : 'Online (more natural)')}
              </div>
            </div>
            {!naturalVoice && voice && isOnline(voice) && (
              <p className="voice-notice">This voice sends what Voice says to {voiceMaker(voice)}.</p>
            )}
            {!voice && noDeviceVoice && natural.length === 0 && (
              <p className="voice-notice">This browser's voice may send what Voice says to its maker.</p>
            )}
          </>
        )}

        <h3 id={`${lengthGroup}-title`}>Answer length</h3>
        <div className="voice-lengths" role="radiogroup" aria-labelledby={`${lengthGroup}-title`}>
          {ANSWER_LENGTHS.map(({ value, label, description }) => (
            <Row
              key={value}
              group={lengthGroup}
              label={label}
              description={description}
              checked={answerLength === value}
              onChoose={() => onAnswerLength(value)}
            />
          ))}
        </div>

        <h3 id={`${pauseGroup}-title`}>Pause before sending</h3>
        <div
          className="voice-lengths"
          role="radiogroup"
          aria-labelledby={`${pauseGroup}-title`}
          aria-describedby={`${pauseGroup}-note`}
        >
          {PAUSES.map(({ value, label, description }) => (
            <Row
              key={value}
              group={pauseGroup}
              label={label}
              description={description}
              checked={pause === value}
              onChoose={() => onPause(value)}
            />
          ))}
        </div>
        <p id={`${pauseGroup}-note`} className="voice-notice">
          For when Voice sends by itself. Short answers like "B" or "yes" always take 2 seconds.
        </p>
      </div>
    </div>,
    document.body,
  )
}
