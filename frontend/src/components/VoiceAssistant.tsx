import { useState, useCallback, useEffect, useId, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import type { RefObject } from 'react';
import { Link } from 'react-router-dom';
import {
  useSpeechRecognition, speak, stopSpeaking, applyVoiceChange, unlockDeviceVoice,
} from '../hooks/useSpeechRecognition';
import { apiFetch } from '../services/session';
import {
  confirmChoice, confirmDosage, isNextRequest, isWaitRequest, parseVoiceCommand, questionToSpeech, resultToSpeech,
  toVoiceQuestion,
} from '../services/question-speech';
import type { VoiceCommand } from '../services/question-speech';
import { beep, unlockBeep } from '../services/beep';
import {
  loadNaturalVoices, naturalVoiceURI, naturalVoices, onNaturalVoices, selectedNaturalVoice, wakeNaturalVoice,
} from '../services/natural-voice';
import {
  englishVoices, isOnline, onSavedVoiceChange, saveVoiceURI, savedVoiceURI, voiceLabels,
} from '../services/speech-voices';
import { CHAPTER_HREF } from '../services/textbook';
import type { TextbookChapter } from '../services/textbook';
import type { GeneratedQuestion } from '../types/content';
import type { AnswerResult, QuestionCardHandle } from './QuestionCard';
import { ChapterDrawer } from './ChapterDrawer';
import './VoiceAssistant.css';

const SEND_AFTER_MS = 2000;
const BEEP_AFTER_MS = 15_000;
/** The student asked for time. */
const WAIT_BEEP_AFTER_MS = 60_000;
const STOP_AFTER_BEEP_MS = 15_000;
const RESTART_DELAY_MS = 250;
const STOPPED_REPLY = "I've stopped listening. Tap Listen when you're ready.";
const VOICE_SAMPLE = "Hi, this is how I'll sound.";
const UNSAID_NOTICE = "Voice can't speak right now. The text is on screen.";

const ANSWER_LENGTH_KEY = 'voice-answer-length';
const ANSWER_LENGTHS = [
  { value: 'short', label: 'Short answers' },
  { value: 'full', label: 'Full answers' },
] as const;
type AnswerLength = (typeof ANSWER_LENGTHS)[number]['value'];

function savedAnswerLength(): AnswerLength {
  try {
    return localStorage.getItem(ANSWER_LENGTH_KEY) === 'full' ? 'full' : 'short';
  } catch {
    return 'short';
  }
}

function voiceMaker({ name }: SpeechSynthesisVoice): string {
  if (/google/i.test(name)) return 'Google';
  return /microsoft/i.test(name) ? 'Microsoft' : "your browser's maker";
}

interface Suggestion {
  kind: 'PRACTICE' | 'VIDEO' | 'CHAPTER';
  title: string;
  detail: string;
  url: string;
  /** For CHAPTER only. */
  chapter?: TextbookChapter;
}

// One leading slash only; browsers read a backslash as a slash and drop tabs and newlines.
const IN_APP_PATH = /^\/(?!\/)[^\\\s]*$/;

function isChapter(value: unknown): value is TextbookChapter {
  const { bookKey, bookTitle, title, href } = (value ?? {}) as Partial<Record<keyof TextbookChapter, unknown>>;
  return typeof bookKey === 'string' && typeof bookTitle === 'string' && typeof title === 'string'
    && typeof href === 'string' && CHAPTER_HREF.test(href);
}

/** The suggestions safe to open. An older server sends none. */
function toSuggestions(value: unknown): Suggestion[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is Suggestion => {
    const { kind, title, detail, url, chapter } = (item ?? {}) as Partial<Record<keyof Suggestion, unknown>>;
    if (typeof title !== 'string' || !title || typeof detail !== 'string' || typeof url !== 'string') return false;
    if (kind === 'VIDEO') return url.startsWith('https://www.youtube.com/');
    if (kind === 'CHAPTER') return isChapter(chapter);
    return kind === 'PRACTICE' && IN_APP_PATH.test(url);
  });
}

interface VoiceAssistantProps {
  /** Ignored when a question is given: it is active until there is a result. */
  isQuestionActive?: boolean;
  onResponse?: (response: string) => void;
  /** Left out where there are no questions; null while the next one loads. */
  question?: GeneratedQuestion | null;
  /** Tells apart two showings of a question; defaults to its id. */
  questionKey?: string;
  result?: AnswerResult | null;
  card?: RefObject<QuestionCardHandle>;
  onNext?: () => void;
  /** Why the next question could not be loaded; a new object for each failure. */
  loadError?: { message: string } | null;
  /** False while the panel is out of sight. */
  active?: boolean;
  /** On the Review screen a missed question is already in Review. */
  inReview?: boolean;
}

interface Message {
  role: 'user' | 'assistant';
  content: string;
  source?: string;
  suggestions?: Suggestion[];
}

/** A question Voice has asked, waiting for the student's answer. */
interface Pending {
  kind: 'confirm' | 'giveUp';
  /** It holds only while this is still the last thing Voice said. */
  text: string;
  taps: number;
}

export function VoiceAssistant({
  isQuestionActive, onResponse, question, questionKey, result = null, card, onNext, loadError, active = true,
  inReview = false,
}: VoiceAssistantProps) {
  const {
    isListening, transcript, error, isSupported, endCount,
    startListening, stopListening, cancelListening, resetTranscript,
  } = useSpeechRecognition();
  const [messages, setMessages] = useState<Message[]>([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [handsFree, setHandsFree] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  // Whether the last thing to be said could not be.
  const [unsaid, setUnsaid] = useState(false);
  const [answerLength, setAnswerLength] = useState(savedAnswerLength);
  const answerLengthName = useId();
  const [voices, setVoices] = useState(englishVoices);
  const [voiceURI, setVoiceURI] = useState(savedVoiceURI);
  const natural = useSyncExternalStore(onNaturalVoices, naturalVoices);
  const [reading, setReading] = useState<TextbookChapter | null>(null);
  const closeReading = useCallback(() => setReading(null), []);

  const inPractice = question !== undefined;
  const currentKey = question ? questionKey ?? question.id : null;

  // Speech, timer and fetch callbacks outlive the render that made them.
  const latest = useRef({ question, result, transcript, active, error });
  useLayoutEffect(() => {
    latest.current = { question, result, transcript, active, error };
  });
  // Only the turns Claude took part in, in pairs.
  const historyRef = useRef<Message[]>([]);
  const lastSaidRef = useRef<string | null>(null);
  const pendingRef = useRef<Pending | null>(null);
  const handsFreeRef = useRef(false);
  // Whether hands-free listens again after what is being said.
  const replyExpectedRef = useRef(false);
  // Changes with the question, so a reply to the previous one is dropped.
  const generationRef = useRef(0);
  // Changes when a suggestion is opened, so a reply still on its way is not read out.
  const leftRef = useRef(0);
  // Until when a mic the browser closes is reopened; null once it has been closed on purpose.
  const listenUntilRef = useRef<number | null>(null);
  const silenceTimerRef = useRef<ReturnType<typeof setTimeout>>();

  const closeMic = useCallback(() => {
    listenUntilRef.current = null;
    clearTimeout(silenceTimerRef.current);
    cancelListening();
  }, [cancelListening]);

  const quiet = useCallback(() => {
    stopSpeaking();
    setIsSpeaking(false);
  }, []);

  const clearTranscript = useCallback(() => {
    resetTranscript();
    latest.current.transcript = '';
  }, [resetTranscript]);

  const reply = useCallback((content: string, source?: string, suggestions?: Suggestion[]) => {
    setMessages((prev) => [...prev, { role: 'assistant', content, source, suggestions }]);
  }, []);

  const speakAloud = useCallback((text: string, then?: () => void) => {
    setIsSpeaking(true);
    speak(text, (failed) => {
      setIsSpeaking(false);
      setUnsaid(!!failed);
      then?.();
    });
  }, []);

  const openMic = useCallback((beepAfter: number = BEEP_AFTER_MS) => {
    if (!isSupported) return;
    quiet();
    clearTranscript();
    clearTimeout(silenceTimerRef.current);
    listenUntilRef.current = Date.now() + beepAfter + STOP_AFTER_BEEP_MS;
    // Words already heard are on their way to being sent.
    const silent = () => handsFreeRef.current && !latest.current.transcript.trim();
    silenceTimerRef.current = setTimeout(() => {
      if (!silent()) return;
      if (!latest.current.error) beep();
      silenceTimerRef.current = setTimeout(() => {
        if (!silent()) return;
        closeMic();
        if (latest.current.error) return;
        reply(STOPPED_REPLY);
        replyExpectedRef.current = false;
        speakAloud(STOPPED_REPLY);
      }, STOP_AFTER_BEEP_MS);
    }, beepAfter);
    startListening();
  }, [isSupported, quiet, clearTranscript, startListening, closeMic, reply, speakAloud]);

  // The mic and speech are never on together.
  const say = useCallback((text: string) => {
    closeMic();
    // Left over words must not be sent while, or after, this is read.
    clearTranscript();
    lastSaidRef.current = text;
    replyExpectedRef.current = true;
    speakAloud(text, () => {
      if (handsFreeRef.current) openMic();
    });
  }, [closeMic, clearTranscript, openMic, speakAloud]);

  /** A cancelled utterance never reports that it ended, so what follows it is done here. */
  const handleStopSpeaking = () => {
    quiet();
    if (handsFreeRef.current && replyExpectedRef.current) openMic();
  };

  useEffect(() => {
    void loadNaturalVoices();
  }, []);

  // Browsers load their voices after the page, some in more than one batch.
  useEffect(() => {
    const synth = window.speechSynthesis;
    const load = () => setVoices(englishVoices());
    load();
    synth?.addEventListener?.('voiceschanged', load);
    return () => synth?.removeEventListener?.('voiceschanged', load);
  }, []);

  useEffect(
    () => onSavedVoiceChange(() => {
      setVoiceURI(savedVoiceURI());
      applyVoiceChange();
    }),
    []
  );

  const chooseVoice = (uri: string) => {
    setVoiceURI(uri);
    saveVoiceURI(uri);
    applyVoiceChange();
  };

  const tryVoice = () => {
    // Listening now, or about to after what is being said.
    replyExpectedRef.current = listenUntilRef.current !== null || (isSpeaking && replyExpectedRef.current);
    closeMic();
    clearTranscript();
    // Asked for, so the natural voice is tried again even just after it failed.
    wakeNaturalVoice();
    speakAloud(VOICE_SAMPLE, () => {
      if (handsFreeRef.current && replyExpectedRef.current) openMic();
    });
  };

  const readAgain = () => {
    const { question, result } = latest.current;
    if (lastSaidRef.current) say(lastSaidRef.current);
    else if (question) say(result ? resultToSpeech(question, result) : questionToSpeech(question));
  };

  const respond = (text: string) => {
    reply(text);
    say(text);
  };

  const wait = () => {
    reply('OK. Take your time.');
    if (handsFreeRef.current) openMic(WAIT_BEEP_AFTER_MS);
  };

  const ask = (kind: Pending['kind'], text: string) => {
    pendingRef.current = { kind, text, taps: card?.current?.taps() ?? 0 };
    respond(text);
  };

  const submit = () => {
    if (!card?.current?.submit()) respond('Choose an answer first.');
  };

  /** Puts a choice on the card, then asks before it is submitted. */
  const choose = (question: GeneratedQuestion, ids: string[]) => {
    card?.current?.select(ids);
    if (ids.length > 0) ask('confirm', confirmChoice(question, ids));
    else respond("Nothing is selected. What's your answer?");
  };

  const runCommand = (command: VoiceCommand, question: GeneratedQuestion, pending: Pending | null) => {
    const selected = card?.current?.selection() ?? [];
    switch (command.type) {
      case 'select':
        choose(question, question.type === 'sata' ? [...new Set([...selected, ...command.ids])] : command.ids);
        break;
      case 'remove':
        choose(question, selected.filter((id) => !command.ids.includes(id)));
        break;
      case 'clear':
        card?.current?.setDosage('');
        choose(question, []);
        break;
      case 'dosage':
        card?.current?.setDosage(command.value);
        ask('confirm', confirmDosage(question, command.value));
        break;
      case 'wrongUnit':
        respond(`Give your answer in ${command.unit}.`);
        break;
      case 'submit':
        submit();
        break;
      case 'yes':
        // A tap since the question means "yes" was said about something else.
        if (card?.current?.taps() === pending?.taps) submit();
        else respond('Your answer on screen has changed. Say submit to send it.');
        break;
      case 'no':
        if (question.type !== 'sata') {
          card?.current?.select([]);
          card?.current?.setDosage('');
        }
        respond("OK. What's your answer?");
        break;
      case 'giveUp':
        // Picking an option since the offer withdraws it.
        if (command.confirms && pending?.kind === 'giveUp' && card?.current?.taps() === pending.taps) card.current.giveUp();
        else ask('giveUp', 'Want one guess first, or a hint? If not, say give up and I\'ll count this as missed'
          + `${inReview ? '' : ', put it in Review,'} and explain.`);
        break;
      case 'wait':
        pendingRef.current = pending;
        wait();
        break;
      case 'next':
        if (onNext) onNext();
        else respond('Grade yourself on the screen to move on.');
        break;
      case 'repeat':
        pendingRef.current = pending;
        readAgain();
        break;
      case 'readQuestion':
        say(questionToSpeech(question));
        break;
      case 'readExplanation':
        if (latest.current.result) say(resultToSpeech(question, latest.current.result));
        break;
    }
  };

  const handleSend = async () => {
    const { question, result, transcript } = latest.current;
    const text = transcript.trim();
    if (!text || isProcessing) return;

    closeMic();
    clearTranscript();
    setMessages((prev) => [...prev, { role: 'user', content: text }]);

    // Anything but the answer to it withdraws what Voice last asked.
    const asked = pendingRef.current;
    const pending = asked && asked.text === lastSaidRef.current ? asked : null;
    pendingRef.current = null;

    const command = question ? parseVoiceCommand(text, question, !!result, pending?.kind === 'confirm') : null;
    if (question && command) {
      runCommand(command, question, pending);
      return;
    }
    if (!question && isWaitRequest(text)) {
      wait();
      return;
    }
    if (!question && onNext && isNextRequest(text)) {
      onNext();
      return;
    }

    const offlineReply = 'Voice needs an internet connection to answer questions.'
      + (question ? ' I can still read the question aloud.' : '');
    const generation = generationRef.current;
    const left = leftRef.current;
    const stale = () => generation !== generationRef.current;
    // Submitted while waiting: the reply shows, without talking over the result.
    const overtaken = () => !result && !!latest.current.result;
    const answer = (content: string, source?: string, suggestions?: Suggestion[]) => {
      reply(content, source, suggestions);
      if (latest.current.active && left === leftRef.current && !overtaken()) say(content);
    };
    const unanswered = question ? !result : isQuestionActive ?? false;

    if (!navigator.onLine) {
      answer(offlineReply);
      return;
    }

    setIsProcessing(true);
    try {
      const res = await apiFetch('/api/voice/ask', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: text,
          isQuestionActive: unanswered,
          conversationHistory: historyRef.current.slice(-6),
          currentQuestion: question ? toVoiceQuestion(question, result) : undefined,
          answerLength,
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        }),
      });
      if (stale()) return;

      if (res.status === 429) {
        answer("You've reached the hourly limit for questions to Voice. Try again later.");
        return;
      }
      if (!res.ok) throw new Error('Request failed');
      const data = await res.json();
      if (stale()) return;

      const content = data.answer || 'I could not generate a response.';
      onResponse?.(content);
      if (data.answer && !data.error) {
        historyRef.current.push({ role: 'user', content: text }, { role: 'assistant', content });
      }
      // Asked before submitting: none are kept, even to show afterwards.
      answer(content, data.source, unanswered ? [] : toSuggestions(data.suggestions));
    } catch {
      if (stale()) return;
      answer(navigator.onLine ? 'Sorry, I encountered an error. Please try again.' : offlineReply);
    } finally {
      if (!stale()) setIsProcessing(false);
    }
  };

  // The list scrolls on its own; scrollIntoView would move the page away from the question.
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [messages, isProcessing]);

  const sendRef = useRef(handleSend);
  const respondRef = useRef(respond);
  useLayoutEffect(() => {
    sendRef.current = handleSend;
    respondRef.current = respond;
  });

  // A new question starts a new conversation.
  const shownKeyRef = useRef(currentKey);
  const readResultRef = useRef(result);
  useEffect(() => {
    if (shownKeyRef.current === currentKey) return;
    shownKeyRef.current = currentKey;
    readResultRef.current = null;
    generationRef.current++;
    closeMic();
    quiet();
    clearTranscript();
    historyRef.current = [];
    lastSaidRef.current = null;
    pendingRef.current = null;
    setMessages([]);
    setIsProcessing(false);
    setReading(null);
    const { question, active } = latest.current;
    if (handsFreeRef.current && question && active) say(questionToSpeech(question));
  }, [currentKey, closeMic, quiet, clearTranscript, say]);

  // After the effect above, which would cut this off.
  useEffect(() => {
    if (loadError && handsFreeRef.current && latest.current.active) say(loadError.message);
  }, [loadError, say]);

  useEffect(() => {
    if (readResultRef.current === result) return;
    readResultRef.current = result;
    const { question } = latest.current;
    if (!result || !question) return;
    lastSaidRef.current = null;
    pendingRef.current = null;
    // Giving up was promised an explanation, hands-free or not.
    if (result.gaveUp) respondRef.current(resultToSpeech(question, result));
    else if (handsFreeRef.current) say(resultToSpeech(question, result));
  }, [result, say]);

  useEffect(() => {
    if (active) return;
    handsFreeRef.current = false;
    setHandsFree(false);
    closeMic();
    quiet();
    setReading(null);
  }, [active, closeMic, quiet]);

  useEffect(() => {
    if (!handsFree || !transcript.trim() || isProcessing) return;
    const timer = setTimeout(() => sendRef.current(), SEND_AFTER_MS);
    return () => clearTimeout(timer);
  }, [transcript, handsFree, isProcessing]);

  // The browser gives up on silence after a few seconds, sooner than we do.
  useEffect(() => {
    const until = listenUntilRef.current;
    if (!endCount || !handsFreeRef.current || latest.current.error || until === null) return;
    if (latest.current.transcript.trim() || Date.now() >= until) return;
    const timer = setTimeout(() => {
      if (listenUntilRef.current === until) startListening();
    }, RESTART_DELAY_MS);
    return () => clearTimeout(timer);
  }, [endCount, startListening]);

  useEffect(
    () => () => {
      generationRef.current++;
      handsFreeRef.current = false;
      clearTimeout(silenceTimerRef.current);
      stopSpeaking();
    },
    []
  );

  const toggleHandsFree = (on: boolean) => {
    handsFreeRef.current = on;
    setHandsFree(on);
    clearTranscript();
    if (!on) {
      closeMic();
      quiet();
    } else if (question) {
      // Spoken straight from the tap, which some browsers require for speech.
      say(questionToSpeech(question));
    } else if (loadError) {
      say(loadError.message);
    }
  };

  const chooseAnswerLength = (value: AnswerLength) => {
    setAnswerLength(value);
    try {
      localStorage.setItem(ANSWER_LENGTH_KEY, value);
    } catch {
      // Storage is full or blocked: the choice lasts while Voice is open.
    }
  };

  const leave = () => {
    leftRef.current++;
    toggleHandsFree(false);
  };

  const handleStopListening = () => {
    listenUntilRef.current = null;
    clearTimeout(silenceTimerRef.current);
    stopListening();
  };

  const unsupported = 'Voice assistant requires a browser with Web Speech API support.';
  if (!isSupported && !inPractice) {
    return <div className="voice-unsupported">{unsupported}</div>;
  }

  const voice = voices.find((v) => v.voiceURI === voiceURI) ?? voices.find((v) => !isOnline(v));
  const noDeviceVoice = voices.length > 0 && voices.every(isOnline);
  const naturalVoice = selectedNaturalVoice();
  const shownVoice = naturalVoice ? naturalVoiceURI(naturalVoice) : voice?.voiceURI ?? '';
  const labels = voiceLabels(voices);
  const voiceOptions = (online: boolean) =>
    voices.map((v, i) => isOnline(v) === online && <option key={v.voiceURI} value={v.voiceURI}>{labels[i]}</option>);

  // Never beside an unanswered question.
  const showSuggestions = question ? !!result : inPractice || !isQuestionActive;

  return (
    // Browsers keep audio off until a tap.
    <div className="voice-assistant" onClickCapture={() => {
      unlockBeep();
      unlockDeviceVoice();
    }}>
      <div className="voice-header">
        <h3>NCLEX Voice Assistant</h3>
        <div className="voice-settings">
          <div className="answer-length" role="radiogroup" aria-label="Answer length">
            {ANSWER_LENGTHS.map(({ value, label }) => (
              <label key={value}>
                <input
                  type="radio"
                  name={answerLengthName}
                  checked={answerLength === value}
                  onChange={() => chooseAnswerLength(value)}
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
          <label className="hands-free-toggle">
            <input
              type="checkbox"
              checked={handsFree}
              onChange={(e) => toggleHandsFree(e.target.checked)}
            />
            Hands-free
          </label>
          {(natural.length > 0 || voices.length >= 2 || noDeviceVoice) && (
            <div className="voice-choice">
              <label>
                Voice
                <select value={shownVoice} onChange={(e) => chooseVoice(e.target.value)}>
                  {!voice && natural.length === 0 && <option value="">Browser default</option>}
                  {natural.length > 0 && (
                    <optgroup label="Natural">
                      {natural.map(({ id, name }) => <option key={id} value={naturalVoiceURI(id)}>{name}</option>)}
                    </optgroup>
                  )}
                  {voices.some((v) => !isOnline(v)) && <optgroup label="On this device">{voiceOptions(false)}</optgroup>}
                  {voices.some(isOnline) && (
                    <optgroup label={natural.length > 0 ? 'Online' : 'Online (more natural)'}>{voiceOptions(true)}</optgroup>
                  )}
                </select>
              </label>
              {/* Trying a voice would discard words not yet sent. */}
              <button type="button" onClick={tryVoice} disabled={!!transcript}>Try it</button>
              {!naturalVoice && voice && isOnline(voice) && <p>This voice sends what Voice says to {voiceMaker(voice)}.</p>}
              {!voice && noDeviceVoice && natural.length === 0 && <p>This browser's voice may send what Voice says to its maker.</p>}
            </div>
          )}
        </div>
      </div>

      {question && (
        <div className="voice-read">
          <button type="button" onClick={() => say(questionToSpeech(question))}>Read question</button>
          {result && (
            <button type="button" onClick={() => say(resultToSpeech(question, result))}>Read explanation</button>
          )}
        </div>
      )}

      <div className="voice-messages" ref={listRef}>
        {messages.length === 0 && (
          <div className="voice-empty">
            {isSupported ? 'Tap the mic and ask an NCLEX-related question.' : 'Tap Read question to hear it.'}
            {!inPractice && <p>Try "What am I weak on?" or "What should I study today?"</p>}
          </div>
        )}
        {messages.map((msg, i) => (
          <div key={i} className={`voice-msg voice-msg-${msg.role}`}>
            <div className="msg-content">{msg.content}</div>
            {msg.source && <div className="msg-source">Source: {msg.source}</div>}
            {showSuggestions && !!msg.suggestions?.length && (
              <ul className="voice-suggestions" aria-label="Suggestions">
                {msg.suggestions.map((s, j) => {
                  const body = (
                    <>
                      <span className="suggestion-title">{s.title}</span>
                      <span className="suggestion-detail">{s.detail}</span>
                    </>
                  );
                  return (
                    <li key={j}>
                      {s.kind === 'VIDEO' ? (
                        <a className="voice-suggestion" href={s.url} target="_blank" rel="noopener noreferrer" onClick={leave}>
                          {body}
                          <span className="suggestion-detail">Opens in a new tab</span>
                        </a>
                      ) : s.chapter ? (
                        <button
                          type="button"
                          className="voice-suggestion"
                          onClick={() => {
                            leave();
                            setReading(s.chapter!);
                          }}
                        >
                          {body}
                        </button>
                      ) : (
                        // The state makes Practice start over even when it is already at this address.
                        <Link className="voice-suggestion" to={s.url} state={{ suggestion: true }} onClick={leave}>
                          {body}
                        </Link>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        ))}
        {isProcessing && <div className="voice-msg voice-msg-assistant"><div className="msg-content typing">Thinking...</div></div>}
      </div>

      {transcript && (
        <div className="voice-transcript">
          <p>{transcript}</p>
        </div>
      )}

      {error && <div className="voice-error">{error}</div>}

      {unsaid && <div className="voice-error" role="status">{UNSAID_NOTICE}</div>}

      {!isSupported && <div className="voice-unsupported">{unsupported}</div>}

      <div className="voice-controls">
        {isSupported && (
          <button
            className={`mic-btn${isListening ? ' listening' : ''}`}
            onClick={isListening ? handleStopListening : () => openMic()}
            disabled={isProcessing}
          >
            {isListening ? '\u23F8 Stop' : '\uD83C\uDF99 Listen'}
          </button>
        )}

        {transcript && (
          <button className="send-btn" onClick={handleSend} disabled={isProcessing}>
            Send
          </button>
        )}

        {isSpeaking && (
          <button className="stop-speak-btn" onClick={handleStopSpeaking}>
            Stop Speaking
          </button>
        )}
      </div>

      {reading && showSuggestions && (
        // The key makes it start over at the new chapter.
        <ChapterDrawer key={`${reading.bookKey}/${reading.href}`} chapter={reading} onClose={closeReading} />
      )}
    </div>
  );
}
