import { useState, useCallback, useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import type { ReactNode, RefObject } from 'react';
import { phraseBeingSaid, speak, stopSpeaking, unlockDeviceVoice } from '../hooks/useSpeechRecognition';
import { apiFetch } from '../services/session';
import { connectionLoss } from '../services/connection';
import type { Connection } from '../services/connection';
import { offlineBank } from '../services/offline-bank';
import {
  confirmChoice, confirmDosage, isNextRequest, isWaitRequest, parseVoiceCommand, questionToSpeech, resultToSpeech,
  toVoiceQuestion,
} from '../services/question-speech';
import type { VoiceCommand } from '../services/question-speech';
import { beep, unlockBeep } from '../services/beep';
import { onReadingStarted } from '../services/one-voice';
import { naturalSpeaking, onNaturalSpeaking, wakeNaturalVoice } from '../services/natural-voice';
import { canInterrupt, listenForInterrupt } from '../services/talk-to-interrupt';
import type { TextbookChapter } from '../services/textbook';
import type { GeneratedQuestion } from '../types/content';
import type { AnswerResult, QuestionCardHandle } from './QuestionCard';
import { useWakeLock } from '../hooks/useWakeLock';
import { ChapterDrawer } from './ChapterDrawer';
import { HandsFreeView } from './voice/HandsFreeView';
import { gradeChoices, isChangeRequest, isStrayPhrase, parseGrade, QUESTION_GRADES } from './voice/grades';
import type { SavedGrade } from './voice/grades';
import { Icon } from './voice/icons';
import { toSuggestions } from './voice/suggestions';
import type { Message, Suggestion } from './voice/suggestions';
import {
  hasTalked, noteTalked, saveAnswerLength, saveAutoSend, savedAnswerLength, savedAutoSend, savedPause, savePause,
} from './voice/preferences';
import { barStatus, listeningText, QUIET_MS, sendDelay, WAIT_SEND_MS } from './voice/send-rules';
import type { Pause } from './voice/send-rules';
import { useRefState, useVoiceMic } from './voice/useVoiceMic';
import { VoiceBar } from './voice/VoiceBar';
import { VoiceConversation } from './voice/VoiceConversation';
import { VoiceSettings } from './voice/VoiceSettings';
import type { AnswerLength } from './voice/VoiceSettings';
import './VoiceAssistant.css';

const BEEP_AFTER_MS = 15_000;
/** The student asked for time. */
const WAIT_BEEP_AFTER_MS = 60_000;
const STOP_AFTER_BEEP_MS = 15_000;
const STOPPED_REPLY = "I've stopped listening. Tap the mic when you're ready.";
/** How long hands-free listens for "change that" after the last grade, before it closes. */
const CLOSE_AFTER_MS = 12_000;
const CHOICES = gradeChoices(QUESTION_GRADES);
const GRADE_ASK = `How well did you know this? Say ${CHOICES}.`;
const GRADE_AGAIN = `So, ${CHOICES}?`;
const NOT_CAUGHT = `I didn't catch that. ${CHOICES}?`;
const LAST_ONE = 'That was the last one.';
const VOICE_SAMPLE = "Hi, this is how I'll sound.";
const UNSAID_NOTICE = "Voice can't speak right now. The text is on screen.";
const UNSUPPORTED = "This browser has no Web Speech API support, so Voice can't listen. Type your question instead.";
// Why no answer came: the student's internet, our server, or the AI behind it.
type Failure = Exclude<Connection, 'online'> | 'ai-down';
const FAILURES: Record<Failure, string> = {
  offline: "You're offline, so I can't answer that.",
  'server-down': "I can't reach the server right now.",
  'ai-down': "I can't answer right now. The AI service isn't responding.",
};
const privacyNote = (
  <p className="voice-privacy">
    Your browser may send your voice to its maker to turn it into text. Your words and a summary of your progress go
    to Claude, an AI made by Anthropic. While the mic is on, it may also hear people near you.
  </p>
);
const STARTERS = [
  'What am I weak on?',
  'What should I study today?',
  'Quiz me on heart failure drugs',
  'Explain digoxin toxicity',
];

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
  /** On Review, the last grade saved, while it can be changed. */
  saved?: SavedGrade;
  onChangeGrade?: (grade: number) => void;
  /** The last question has been graded: hands-free listens once more, then closes. */
  finished?: boolean;
  onFinished?: () => void;
  /** Once today's plan topic is done: what to say, and what "next" then does. */
  plan?: { note: string; onNext?: () => void };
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

/**
 * The one question not yet answered on screen: waiting for its reply, or holding it (`deliver`)
 * for as long as words heard since it was sent are unsent. Those words are joined to it.
 */
interface Asked {
  text: string;
  message: Message;
  request: AbortController;
  /** Its reply is to be shown without being said: the student has moved on from hearing it. */
  silent: boolean;
  deliver?: (silent: boolean) => void;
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
  inReview = false, questionNumber, startHandsFree = false, onClose, practiceCard, saved, onChangeGrade,
  finished = false, onFinished, plan,
}: VoiceAssistantProps) {
  // The mic could not be kept open, or the student closed it.
  const [held, heldRef, setHeld] = useRefState(false);
  const silenceTimerRef = useRef<ReturnType<typeof setTimeout>>();
  // The student turned the mic off. Only they turn it on again.
  const mutedRef = useRef(false);
  const mic = useVoiceMic(useCallback(() => {
    clearTimeout(silenceTimerRef.current);
    setHeld(true);
  }, [setHeld]));
  const { isSupported, error, transcript } = mic;
  // These keep their identity from one render to the next.
  const {
    words: micWords, shut: shutMic, clear: clearMic, open: openRecognition, off: micOff, add: addWords, mark: markWords, newWords, countFromNow, onRef: micOnRef, lastWordAt, edit: editWords, take: takeWords, flush: flushWords,
  } = mic;
  const [messages, setMessages] = useState<Message[]>([]);
  const [isProcessing, setIsProcessing] = useState(false);
  // The mic cycle: words send by themselves, and Voice listens again after speaking.
  const [conversation, conversationRef, setConversation] = useRefState(false);
  // Practice without looking or touching, in the panel only. It is always a conversation.
  const [handsFree, handsFreeRef, setHandsFree] = useRefState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  // Counts what has been said, so that each speech is listened over afresh.
  const [speechNumber, setSpeechNumber] = useState(0);
  const [interrupting, setInterrupting] = useState(false);
  const naturalVoice = useSyncExternalStore(onNaturalSpeaking, naturalSpeaking);
  // Whether the last thing to be said could not be.
  const [unsaid, setUnsaid] = useState(false);
  const [answerLength, setAnswerLength] = useState(savedAnswerLength);
  const [autoSend, setAutoSend] = useState(savedAutoSend);
  const [pause, setPause] = useState(savedPause);
  // When "Wait" was tapped in hands-free with words to keep.
  const [waitedAt, setWaitedAt] = useState(0);
  const [quietEnded, setQuietEnded] = useState(false);
  // Counts the commands after which the mic may need opening again.
  const [resume, setResume] = useState(0);
  const [talked, setTalked] = useState(hasTalked);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const closeSettings = useCallback(() => setSettingsOpen(false), []);
  // What is chosen on the card, for hands-free practice.
  const [picked, setPicked] = useState<{ ids: string[]; dosage: string }>({ ids: [], dosage: '' });
  // How many messages came before the result, or read it out: hands-free no longer shows those.
  const [beforeResult, setBeforeResult] = useState(0);
  // Whether an option was tapped while a reply was on its way, to be asked about after it.
  const tappedRef = useRef(false);
  const [reading, setReading] = useState<TextbookChapter | null>(null);
  const closeReading = useCallback(() => setReading(null), []);
  // The student is changing the grade just saved.
  const [changing, changingRef, setChanging] = useRefState(false);
  // The textbook is open from hands-free, which waits for it to close.
  const [paused, setPaused] = useState(false);
  // "Wait" after the last grade puts off closing.
  const [longWait, setLongWait] = useState(false);
  // How the grade just given is read back, ahead of whatever comes next.
  const readBackRef = useRef<string>();
  // Only the first grade is followed by how to change it.
  const toldRef = useRef(false);

  const inPractice = question !== undefined;
  const currentKey = question ? questionKey ?? question.id : null;

  // Speech, timer and fetch callbacks outlive the render that made them.
  const latest = useRef({ question, result, active, error, messages, isProcessing, onGrade, saved, finished, plan, paused });
  useLayoutEffect(() => {
    latest.current = { question, result, active, error, messages, isProcessing, onGrade, saved, finished, plan, paused };
  });
  /** Hands-free is waiting to hear how well the answer was known. */
  const isGrading = () => {
    const { result, onGrade, finished } = latest.current;
    return handsFreeRef.current && !!result && !!onGrade && !finished;
  };
  // Only the turns Claude took part in, in pairs.
  const historyRef = useRef<Message[]>([]);
  const lastSaidRef = useRef<string | null>(null);
  // What is being said, for telling the student's voice from Voice's own.
  const speakingRef = useRef('');
  const spokeRef = useRef(false);
  // Whether the answer was submitted by saying so, in which case the result is read.
  const saidYesRef = useRef(false);
  const pendingRef = useRef<Pending | null>(null);
  const askedRef = useRef<Asked | null>(null);
  // Whether the conversation listens again after what is being said.
  const replyExpectedRef = useRef(false);
  // Changes with the question, so a reply to the previous one is dropped.
  const generationRef = useRef(0);
  // Words typed before hands-free, which cannot show them.
  const typedRef = useRef('');

  const quiet = useCallback(() => {
    stopSpeaking();
    setIsSpeaking(false);
  }, []);

  /** Drops the reply on its way. */
  const dropRequest = useCallback(() => {
    askedRef.current?.request.abort();
    askedRef.current = null;
    setIsProcessing(false);
  }, []);

  /** From here on, the reply to the question waiting is only shown. */
  const hush = useCallback(() => {
    if (askedRef.current) askedRef.current.silent = true;
  }, []);

  /** Delivers the reply if it is here. */
  const release = useCallback(() => {
    const held = askedRef.current;
    if (!held?.deliver) return;
    askedRef.current = null;
    setIsProcessing(false);
    held.deliver(held.silent);
  }, []);

  const reply = useCallback((content: string, source?: string, suggestions?: Suggestion[], failed?: Message['failed']) => {
    setMessages((prev) => [...prev, { role: 'assistant', content, source, suggestions, failed }]);
  }, []);

  const speakAloud = useCallback((text: string, then?: () => void, voiceURI?: string) => {
    speakingRef.current = text;
    spokeRef.current = true;
    setSpeechNumber((n) => n + 1);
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
    setHeld(false);
    setQuietEnded(false);
    setWaitedAt(0);
    mutedRef.current = false;
    clearTimeout(silenceTimerRef.current);
    const handsFree = handsFreeRef.current;
    if (handsFree) {
      // Words already heard are on their way to being sent. They may yet turn out to be noise,
      // so the count starts over rather than stops.
      const after = (ms: number, then: () => void) => {
        silenceTimerRef.current = setTimeout(() => {
          if (!handsFreeRef.current) return;
          if (micWords().trim()) countSilence();
          else then();
        }, ms);
      };
      const countSilence = () => after(beepAfter, () => {
        if (!latest.current.error) beep();
        after(STOP_AFTER_BEEP_MS, () => {
          shutMic();
          if (latest.current.error) return;
          reply(STOPPED_REPLY);
          replyExpectedRef.current = false;
          speakAloud(STOPPED_REPLY);
        });
      });
      countSilence();
    }
    openRecognition(Date.now() + (handsFree ? beepAfter + STOP_AFTER_BEEP_MS : QUIET_MS));
  }, [isSupported, quiet, setHeld, handsFreeRef, micWords, shutMic, openRecognition, reply, speakAloud]);

  /** Listens again, unless the student has the mic off or is not looking. */
  const listenAgain = useCallback(() => {
    if (!conversationRef.current) return;
    if (handsFreeRef.current ? mutedRef.current : heldRef.current || document.hidden) {
      setHeld(true);
      return;
    }
    openMic();
  }, [openMic, conversationRef, handsFreeRef, heldRef, setHeld]);

  // The mic and speech are never on together, but for talking over Voice. "Repeat" says "text"
  // again, without any lead-in. `keepWords`: what is in the box was not heard, and stays.
  const say = useCallback((text: string, leadIn?: string, keepWords = false) => {
    clearTimeout(silenceTimerRef.current);
    // Words heard so far must not be sent while, or after, this is read. Hands-free cannot show
    // what is left over, so that goes even where the mic is already off.
    if (handsFreeRef.current || (micOnRef.current && !keepWords)) {
      shutMic();
      clearMic();
      // A reply held for those words would talk over this.
      if (askedRef.current?.deliver) hush();
      release();
    } else if (micOnRef.current) {
      shutMic();
    }
    setWaitedAt(0);
    lastSaidRef.current = text;
    replyExpectedRef.current = true;
    speakAloud(leadIn ? `${leadIn} ${text}` : text, listenAgain);
  }, [handsFreeRef, micOnRef, shutMic, clearMic, hush, release, listenAgain, speakAloud]);

  /** A cancelled utterance never reports that it ended, so what follows it is done here. */
  const handleStopSpeaking = () => {
    quiet();
    if (replyExpectedRef.current) listenAgain();
  };

  /** Says a sample in one voice, without choosing it. */
  const tryVoice = (voiceURI: string) => {
    // Listening now, or about to after what is being said.
    replyExpectedRef.current = micOnRef.current || (isSpeaking && replyExpectedRef.current);
    clearTimeout(silenceTimerRef.current);
    shutMic();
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

  /**
   * Says once that no answer came. The mic then stays closed until the student opens it.
   * `asked`: a question put along with it, which "yes" then answers and "repeat" says again.
   */
  const sayFailure = (text: string, asked = text) => {
    clearTimeout(silenceTimerRef.current);
    shutMic();
    // Hands-free stays on, with "Tap to talk"; held, so that its speech is not listened over.
    if (handsFreeRef.current) clearMic();
    else setConversation(false);
    setHeld(handsFreeRef.current);
    setWaitedAt(0);
    replyExpectedRef.current = false;
    lastSaidRef.current = asked;
    speakAloud(text);
  };

  const respond = (text: string, leadIn?: string, keepWords?: boolean) => {
    reply(text);
    say(text, leadIn, keepWords);
  };

  const wait = () => {
    reply('OK. Take your time.');
    setLongWait(true);
    if (handsFreeRef.current && !mutedRef.current) openMic(WAIT_BEEP_AFTER_MS);
  };

  const ask = (kind: Pending['kind'], text: string, leadIn?: string, keepWords?: boolean) => {
    pendingRef.current = { kind, text, taps: card?.current?.taps() ?? 0 };
    respond(text, leadIn, keepWords);
  };

  const submit = (spoken = false) => {
    // Set first: the result follows at once.
    saidYesRef.current = spoken && conversationRef.current;
    if (card?.current?.submit()) return;
    saidYesRef.current = false;
    respond('Choose an answer first.');
  };

  /** Puts a choice on the card, then asks before it is submitted. */
  const choose = (question: GeneratedQuestion, ids: string[]) => {
    card?.current?.select(ids);
    if (ids.length > 0) ask('confirm', confirmChoice(question, ids));
    else respond("Nothing is selected. What's your answer?");
  };

  const runCommand = (command: VoiceCommand, question: GeneratedQuestion, pending: Pending | null, spoken: boolean) => {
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
        submit(spoken);
        break;
      case 'yes':
        // A tap since the question means "yes" was said about something else.
        if (card?.current?.taps() === pending?.taps) submit(spoken);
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
        if (goNext) goNext();
        else if (isGrading()) respond(`Say ${CHOICES} to move on.`);
        else respond(inReview ? `Choose ${CHOICES} on the screen to move on.` : 'Grade yourself on the screen to move on.');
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

  // Once today's plan topic is done, "next" goes on to the one after it.
  const goNext = (handsFree && plan?.onNext) || onNext;

  /** Saves a grade, and has it read back. */
  const grade = (value: number) => {
    const label = QUESTION_GRADES.find((g) => g.value === value)!.label;
    readBackRef.current = `${label}.${toldRef.current ? '' : ' Say change that if I got it wrong.'}`;
    toldRef.current = true;
    // The next question, or the end, says the read-back.
    onGrade?.(value);
  };

  const startChanging = () => {
    const was = QUESTION_GRADES.find((g) => g.value === latest.current.saved!.value)!.label;
    setChanging(true);
    pendingRef.current = null;
    // A reply still on its way would talk over the choice.
    dropRequest();
    respond(`Saved as ${was}. What should it be? ${CHOICES}.`);
  };

  /** The grade is changed, or left as it is (`value` left out), and practice goes on. */
  const doneChanging = (value?: number) => {
    const { question, result, finished } = latest.current;
    setChanging(false);
    const label = QUESTION_GRADES.find((g) => g.value === value)?.label;
    if (value !== undefined) onChangeGrade?.(value);
    const readBack = label && `${label}.`;
    if (finished) say(LAST_ONE, readBack);
    else if (question && !result) say(questionToSpeech(question), readBack);
    else if (readBack) say(readBack);
  };

  /**
   * In hands-free on Review: a grade, "change that", or what was meant as one. False for anything
   * else, which is dealt with as usual. None of this is sent to Claude.
   */
  const handleGradeWords = (text: string, question: GeneratedQuestion): boolean => {
    const { result, saved, finished } = latest.current;
    const said = parseGrade(text, QUESTION_GRADES);
    const change = isChangeRequest(text);
    const command = parseVoiceCommand(text, question, !!result);
    const heard = (reply: () => void) => {
      setMessages((prev) => [...prev, { role: 'user', content: text }]);
      reply();
      return true;
    };
    if (changingRef.current) {
      if (said) return heard(() => doneChanging(said.value));
      if (command?.type === 'repeat' || command?.type === 'wait') return false;
      if (/^(no|never mind|next|keep it)\W*$/i.test(text)) return heard(() => doneChanging());
      return heard(() => respond(NOT_CAUGHT));
    }
    if (change) {
      return heard(() => (saved ? startChanging() : respond("There's no grade to change.")));
    }
    if (isGrading()) {
      if (said) return heard(() => grade(said.value));
      if (command || isWaitRequest(text) || !isStrayPhrase(text)) return false;
      return heard(() => respond(NOT_CAUGHT));
    }
    if (finished) {
      if (command?.type === 'repeat' || isWaitRequest(text)) return false;
      return heard(() => respond('Say “change that”, or just wait.'));
    }
    if (!said) return false;
    return heard(() => {
      if (result && !result.correct) respond("We'll bring this back soon. Say next to go on.");
      else respond(saved ? 'Say “change that” to change your last grade.' : "There's nothing to grade yet.");
    });
  };

  /** A grade while one is wanted, or "change that" while there is one to change. */
  const isGradeCommand = (words: string) => {
    if (!handsFreeRef.current || !inReview) return false;
    if (latest.current.saved && isChangeRequest(words)) return true;
    return (changingRef.current || isGrading()) && !!parseGrade(words, QUESTION_GRADES);
  };

  /** "Wait", "next" and the commands about a question: said alone, they are not questions for Claude. */
  const isCommand = (words: string) => {
    const { question, result } = latest.current;
    if (isGradeCommand(words)) return true;
    if (!question) return isWaitRequest(words) || (!!onNext && isNextRequest(words));
    const pending = pendingRef.current;
    const confirming = pending?.kind === 'confirm' && pending.text === lastSaidRef.current;
    return !!parseVoiceCommand(words, question, !!result, confirming);
  };

  /**
   * Spoken, typed and tapped words all go this way. `wasOn`: the mic was open as they were sent.
   * `failed`: the reply being tried again, whose words are already in the conversation.
   */
  const handleSend = async (words: string, wasOn = false, failed?: Message) => {
    const { question, result } = latest.current;
    let text = words.trim();
    if (!text || (latest.current.isProcessing && !conversationRef.current)) return;

    // Still waiting: these words finish that question, unless they are a command.
    const earlier = askedRef.current;
    dropRequest();
    quiet();
    clearTimeout(silenceTimerRef.current);
    // A mic the box closed comes back after the reply; one the student turned off does not.
    setHeld(mutedRef.current);
    setQuietEnded(false);
    setWaitedAt(0);
    spokeRef.current = false;

    // Anything but the answer to it withdraws what Voice last asked.
    const asked = pendingRef.current;
    const pending = asked && asked.text === lastSaidRef.current ? asked : null;
    pendingRef.current = null;

    // Words tried again went to Claude the first time, so they still do.
    if (question && inReview && !failed && handsFreeRef.current && handleGradeWords(text, question)) {
      // Nothing may be said, and then nothing else opens the mic.
      if (wasOn) setResume((n) => n + 1);
      return;
    }
    const command = question && !failed ? parseVoiceCommand(text, question, !!result, pending?.kind === 'confirm') : null;
    const waitOnly = !question && !failed && isWaitRequest(text);
    const nextOnly = !question && !failed && !!goNext && isNextRequest(text);
    if (command || waitOnly || nextOnly) {
      setMessages((prev) => [...prev, { role: 'user', content: text }]);
      if (question && command) runCommand(command, question, pending, wasOn);
      else if (waitOnly) wait();
      else goNext?.();
      // If nothing gets said, nothing else will open the mic. Hands-free always reads what "next" brings.
      if (wasOn && !(handsFreeRef.current && command?.type === 'next')) setResume((n) => n + 1);
      return;
    }

    if (earlier) text = `${earlier.text} ${text}`;
    const message: Message = failed?.failed?.asked ?? { role: 'user', content: text };
    setMessages((prev) => {
      if (failed) return prev.filter((m) => m !== failed);
      return earlier ? prev.map((m) => (m === earlier.message ? message : m)) : [...prev, message];
    });
    // Afresh, so that the words just sent cannot come back. It stays open until the reply.
    if (wasOn && conversationRef.current) openRecognition(Infinity);

    const generation = generationRef.current;
    const request = new AbortController();
    const stale = () => generation !== generationRef.current || request.signal.aborted;
    // Submitted while waiting: the reply shows, without talking over the result.
    const overtaken = () => !result && !!latest.current.result;
    const answer = (
      content: string, source?: string, suggestions?: Suggestion[], silent = false, failure?: Message['failed'],
    ) => {
      reply(content, source, suggestions, failure);
      // Nor is one that arrives later about the result.
      if (overtaken()) setBeforeResult(latest.current.messages.length + 1);
      if (silent || !latest.current.active || overtaken()) {
        // Nothing will be said, so hands-free starts counting the silence here.
        if (handsFreeRef.current && micOnRef.current && !micWords().trim()) openMic();
        return;
      }
      if (failure) return;
      // An option tapped meanwhile is asked about now, so that "yes" submits it.
      const ids = tappedRef.current && !latest.current.result ? card?.current?.selection() ?? [] : [];
      if (question && ids.length > 0) ask('confirm', confirmChoice(question, ids), content, true);
      else say(content, undefined, true);
    };
    const unanswered = question ? !result : isQuestionActive ?? false;
    const fail = (kind: Failure, silent = false) => {
      const practice = !question && offlineBank.getBankSize() > 0;
      let content = FAILURES[kind];
      if (question) content += ' I can still read this question aloud.';
      else if (practice) content += ' You can still practice saved questions.';
      const said = !silent && latest.current.active && !overtaken();
      // An option tapped meanwhile is still asked about, so that "yes" submits it. In the one
      // message, as only the last has the buttons.
      const ids = said && question && tappedRef.current && !latest.current.result ? card?.current?.selection() ?? [] : [];
      const confirm = question && ids.length > 0 ? confirmChoice(question, ids) : undefined;
      if (confirm) {
        pendingRef.current = { kind: 'confirm', text: confirm, taps: card?.current?.taps() ?? 0 };
        content = `${content} ${confirm}`;
      }
      // Only a reply that will be said closes the mic: otherwise the student has moved on.
      answer(content, undefined, undefined, silent, { asked: message, practice });
      if (said) sayFailure(content, confirm);
    };

    if (!navigator.onLine) {
      fail('offline');
      return;
    }

    const waiting: Asked = { text, message, request, silent: false };
    askedRef.current = waiting;
    setIsProcessing(true);
    // A tap made while the question it joins was waiting is still to be asked about.
    if (!earlier) tappedRef.current = false;
    markWords();
    let deliver: NonNullable<Asked['deliver']>;
    try {
      const res = await apiFetch('/api/voice/ask', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        signal: request.signal,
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
        deliver = (silent) =>
          answer("You've reached the hourly limit for questions to Voice. Try again later.", undefined, undefined, silent);
      } else {
        if (!res.ok) {
          const body = await res.json().catch(() => null);
          // 'offline' is what stands in for a server that did not answer.
          const fromServer = !!body?.message && body.error !== 'offline';
          throw Object.assign(new Error('Request failed'), { status: res.status, fromServer });
        }
        const data = await res.json();
        deliver = (silent) => {
          if (data.error) {
            fail('ai-down', silent);
            return;
          }
          const content = data.answer || 'I could not generate a response.';
          onResponse?.(content);
          if (data.answer) {
            historyRef.current.push({ role: 'user', content: text }, { role: 'assistant', content });
          }
          // A grade still waited for is asked for again.
          const shown = isGrading() ? `${content} ${GRADE_AGAIN}` : content;
          // Asked before submitting: none are kept, even to show afterwards.
          answer(shown, data.source, unanswered ? [] : toSuggestions(data.suggestions), silent);
        };
      }
    } catch (err) {
      const lost = connectionLoss(err);
      deliver = lost
        ? (silent) => fail(lost, silent)
        : (silent) => answer('Sorry, I encountered an error. Please try again.', undefined, undefined, silent);
    }
    if (stale()) return;
    waiting.deliver = deliver;
    // Held while the student is going on: sent, those words replace this; gone, it is wanted.
    if (!conversationRef.current || !newWords()) release();
  };

  // The list scrolls on its own; scrollIntoView would move the page away from the question.
  const listRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // Not before anything is said: the start of the screen is read from the top.
    if (listRef.current && messages.length > 0) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [messages, isSpeaking]);

  /** Sends what is in the box: by Send, Enter or a long enough pause. */
  const sendBox = () => {
    if (latest.current.isProcessing && !conversationRef.current) return;
    if (!micWords().trim()) return;
    const wasOn = micOnRef.current;
    flushWords(() => {
      // The guess was noise: nothing to send, so the mic carries on.
      if (micWords().trim()) void sendRef.current(takeWords(), wasOn);
      // While a question is waiting, it is not the student's silence to count.
      else if (wasOn && askedRef.current) openRecognition(Infinity);
      else if (wasOn) openMic();
    });
  };

  /**
   * A command that is taken as the student's even where Voice says it too: it picks an answer,
   * which is read back and never submits, or it is about the grade, which can be changed.
   */
  const isChoice = (words: string) => {
    if (isGradeCommand(words)) return true;
    const { question, result } = latest.current;
    if (!question) return false;
    const type = parseVoiceCommand(words, question, !!result)?.type;
    return type === 'select' || type === 'remove' || type === 'dosage';
  };

  const sendRef = useRef(handleSend);
  const sendBoxRef = useRef(sendBox);
  const respondRef = useRef(respond);
  const isCommandRef = useRef(isCommand);
  const isChoiceRef = useRef(isChoice);
  useLayoutEffect(() => {
    sendRef.current = handleSend;
    sendBoxRef.current = sendBox;
    respondRef.current = respond;
    isCommandRef.current = isCommand;
    isChoiceRef.current = isChoice;
  });

  /** Ends the conversation: mic and speech off. Words not sent stay in the box. */
  const endConversation = useCallback(() => {
    // A question asked in the conversation is no longer to be heard; a typed one outside it still is.
    if (conversationRef.current) hush();
    setHandsFree(false);
    setChanging(false);
    setPaused(false);
    setLongWait(false);
    readBackRef.current = undefined;
    setConversation(false);
    setHeld(false);
    setWaitedAt(0);
    replyExpectedRef.current = false;
    mutedRef.current = false;
    clearTimeout(silenceTimerRef.current);
    shutMic();
    quiet();
    // Nothing will send the words it was held for.
    release();
  }, [conversationRef, hush, setHandsFree, setChanging, setConversation, setHeld, shutMic, quiet, release]);

  // A new question starts a new conversation.
  const shownKeyRef = useRef(currentKey);
  const readResultRef = useRef(result);
  useEffect(() => {
    if (shownKeyRef.current === currentKey) return;
    shownKeyRef.current = currentKey;
    readResultRef.current = null;
    generationRef.current++;
    dropRequest();
    clearTimeout(silenceTimerRef.current);
    shutMic();
    clearMic();
    quiet();
    typedRef.current = '';
    historyRef.current = [];
    lastSaidRef.current = null;
    pendingRef.current = null;
    saidYesRef.current = false;
    setMessages([]);
    setReading(null);
    setChanging(false);
    // The textbook link goes with its question, and can't report the book closed then.
    setPaused(false);
    const { question, active } = latest.current;
    if (handsFreeRef.current) {
      if (question && active) {
        say(questionToSpeech(question), readBackRef.current);
        readBackRef.current = undefined;
      }
    } else if (conversationRef.current && !heldRef.current && active) {
      openMic();
    }
  }, [currentKey, dropRequest, shutMic, clearMic, quiet, say, openMic, handsFreeRef, conversationRef, heldRef, setChanging]);

  useEffect(() => {
    if (!finished || !handsFreeRef.current) return;
    dropRequest();
    // A "Wait" from before the last grade doesn't hold the close.
    setLongWait(false);
    say(LAST_ONE, readBackRef.current);
    readBackRef.current = undefined;
  }, [finished, say, dropRequest, handsFreeRef]);

  // After the effect above, which would cut this off.
  useEffect(() => {
    if (loadError && handsFreeRef.current && latest.current.active) say(loadError.message);
  }, [loadError, say, handsFreeRef]);

  useEffect(() => {
    if (readResultRef.current === result) return;
    readResultRef.current = result;
    const { question } = latest.current;
    if (!result || !question) return;
    lastSaidRef.current = null;
    pendingRef.current = null;
    // A reply held from before is shown first, so that it is not taken to be about the result.
    const held = askedRef.current?.deliver ? 1 : 0;
    if (held) hush();
    release();
    // Giving up adds one message, which reads the result out.
    setBeforeResult(latest.current.messages.length + held + (result.gaveUp ? 1 : 0));
    setChanging(false);
    // Hands-free goes on to ask for the grade, or to say that today's plan topic is done.
    const { onGrade, plan } = latest.current;
    const more = handsFreeRef.current ? (onGrade ? GRADE_ASK : plan?.note) : undefined;
    const spoken = [resultToSpeech(question, result), more].filter(Boolean).join(' ');
    // Giving up was promised an explanation, hands-free or not.
    if (result.gaveUp) respondRef.current(spoken);
    else if (handsFreeRef.current || saidYesRef.current) say(spoken);
    saidYesRef.current = false;
  }, [result, say, hush, release, handsFreeRef, setChanging]);

  useEffect(() => {
    if (active) return;
    endConversation();
    setReading(null);
    setSettingsOpen(false);
  }, [active, endConversation]);

  // Only one thing speaks at a time: a textbook section being read ends the conversation. Not
  // hands-free paused for that section, which has its mic off already and takes up again after.
  useEffect(() => onReadingStarted(() => {
    if (!latest.current.paused) endConversation();
  }), [endConversation]);

  // The words a reply was held for are gone: noise that was revised away, or cleared.
  useEffect(() => {
    if (askedRef.current?.deliver && !newWords()) release();
  }, [mic.text, newWords, release]);

  // Sends after a pause. Never where the mic is off, or nothing was heard since the student last touched it.
  useEffect(() => {
    const heardAt = lastWordAt.current;
    const words = micWords().trim();
    if (!conversation || !mic.on || mic.flushing || !(autoSend || handsFree) || !words || heardAt === null) return;
    const delay = waitedAt ? WAIT_SEND_MS : sendDelay(words, pause, isCommandRef.current(words));
    const timer = setTimeout(() => sendBoxRef.current(), Math.max(0, heardAt + delay - Date.now()));
    return () => clearTimeout(timer);
  }, [conversation, handsFree, autoSend, pause, waitedAt, mic.on, mic.flushing, mic.text, micWords, lastWordAt]);

  // Quiet for long enough, outside hands-free, which beeps first.
  useEffect(() => {
    if (!conversation || handsFree || !mic.on || isSpeaking) return;
    const hasWords = !!micWords().trim();
    // Words about to send by themselves, or a reply on its way, are not quiet.
    if (hasWords ? autoSend && lastWordAt.current !== null : isProcessing) return;
    const timer = setTimeout(() => {
      if (micWords().trim()) {
        micOff();
        setHeld(true);
        return;
      }
      endConversation();
      setQuietEnded(true);
    }, QUIET_MS);
    return () => clearTimeout(timer);
  }, [
    conversation, handsFree, autoSend, isSpeaking, isProcessing, mic.on, mic.text, micWords, micOff,
    lastWordAt, setHeld, endConversation,
  ]);

  const screenMayOff = useWakeLock(handsFree);
  // The warning about the screen shows on the first question of hands-free only.
  const [firstKey, setFirstKey] = useState<string | null>(null);
  useEffect(() => {
    if (!handsFree) setFirstKey(null);
    else if (currentKey) setFirstKey((key) => key ?? currentKey);
  }, [handsFree, currentKey]);

  // Closing after the last question, once it has been quiet for long enough.
  const toggleRef = useRef<(on: boolean) => void>(() => {});
  useEffect(() => {
    if (!finished || !handsFree || changing || isSpeaking || paused || mic.text.trim()) return;
    const timer = setTimeout(() => toggleRef.current(false), longWait ? WAIT_BEEP_AFTER_MS : CLOSE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [finished, handsFree, changing, isSpeaking, paused, longWait, mic.text, messages]);

  // However hands-free ends after the last question, Review then finishes.
  const finishedRef = useRef(onFinished);
  useLayoutEffect(() => {
    finishedRef.current = onFinished;
  });
  useEffect(() => {
    if (finished && !handsFree) finishedRef.current?.();
  }, [finished, handsFree]);

  // Looked at once the card, a new question or a result has had its chance to speak.
  useEffect(() => {
    if (resume && conversationRef.current && !spokeRef.current && !micOnRef.current) openMic();
  }, [resume, openMic, conversationRef, micOnRef]);

  // A hidden tab or a locked phone hears nothing on purpose. Hands-free is for not looking.
  useEffect(() => {
    const hide = () => {
      if (!document.hidden || !conversationRef.current || handsFreeRef.current) return;
      clearTimeout(silenceTimerRef.current);
      shutMic();
      setHeld(true);
    };
    document.addEventListener('visibilitychange', hide);
    return () => document.removeEventListener('visibilitychange', hide);
  }, [shutMic, setHeld, conversationRef, handsFreeRef]);

  // Enter sends from anywhere that it would otherwise do nothing: never from a button or an answer.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.defaultPrevented || e.repeat || e.isComposing) return;
      if (e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
      if (document.activeElement && document.activeElement !== document.body) return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"], dialog[open]')) return;
      if (latest.current.active) sendBoxRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  // Talking over Voice, where this browser can hear past its own speech. The mic shows as on.
  const overVoice = conversation && isSupported && isSpeaking && naturalVoice && !held && active;
  useEffect(() => {
    if (!overVoice || !canInterrupt()) return;
    const stop = listenForInterrupt({
      spoken: speakingRef.current,
      isCommand: (words) => isCommandRef.current(words),
      isChoice: (words) => isChoiceRef.current(words),
      saying: phraseBeingSaid,
      onListening: setInterrupting,
      onInterrupt: (words) => {
        quiet();
        replyExpectedRef.current = false;
        addWords(words);
        openMic();
      },
    });
    return () => {
      stop();
      setInterrupting(false);
    };
  }, [overVoice, speechNumber, quiet, openMic, addWords]);

  useEffect(
    () => () => {
      generationRef.current++;
      askedRef.current?.request.abort();
      conversationRef.current = false;
      handsFreeRef.current = false;
      clearTimeout(silenceTimerRef.current);
      stopSpeaking();
    },
    [conversationRef, handsFreeRef]
  );

  const startConversation = () => {
    setConversation(true);
    noteTalked();
    setTalked(true);
  };

  const toggleHandsFree = (on: boolean) => {
    if (!on) {
      endConversation();
      // What was half heard goes; what had been typed comes back.
      editWords(typedRef.current);
      typedRef.current = '';
      return;
    }
    typedRef.current = takeWords();
    // Turning it on asks to be listened to, whatever was chosen in the conversation before.
    mutedRef.current = false;
    setHandsFree(true);
    startConversation();
    setHeld(false);
    if (question) {
      // Spoken straight from the tap, which some browsers require for speech.
      say(questionToSpeech(question));
    } else if (loadError) {
      say(loadError.message);
    }
  };

  const chooseAnswerLength = (value: AnswerLength) => {
    setAnswerLength(value);
    saveAnswerLength(value);
  };

  const choosePause = (value: Pause) => {
    setPause(value);
    savePause(value);
  };

  const chooseAutoSend = (on: boolean) => {
    setAutoSend(on);
    saveAutoSend(on);
    // Ticking starts a fresh wait.
    if (on && lastWordAt.current !== null) countFromNow();
  };

  const readQuestion = question ? () => say(questionToSpeech(question)) : undefined;

  // The question put to Claude whose reply ends by asking for the grade again.
  const [before, last] = messages.slice(-2);
  const asked = result && last?.role === 'assistant' && before?.role === 'user' && last.content.endsWith(GRADE_AGAIN)
    ? before.content : undefined;

  const retry = (failed: Message) => {
    // A tap, which some browsers need before they play sound.
    unlockBeep();
    unlockDeviceVoice();
    void handleSend(failed.failed!.asked.content, false, failed);
  };

  const leave = () => {
    // Whether asked in a conversation or typed: a suggestion was opened instead of listening.
    hush();
    endConversation();
  };

  /** The X: also drops a reply on its way. */
  const end = () => {
    generationRef.current++;
    dropRequest();
    endConversation();
  };

  const start = () => {
    startConversation();
    // Words already in the box do not send by themselves.
    lastWordAt.current = null;
    openMic();
  };

  const toggleMic = () => {
    if (!micOnRef.current) {
      lastWordAt.current = null;
      openMic();
      return;
    }
    clearTimeout(silenceTimerRef.current);
    replyExpectedRef.current = false;
    micOff();
    mutedRef.current = true;
    setHeld(true);
  };

  /** Fixing a mishearing: the mic closes before anything is typed. */
  const touchBox = () => {
    if (!conversationRef.current) return;
    clearTimeout(silenceTimerRef.current);
    shutMic();
    setHeld(true);
  };

  const editBox = (value: string) => {
    touchBox();
    editWords(value);
    setQuietEnded(false);
  };

  /** Opening the textbook stops the talking and listening; closing it takes them up again. */
  const readTextbook = (open: boolean) => {
    setPaused(open);
    if (open) {
      clearTimeout(silenceTimerRef.current);
      replyExpectedRef.current = false;
      hush();
      quiet();
      shutMic();
      clearMic();
      release();
      setHeld(true);
    } else if (handsFreeRef.current) {
      setHeld(mutedRef.current);
      if (isGrading() && !changingRef.current) say(GRADE_ASK);
      else listenAgain();
    }
  };

  // After the effects above: in development they are run twice over, and the first run ends speech.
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

  // Never beside an unanswered question.
  const showSuggestions = question ? !!result : inPractice || !isQuestionActive;
  const fullScreen = handsFree && inPractice;
  const micOn = mic.on || interrupting;
  const auto = autoSend || handsFree;
  const thinking = isProcessing && (auto || !mic.text.trim() || !mic.on);
  const status = barStatus({
    supported: isSupported, conversation, speaking: isSpeaking, thinking: isProcessing, micOn: mic.on, interrupting,
    hasWords: !!mic.text.trim(), auto, quiet: quietEnded, firstTime: !talked && inPractice,
  });
  const started = conversation || messages.length > 0;
  const startWaiting = () => {
    setLongWait(true);
    // With words to keep, "Wait" gives them longer. Without, it is the spoken "wait".
    if (!micWords().trim()) {
      wait();
      return;
    }
    // With the mic off, nothing is listened for or sent.
    if (mutedRef.current) return;
    if (!micOnRef.current) openMic();
    countFromNow();
    setWaitedAt(Date.now());
  };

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
          <button type="button" className="voice-pill" aria-pressed={handsFree} onClick={() => toggleHandsFree(!handsFree)}>
            <Icon name="headphones" />
            Hands-free
          </button>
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
          {inPractice ? <span className="voice-settings-text">Settings</span> : 'Voice settings'}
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
            <button type="button" className="voice-pill" onClick={readQuestion}>Read question</button>
            {result && (
              <button type="button" className="voice-pill" onClick={() => say(resultToSpeech(question, result))}>
                Read explanation
              </button>
            )}
          </div>
        )}
        {!started && (inPractice ? (
          <>
            <p className="voice-intro">
              {isSupported ? 'Tap Start talking, or type a question about this one.' : 'Tap Read question to hear it, or type a question.'}
            </p>
            {privacyNote}
          </>
        ) : (
          <div className="voice-start">
            {practiceCard}
            <p className="voice-intro">Ask about any NCLEX topic, or start with one of these.</p>
            {talked && privacyNote}
            <div className="voice-starters">
              {STARTERS.map((starter) => (
                <button key={starter} type="button" onClick={() => void handleSend(starter)}>
                  {starter}
                  <Icon name="chevron" size={16} />
                </button>
              ))}
            </div>
          </div>
        ))}
        <VoiceConversation
          messages={messages}
          showSuggestions={showSuggestions}
          onLeave={leave}
          onRead={setReading}
          onRetry={retry}
          onReadQuestion={readQuestion}
        />
      </div>

      <VoiceBar
        status={status}
        statusInBox={status === listeningText(auto) && !mic.text}
        wave={isSpeaking ? 'speaking' : !mic.on ? null : thinking ? 'thinking' : 'listening'}
        busy={isSpeaking || thinking}
        text={mic.text}
        placeholder={micOn ? listeningText(auto) : 'Ask anything'}
        canListen={isSupported}
        conversation={conversation}
        micOn={micOn}
        canEnd={conversation || isSpeaking || isProcessing}
        canSend={!!mic.text.trim() && (conversation || !isProcessing)}
        autoSend={autoSend}
        onAutoSend={chooseAutoSend}
        onStart={start}
        onMic={() => {
          // Listening over Voice: off means off, and the speech carries on.
          if (interrupting) {
            setInterrupting(false);
            mutedRef.current = true;
            setHeld(true);
          } else toggleMic();
        }}
        onEnd={end}
        onSend={() => {
          // Enter and Send are taps, which some browsers need before they play sound.
          unlockBeep();
          unlockDeviceVoice();
          sendBox();
        }}
        onEdit={editBox}
        onTouchBox={touchBox}
        note={!inPractice && !talked && privacyNote}
      >
        {error && <div className="voice-error" role="alert">{error}</div>}
        {unsaid && <div className="voice-error" role="status">{UNSAID_NOTICE}</div>}
        {!isSupported && <div className="voice-unsupported">{UNSUPPORTED}</div>}
      </VoiceBar>

      <VoiceSettings
        open={settingsOpen}
        onClose={closeSettings}
        answerLength={answerLength}
        onAnswerLength={chooseAnswerLength}
        pause={pause}
        onPause={choosePause}
        onTry={tryVoice}
        tryDisabled={!!transcript}
      />

      {fullScreen && (
        <HandsFreeView
          question={question}
          questionNumber={questionNumber}
          result={result}
          picked={picked}
          // With words that wait for a tap, it is the student's turn, whatever was asked before them.
          status={isProcessing && (mic.on || !mic.text) ? 'Thinking' : isSpeaking ? 'Speaking' : mic.on ? 'Listening' : 'Your turn'}
          heard={mic.text}
          waiting={!!waitedAt}
          lastMessage={result && messages.length <= beforeResult ? undefined : messages[messages.length - 1]}
          loadError={loadError?.message}
          notice={error ?? (unsaid ? UNSAID_NOTICE : null)}
          canListen={isSupported}
          micOn={mic.on}
          asked={asked}
          onMute={toggleMic}
          saved={inReview ? saved : undefined}
          changing={changing}
          onChange={startChanging}
          onChangeGrade={doneChanging}
          finished={finished}
          planNote={plan?.note}
          screenWarning={screenMayOff && (firstKey ?? currentKey) === currentKey}
          paused={paused}
          onReading={readTextbook}
          onPick={pick}
          onDosage={typeDosage}
          onSubmit={submit}
          onTalk={() => {
            openMic();
            // Hands-free always sends: words kept from before go too.
            if (micWords().trim()) countFromNow();
          }}
          onStopSpeaking={handleStopSpeaking}
          onRetry={retry}
          onReadQuestion={readQuestion}
          onRepeat={() => {
            // Repeating drops what was not sent. A reply held for it is then the thing to say.
            clearMic();
            if (askedRef.current?.deliver) release();
            else readAgain();
          }}
          onWait={startWaiting}
          onGrade={onGrade && grade}
          inReview={inReview}
          onNext={goNext}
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
