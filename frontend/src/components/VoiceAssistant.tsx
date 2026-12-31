import { useState, useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import type { ReactNode, RefObject } from 'react';
import {
  useSpeechRecognition, speak, stopSpeaking, unlockDeviceVoice,
} from '../hooks/useSpeechRecognition';
import { apiFetch } from '../services/session';
import {
  confirmChoice, confirmDosage, isNextRequest, isWaitRequest, parseVoiceCommand, questionToSpeech, resultToSpeech,
  toVoiceQuestion,
} from '../services/question-speech';
import type { VoiceCommand } from '../services/question-speech';
import { beep, unlockBeep } from '../services/beep';
import { wakeNaturalVoice } from '../services/natural-voice';
import type { TextbookChapter } from '../services/textbook';
import type { GeneratedQuestion } from '../types/content';
import type { AnswerResult, QuestionCardHandle } from './QuestionCard';
import { ChapterDrawer } from './ChapterDrawer';
import { HandsFreeView } from './voice/HandsFreeView';
import { QUESTION_GRADES } from './voice/grades';
import { Icon } from './voice/icons';
import { toSuggestions } from './voice/suggestions';
import type { Message, Suggestion } from './voice/suggestions';
import { VoiceConversation } from './voice/VoiceConversation';
import { VoiceSettings } from './voice/VoiceSettings';
import type { AnswerLength } from './voice/VoiceSettings';
import './VoiceAssistant.css';

const SEND_AFTER_MS = 2000;
const BEEP_AFTER_MS = 15_000;
/** The student asked for time. */
const WAIT_BEEP_AFTER_MS = 60_000;
const STOP_AFTER_BEEP_MS = 15_000;
const RESTART_DELAY_MS = 250;
const STOPPED_REPLY = "I've stopped listening. Tap to talk when you're ready.";
const VOICE_SAMPLE = "Hi, this is how I'll sound.";
const UNSAID_NOTICE = "Voice can't speak right now. The text is on screen.";
const UNSUPPORTED = "This browser has no Web Speech API support, so Voice can't listen. Type your question instead.";
const privacyNote = (
  <p className="voice-privacy">
    Your browser may send your voice to its maker to turn it into text. Your words and a summary of your progress go
    to Claude, an AI made by Anthropic.
  </p>
);
const STARTERS = [
  'What am I weak on?',
  'What should I study today?',
  'Quiz me on heart failure drugs',
  'Explain digoxin toxicity',
];

const ANSWER_LENGTH_KEY = 'voice-answer-length';

function savedAnswerLength(): AnswerLength {
  try {
    return localStorage.getItem(ANSWER_LENGTH_KEY) === 'full' ? 'full' : 'short';
  } catch {
    return 'short';
  }
}

interface VoiceAssistantProps {
  /** Ignored when a question is given: it is active until there is a result. */
  isQuestionActive?: boolean;
  onResponse?: (response: string) => void;
  /** Left out where there are no questions; null while the next one loads. */
  question?: GeneratedQuestion | null;
  /** Tells apart two showings of a question; defaults to its id. */
  questionKey?: string;
  /** Shown in hands-free practice. */
  questionNumber?: number;
  result?: AnswerResult | null;
  card?: RefObject<QuestionCardHandle>;
  onNext?: () => void;
  /** On Review, once answered: grading in hands-free practice. */
  onGrade?: (grade: number) => void;
  /** Why the next question could not be loaded; a new object for each failure. */
  loadError?: { message: string } | null;
  /** False while the panel is out of sight. */
  active?: boolean;
  /** On the Review screen a missed question is already in Review. */
  inReview?: boolean;
  /** Turns hands-free on as Voice opens. */
  startHandsFree?: boolean;
  /** Where Voice is a panel: closes it. */
  onClose?: () => void;
  /** Where there are no questions: the way to hands-free practice. */
  practiceCard?: ReactNode;
}

/** A question Voice has asked, waiting for the student's answer. */
interface Pending {
  kind: 'confirm' | 'giveUp';
  /** It holds only while this is still the last thing Voice said. */
  text: string;
  taps: number;
}

export function VoiceAssistant({
  isQuestionActive, onResponse, question, questionKey, result = null, card, onNext, onGrade, loadError, active = true,
  inReview = false, questionNumber, startHandsFree = false, onClose, practiceCard,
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
  const [settingsOpen, setSettingsOpen] = useState(false);
  const closeSettings = useCallback(() => setSettingsOpen(false), []);
  // What is in the text box, typed or corrected.
  const [draft, setDraft] = useState('');
  // Whether the mic is meant to be open: the browser closes it now and then, and it is reopened.
  const [micWanted, setMicWanted] = useState(false);
  // What is chosen on the card, for hands-free practice.
  const [picked, setPicked] = useState<{ ids: string[]; dosage: string }>({ ids: [], dosage: '' });
  // How many messages came before the result, or read it out: hands-free no longer shows those.
  const [beforeResult, setBeforeResult] = useState(0);
  // Whether an option was tapped while a reply was on its way, to be asked about after it.
  const tappedRef = useRef(false);
  const [reading, setReading] = useState<TextbookChapter | null>(null);
  const closeReading = useCallback(() => setReading(null), []);

  const inPractice = question !== undefined;
  const currentKey = question ? questionKey ?? question.id : null;

  // Speech, timer and fetch callbacks outlive the render that made them.
  const latest = useRef({ question, result, transcript, active, error, draft, messages });
  useLayoutEffect(() => {
    latest.current = { question, result, transcript, active, error, draft, messages };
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
    setMicWanted(false);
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

  const speakAloud = useCallback((text: string, then?: () => void, voiceURI?: string) => {
    setIsSpeaking(true);
    speak(text, (failed) => {
      setIsSpeaking(false);
      setUnsaid(!!failed);
      then?.();
    }, voiceURI);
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
    setMicWanted(true);
    startListening();
  }, [isSupported, quiet, clearTranscript, startListening, closeMic, reply, speakAloud]);

  /** Hands-free listens again, unless something typed is still waiting to be sent. */
  const listenAgain = useCallback(() => {
    if (handsFreeRef.current && !latest.current.draft.trim()) openMic();
  }, [openMic]);

  // The mic and speech are never on together. "Repeat" says "text" again, without any lead-in.
  const say = useCallback((text: string, leadIn?: string) => {
    closeMic();
    // Left over words must not be sent while, or after, this is read.
    clearTranscript();
    lastSaidRef.current = text;
    replyExpectedRef.current = true;
    speakAloud(leadIn ? `${leadIn} ${text}` : text, listenAgain);
  }, [closeMic, clearTranscript, listenAgain, speakAloud]);

  /** A cancelled utterance never reports that it ended, so what follows it is done here. */
  const handleStopSpeaking = () => {
    quiet();
    if (replyExpectedRef.current) listenAgain();
  };

  /** Says a sample in one voice, without choosing it. */
  const tryVoice = (voiceURI: string) => {
    // Listening now, or about to after what is being said.
    replyExpectedRef.current = listenUntilRef.current !== null || (isSpeaking && replyExpectedRef.current);
    closeMic();
    clearTranscript();
    // Asked for, so the natural voice is tried again even just after it failed.
    wakeNaturalVoice();
    speakAloud(VOICE_SAMPLE, () => {
      if (replyExpectedRef.current) listenAgain();
    }, voiceURI);
  };

  const readAgain = () => {
    const { question, result } = latest.current;
    if (lastSaidRef.current) say(lastSaidRef.current);
    else if (question) say(result ? resultToSpeech(question, result) : questionToSpeech(question));
  };

  const respond = (text: string, leadIn?: string) => {
    reply(text);
    say(text, leadIn);
  };

  const wait = () => {
    reply('OK. Take your time.');
    if (handsFreeRef.current) openMic(WAIT_BEEP_AFTER_MS);
  };

  const ask = (kind: Pending['kind'], text: string, leadIn?: string) => {
    pendingRef.current = { kind, text, taps: card?.current?.taps() ?? 0 };
    respond(text, leadIn);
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
        else respond(inReview
          ? `Choose ${QUESTION_GRADES.map((g) => g.label).join(', ').replace(/, ([^,]*)$/, ' or $1')} on the screen to move on.`
          : 'Grade yourself on the screen to move on.');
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

  /** Spoken, typed and tapped words all go this way. */
  const handleSend = async (words = latest.current.transcript) => {
    const { question, result } = latest.current;
    const text = words.trim();
    if (!text || isProcessing) return;

    closeMic();
    quiet();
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
      if (!latest.current.active || left !== leftRef.current || overtaken()) return;
      // An option tapped meanwhile is asked about now, so that "yes" submits it.
      const ids = tappedRef.current && !latest.current.result ? card?.current?.selection() ?? [] : [];
      if (question && ids.length > 0) ask('confirm', confirmChoice(question, ids), content);
      else say(content);
    };
    const unanswered = question ? !result : isQuestionActive ?? false;

    if (!navigator.onLine) {
      answer(offlineReply);
      return;
    }

    setIsProcessing(true);
    tappedRef.current = false;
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
    // Not before anything is said: the start of the screen is read from the top.
    if (listRef.current && messages.length > 0) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [messages, isProcessing, isSpeaking]);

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
    setDraft('');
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
    // Giving up adds one message, which reads the result out.
    setBeforeResult(latest.current.messages.length + (result.gaveUp ? 1 : 0));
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
    setSettingsOpen(false);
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
    setMicWanted(false);
    replyExpectedRef.current = false;
    stopListening();
  };

  // After the effects above: in development they are run twice over, and the first run ends speech.
  const toggleRef = useRef(toggleHandsFree);
  useLayoutEffect(() => {
    toggleRef.current = toggleHandsFree;
  });
  useEffect(() => {
    if (startHandsFree) toggleRef.current(true);
  }, [startHandsFree]);

  // The card holds the answer chosen. Read after it has drawn what Voice or a tap put there.
  useEffect(() => {
    if (!handsFree) return;
    const ids = card?.current?.selection() ?? [];
    const dosage = card?.current?.dosage() ?? '';
    setPicked((prev) => (prev.dosage === dosage && prev.ids.join() === ids.join() ? prev : { ids, dosage }));
    // Everything that changes it adds a message or comes with a new question or result.
  }, [handsFree, card, messages, result, currentKey]);

  const pick = (id: string) => {
    if (!question) return;
    const ids = question.type !== 'sata' ? [id]
      : picked.ids.includes(id) ? picked.ids.filter((other) => other !== id) : [...picked.ids, id];
    // Asking now would be talked over by the reply on its way.
    if (isProcessing) {
      card?.current?.select(ids);
      tappedRef.current = true;
      setPicked((prev) => ({ ...prev, ids }));
      return;
    }
    // Asked about, as when the letter is said.
    choose(question, ids);
  };

  const typeDosage = (value: string) => {
    card?.current?.setDosage(value);
    setPicked((prev) => ({ ...prev, dosage: value }));
    // Counted as a change on screen: "yes" must not send what was not read back.
    if (pendingRef.current) pendingRef.current = { ...pendingRef.current, taps: -1 };
  };

  const sendBox = () => {
    if (isProcessing) return;
    const words = transcript || draft;
    if (!transcript) {
      // Sent: not to keep the mic shut.
      latest.current.draft = '';
      setDraft('');
    }
    void handleSend(words);
  };

  // Words being heard show in the box. Editing them makes them typed, and closes the mic.
  const boxText = transcript || draft;
  const editBox = (value: string) => {
    closeMic();
    clearTranscript();
    setDraft(value);
    // Emptied: hands-free carries on, unless Voice is still busy and will do so afterwards.
    const emptied = !!boxText.trim() && !value.trim();
    latest.current.draft = value;
    if (emptied && replyExpectedRef.current && !isSpeaking && !isProcessing) listenAgain();
  };

  const boxRef = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    box.style.height = '';
    if (box.scrollHeight > box.clientHeight) box.style.height = `${box.scrollHeight + 2}px`;
  }, [boxText]);

  // Never beside an unanswered question.
  const showSuggestions = question ? !!result : inPractice || !isQuestionActive;
  const fullScreen = handsFree && inPractice;

  return (
    // Browsers keep audio off until a tap.
    <section
      className={`voice-assistant ${inPractice ? 'voice-panel' : 'voice-full'}`}
      aria-label="Voice assistant"
      onClickCapture={() => {
        unlockBeep();
        unlockDeviceVoice();
      }}
    >
      <div className="voice-header">
        {inPractice ? <h2>Voice</h2> : <h1>Voice</h1>}
        {inPractice && (
          <label className="voice-pill voice-hands-free-toggle">
            <input type="checkbox" checked={handsFree} onChange={(e) => toggleHandsFree(e.target.checked)} />
            Hands-free
          </label>
        )}
        <button
          type="button"
          className="voice-pill"
          aria-label="Voice settings"
          aria-haspopup="dialog"
          onClick={(e) => {
            // Safari does not focus a clicked button, and focus returns here.
            e.currentTarget.focus();
            setSettingsOpen(true);
          }}
        >
          <Icon name="settings" />
          {inPractice ? 'Settings' : 'Voice settings'}
        </button>
        {onClose && (
          <button type="button" className="voice-close" aria-label="Close Voice" onClick={onClose}>
            <Icon name="close" size={20} />
          </button>
        )}
      </div>

      <div className="voice-messages" ref={listRef}>
        {question && (
          <div className="voice-read">
            <button type="button" className="voice-pill" onClick={() => say(questionToSpeech(question))}>Read question</button>
            {result && (
              <button type="button" className="voice-pill" onClick={() => say(resultToSpeech(question, result))}>
                Read explanation
              </button>
            )}
          </div>
        )}
        {!inPractice && handsFree && (
          <p className="voice-on">
            Hands-free is on.
            <button type="button" className="voice-pill" onClick={() => toggleHandsFree(false)}>Turn off</button>
          </p>
        )}
        {messages.length === 0 && (inPractice ? (
          <>
            <p className="voice-intro">
              {isSupported ? 'Tap to talk, or type a question about this one.' : 'Tap Read question to hear it, or type a question.'}
            </p>
            {privacyNote}
          </>
        ) : (
          <div className="voice-start">
            <p className="voice-intro">Ask about any NCLEX topic, or start with one of these.</p>
            {privacyNote}
            <div className="voice-starters">
              {STARTERS.map((starter) => (
                <button key={starter} type="button" onClick={() => void handleSend(starter)}>
                  {starter}
                  <Icon name="chevron" size={16} />
                </button>
              ))}
            </div>
            {practiceCard}
          </div>
        ))}
        <VoiceConversation
          messages={messages}
          thinking={isProcessing}
          showSuggestions={showSuggestions}
          onLeave={leave}
          onRead={setReading}
        />
        {isSpeaking && (
          <button type="button" className="voice-pill voice-stop" onClick={handleStopSpeaking}>
            <Icon name="stop" />
            Stop speaking
          </button>
        )}
      </div>

      <div className="voice-bar">
        {error && <div className="voice-error" role="alert">{error}</div>}
        {unsaid && <div className="voice-error" role="status">{UNSAID_NOTICE}</div>}
        {!isSupported && <div className="voice-unsupported">{UNSUPPORTED}</div>}
        {isSupported && (
          <button
            type="button"
            className={`voice-talk${isListening ? ' listening' : ''}`}
            onClick={() => {
              if (isListening) {
                handleStopListening();
                return;
              }
              latest.current.draft = '';
              setDraft('');
              openMic();
            }}
            disabled={isProcessing}
          >
            <Icon name={isListening ? 'stop' : 'mic'} size={22} />
            {isListening ? 'Stop listening' : 'Tap to talk'}
          </button>
        )}
        <form
          className="voice-type"
          onSubmit={(e) => {
            e.preventDefault();
            sendBox();
          }}
        >
          <textarea
            ref={boxRef}
            rows={1}
            aria-label="Type a question"
            placeholder="Or type a question"
            enterKeyHint="send"
            value={boxText}
            onChange={(e) => editBox(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
              e.preventDefault();
              // Enter is a tap too.
              unlockBeep();
              unlockDeviceVoice();
              sendBox();
            }}
          />
          <button type="submit" aria-label="Send" disabled={isProcessing || !boxText}>
            <Icon name="send" size={20} />
          </button>
        </form>
      </div>

      <VoiceSettings
        open={settingsOpen}
        onClose={closeSettings}
        answerLength={answerLength}
        onAnswerLength={chooseAnswerLength}
        onTry={tryVoice}
        tryDisabled={!!transcript}
        handsFree={inPractice ? undefined : { on: handsFree, toggle: toggleHandsFree }}
      />

      {fullScreen && (
        <HandsFreeView
          question={question}
          questionNumber={questionNumber}
          result={result}
          picked={picked}
          status={isProcessing ? 'Thinking' : isSpeaking ? 'Speaking'
            : isListening || (micWanted && !error) ? 'Listening' : 'Your turn'}
          heard={transcript}
          lastMessage={result && messages.length <= beforeResult ? undefined : messages[messages.length - 1]}
          loadError={loadError?.message}
          notice={error ?? (unsaid ? UNSAID_NOTICE : null)}
          canListen={isSupported}
          onPick={pick}
          onDosage={typeDosage}
          onSubmit={submit}
          onTalk={() => openMic()}
          onStopSpeaking={handleStopSpeaking}
          onRepeat={readAgain}
          onWait={wait}
          onGrade={onGrade}
          inReview={inReview}
          onNext={onNext}
          onExit={() => toggleHandsFree(false)}
        />
      )}

      {reading && showSuggestions && (
        // The key makes it start over at the new chapter.
        <ChapterDrawer key={`${reading.bookKey}/${reading.href}`} chapter={reading} onClose={closeReading} />
      )}
    </section>
  );
}
