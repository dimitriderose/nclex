import { useState, useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import type { RefObject } from 'react';
import { useSpeechRecognition, speak, stopSpeaking } from '../hooks/useSpeechRecognition';
import { apiFetch } from '../services/session';
import {
  confirmChoice, confirmDosage, isNextRequest, isWaitRequest, parseVoiceCommand, questionToSpeech, resultToSpeech,
  toVoiceQuestion,
} from '../services/question-speech';
import type { VoiceCommand } from '../services/question-speech';
import { beep, unlockBeep } from '../services/beep';
import type { GeneratedQuestion } from '../types/content';
import type { AnswerResult, QuestionCardHandle } from './QuestionCard';
import './VoiceAssistant.css';

const SEND_AFTER_MS = 2000;
const BEEP_AFTER_MS = 15_000;
/** The student asked for time. */
const WAIT_BEEP_AFTER_MS = 60_000;
const STOP_AFTER_BEEP_MS = 15_000;
const RESTART_DELAY_MS = 250;
const STOPPED_REPLY = "I've stopped listening. Tap Listen when you're ready.";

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

  const reply = useCallback((content: string, source?: string) => {
    setMessages((prev) => [...prev, { role: 'assistant', content, source }]);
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
        setIsSpeaking(true);
        speak(STOPPED_REPLY, () => setIsSpeaking(false));
      }, STOP_AFTER_BEEP_MS);
    }, beepAfter);
    startListening();
  }, [isSupported, quiet, clearTranscript, startListening, closeMic, reply]);

  // The mic and speech are never on together.
  const say = useCallback((text: string) => {
    closeMic();
    // Left over words must not be sent while, or after, this is read.
    clearTranscript();
    lastSaidRef.current = text;
    replyExpectedRef.current = true;
    setIsSpeaking(true);
    speak(text, () => {
      setIsSpeaking(false);
      if (handsFreeRef.current) openMic();
    });
  }, [closeMic, clearTranscript, openMic]);

  /** A cancelled utterance never reports that it ended, so what follows it is done here. */
  const handleStopSpeaking = () => {
    quiet();
    if (handsFreeRef.current && replyExpectedRef.current) openMic();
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
    const stale = () => generation !== generationRef.current;
    // Submitted while waiting: the reply shows, without talking over the result.
    const overtaken = () => !result && !!latest.current.result;
    const answer = (content: string, source?: string) => {
      reply(content, source);
      if (latest.current.active && !overtaken()) say(content);
    };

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
          isQuestionActive: question ? !result : isQuestionActive ?? false,
          conversationHistory: historyRef.current.slice(-6),
          currentQuestion: question ? toVoiceQuestion(question, result) : undefined,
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
      answer(content, data.source);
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
    if (on) unlockBeep();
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

  const handleStopListening = () => {
    listenUntilRef.current = null;
    clearTimeout(silenceTimerRef.current);
    stopListening();
  };

  const unsupported = 'Voice assistant requires a browser with Web Speech API support.';
  if (!isSupported && !inPractice) {
    return <div className="voice-unsupported">{unsupported}</div>;
  }

  return (
    <div className="voice-assistant">
      <div className="voice-header">
        <h3>NCLEX Voice Assistant</h3>
        <label className="hands-free-toggle">
          <input
            type="checkbox"
            checked={handsFree}
            onChange={(e) => toggleHandsFree(e.target.checked)}
          />
          Hands-free
        </label>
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
          </div>
        )}
        {messages.map((msg, i) => (
          <div key={i} className={`voice-msg voice-msg-${msg.role}`}>
            <div className="msg-content">{msg.content}</div>
            {msg.source && <div className="msg-source">Source: {msg.source}</div>}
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
    </div>
  );
}
