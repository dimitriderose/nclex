import { useState, useRef, useCallback, useEffect } from 'react';
import { setAudioSession } from '../services/beep';
import {
  deviceCanSpeak, naturalVoiceForSpeech, naturalVoiceURI, naturalVoicesLoading, restNaturalVoice,
  retryNaturalVoices, sayNaturally, wakeNaturalVoice,
} from '../services/natural-voice';
import { bestLocalVoice, englishVoices, isOnline, voiceForSpeech } from '../services/speech-voices';
import { SENTENCE } from '../reader/sentences';
import { isReading, voiceStarted } from '../services/one-voice';

// Web Speech API type declarations (not in all TS libs)
interface SpeechRecognitionEvent extends Event {
  results: SpeechRecognitionResultList;
}
interface SpeechRecognitionErrorEvent extends Event {
  error: string;
}
interface SpeechRecognitionInstance extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onstart: ((this: SpeechRecognitionInstance, ev: Event) => void) | null;
  onresult: ((this: SpeechRecognitionInstance, ev: SpeechRecognitionEvent) => void) | null;
  onerror: ((this: SpeechRecognitionInstance, ev: SpeechRecognitionErrorEvent) => void) | null;
  onend: ((this: SpeechRecognitionInstance, ev: Event) => void) | null;
  start(): void;
  stop(): void;
  abort?(): void;
}
interface SpeechRecognitionConstructor {
  new (): SpeechRecognitionInstance;
}

interface SpeechRecognitionHook {
  isListening: boolean;
  transcript: string;
  /** The last result is still a guess that may change. */
  interim: boolean;
  error: string | null;
  isSupported: boolean;
  /** Goes up each time the browser ends the current recognition. */
  endCount: number;
  /** False where the mic could not be opened. */
  startListening: () => boolean;
  /** Stops the mic; words already heard may still arrive. */
  stopListening: () => void;
  /** Stops the mic and drops anything it has not delivered yet. */
  cancelListening: () => void;
  resetTranscript: () => void;
}

export function useSpeechRecognition(): SpeechRecognitionHook {
  const [isListening, setIsListening] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [interim, setInterim] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [endCount, setEndCount] = useState(0);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);

  const SpeechRecognitionCtor: SpeechRecognitionConstructor | null =
    typeof window !== 'undefined'
      ? (window as unknown as { SpeechRecognition?: SpeechRecognitionConstructor; webkitSpeechRecognition?: SpeechRecognitionConstructor }).SpeechRecognition ||
        (window as unknown as { webkitSpeechRecognition?: SpeechRecognitionConstructor }).webkitSpeechRecognition ||
        null
      : null;

  const isSupported = !!SpeechRecognitionCtor;

  // The ref is cleared first, so the instance's late events are ignored.
  const discard = useCallback(() => {
    const recognition = recognitionRef.current;
    if (!recognition) return;
    recognitionRef.current = null;
    setAudioSession('auto');
    try {
      if (recognition.abort) recognition.abort();
      else recognition.stop();
    } catch {
      // Already stopped.
    }
  }, []);

  useEffect(() => discard, [discard]);

  const startListening = useCallback(() => {
    if (!SpeechRecognitionCtor) {
      setError('Speech recognition not supported in this browser');
      return false;
    }

    voiceStarted();
    discard();
    setError(null);
    setIsListening(false);
    setInterim(false);
    const recognition = new SpeechRecognitionCtor();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = 'en-US';

    const isCurrent = () => recognitionRef.current === recognition;

    recognition.onstart = () => {
      if (isCurrent()) setIsListening(true);
    };

    recognition.onresult = (event: SpeechRecognitionEvent) => {
      if (!isCurrent()) return;
      let finalTranscript = '';
      for (let i = 0; i < event.results.length; i++) {
        finalTranscript += event.results[i][0].transcript;
      }
      setTranscript(finalTranscript);
      setInterim((event.results[event.results.length - 1] as SpeechRecognitionResult | undefined)?.isFinal === false);
    };

    recognition.onerror = (event: SpeechRecognitionErrorEvent) => {
      if (!isCurrent()) return;
      // Silence and our own stopping are not faults to report.
      if (event.error !== 'no-speech' && event.error !== 'aborted') {
        setError(`Speech recognition error: ${event.error}`);
      }
      setIsListening(false);
    };

    recognition.onend = () => {
      if (!isCurrent()) return;
      setIsListening(false);
      setEndCount((n) => n + 1);
    };

    recognitionRef.current = recognition;
    setAudioSession('play-and-record');
    try {
      recognition.start();
    } catch (e) {
      console.warn('Could not start speech recognition:', e);
      recognitionRef.current = null;
      return false;
    }
    return true;
  }, [SpeechRecognitionCtor, discard]);

  const stopListening = useCallback(() => {
    if (recognitionRef.current) {
      recognitionRef.current.stop();
      setIsListening(false);
    }
  }, []);

  const cancelListening = useCallback(() => {
    discard();
    setIsListening(false);
  }, [discard]);

  const resetTranscript = useCallback(() => {
    setTranscript('');
    setInterim(false);
  }, []);

  return {
    isListening, transcript, interim, error, isSupported, endCount,
    startListening, stopListening, cancelListening, resetTranscript,
  };
}

// Text-to-Speech utility

// Chrome stops an utterance after about 15 seconds, so text is queued in short pieces.
const MAX_CHUNK = 200;
// Shorter for the natural voice, which takes longer to make the longer the piece is.
export const MAX_NATURAL_CHUNK = 130;
const SHORT_PIECE = 40;

export function splitSpeech(text: string, max = MAX_CHUNK): string[] {
  const sentences = text.match(SENTENCE) ?? [];
  return sentences.flatMap((sentence) => {
    const pieces: string[] = [];
    let rest = sentence.trim();
    while (rest.length > max) {
      const head = rest.slice(0, max);
      const cut = Math.max(head.lastIndexOf(', ') + 1, head.lastIndexOf('; ') + 1) || head.lastIndexOf(' ');
      const end = cut > 0 ? cut : max;
      pieces.push(rest.slice(0, end).trim());
      rest = rest.slice(end).trim();
    }
    return rest ? [...pieces, rest] : pieces;
  });
}

// A short piece such as "Option A." goes with what follows, so that no gap is left while that
// is made. Not the first, which is wanted as soon as it can be had.
function naturalPieces(text: string): string[] {
  return splitSpeech(text, MAX_NATURAL_CHUNK).reduce<string[]>((pieces, piece) => {
    const last = pieces[pieces.length - 1];
    if (pieces.length > 1 && last.length < SHORT_PIECE && last.length + piece.length < MAX_NATURAL_CHUNK) {
      pieces[pieces.length - 1] = `${last} ${piece}`;
    } else pieces.push(piece);
    return pieces;
  }, []);
}

// Changes on every speak and stop: some browsers fire onend for a cancelled utterance.
let speechToken = 0;
// Held so the utterances are not garbage collected before their events fire.
let speechQueue: SpeechSynthesisUtterance[] = [];
// Stops the natural voice.
let natural: AbortController | null = null;
// Says what is left of the current speech in the student's voice, if that has changed.
let changeVoice: (() => void) | null = null;
let deviceVoiceUnlocked = false;
// What the natural voice is reading just now.
let phrase = '';

/** The piece being read and the one before it, as words are recognized a little late. */
export function phraseBeingSaid(): string {
  return phrase;
}

/** Call when the chosen voice changes, so that an online voice stops being sent text at once. */
export function applyVoiceChange(): void {
  wakeNaturalVoice();
  changeVoice?.();
}

/** Ends whatever is being said, and returns the token for what comes next. */
function cancelSpeech(device = true): number {
  // First, as cancelling may report the old speech as ended at once.
  const token = ++speechToken;
  speechQueue = [];
  changeVoice = null;
  phrase = '';
  if (natural) {
    natural.abort();
    natural = null;
    setAudioSession('auto');
  }
  if (device) window.speechSynthesis?.cancel();
  return token;
}

const voiceKey = () => {
  const chosen = naturalVoiceForSpeech();
  return chosen ? naturalVoiceURI(chosen) : voiceForSpeech()?.voiceURI;
};

/** `unsaid` is true when nothing here could say the text. */
type SpeechEnd = (unsaid?: boolean) => void;

/** `trying` says it in that voice (a voiceURI) rather than the chosen one. */
export function speak(text: string, onEnd?: SpeechEnd, trying?: string): void {
  voiceStarted();
  retryNaturalVoices();
  const loading = naturalVoicesLoading();
  // With no device voice to use meanwhile, wait to hear whether there is a natural one.
  if (loading && !window.speechSynthesis) {
    const token = cancelSpeech();
    void loading.then(() => {
      if (token === speechToken) speak(text, onEnd, trying);
    });
    return;
  }
  say(naturalFor(trying) ? naturalPieces(text) : splitSpeech(text), onEnd, trying);
}

/** The natural voice to use, if any. */
function naturalFor(trying?: string): string | undefined {
  if (trying === undefined) return naturalVoiceForSpeech();
  const id = trying.startsWith(naturalVoiceURI('')) ? trying.slice(naturalVoiceURI('').length) : undefined;
  return navigator.onLine ? id : undefined;
}

function say(chunks: string[], onEnd?: SpeechEnd, trying?: string): void {
  const chosen = naturalFor(trying);
  if (chosen && chunks.length > 0) queueNatural(chunks, chosen, onEnd);
  else queueSpeech(chunks, englishVoices().find((v) => v.voiceURI === trying) ?? voiceForSpeech(), onEnd);
}

/** Call from a tap: some phones let the device voice speak later only if it first spoke in one. */
export function unlockDeviceVoice(): void {
  if (deviceVoiceUnlocked || !window.speechSynthesis) return;
  deviceVoiceUnlocked = true;
  window.speechSynthesis.speak(new SpeechSynthesisUtterance(''));
}

function queueNatural(chunks: string[], voice: string, onEnd?: SpeechEnd): void {
  const token = cancelSpeech();
  setAudioSession('playback');
  const controller = new AbortController();
  natural = controller;
  let current = 0;
  changeVoice = () => {
    if (voiceKey() !== naturalVoiceURI(voice)) say(chunks.slice(current), onEnd);
  };
  sayNaturally(chunks, voice, controller.signal, (i) => {
    current = i;
    phrase = chunks.slice(Math.max(0, i - 1), i + 1).join(' ');
  }).then(
    () => {
      if (token !== speechToken) return;
      changeVoice = null;
      setAudioSession('auto');
      onEnd?.();
    },
    () => {
      if (token !== speechToken) return;
      restNaturalVoice();
      // The rest in a device voice, and never an online one the student did not pick.
      if (deviceCanSpeak()) queueSpeech(chunks.slice(current), voiceForSpeech(), onEnd);
      else queueSpeech([], undefined, () => onEnd?.(true));
    }
  );
}

function queueSpeech(chunks: string[], voice: SpeechSynthesisVoice | undefined, onEnd?: SpeechEnd): void {
  const token = cancelSpeech();
  const synth = window.speechSynthesis;
  let finished = false;
  // The chunk being said.
  let current = 0;
  const finish = () => {
    if (finished || token !== speechToken) return;
    finished = true;
    speechQueue = [];
    changeVoice = null;
    onEnd?.();
  };

  if (!synth || chunks.length === 0) {
    setTimeout(finish, 0);
    return;
  }

  speechQueue = chunks.map((chunk, i) => {
    const utterance = new SpeechSynthesisUtterance(chunk);
    utterance.rate = 0.95;
    utterance.pitch = 1;
    if (voice) utterance.voice = voice;
    utterance.lang = voice?.lang ?? 'en-US';
    utterance.onend = i === chunks.length - 1 ? finish : () => {
      if (token === speechToken) current = i + 1;
    };
    utterance.onerror = (event) => {
      const reason = (event as SpeechSynthesisErrorEvent | undefined)?.error;
      if (finished || token !== speechToken || reason === 'canceled' || reason === 'interrupted') return;
      // An online voice fails without a connection: say the rest with one on the device.
      const fallback = voice && isOnline(voice) ? bestLocalVoice() : undefined;
      if (fallback) {
        queueSpeech(chunks.slice(i), fallback, onEnd);
        return;
      }
      synth.cancel();
      finish();
    };
    return utterance;
  });
  changeVoice = () => {
    if (voiceKey() !== voice?.voiceURI) say(chunks.slice(current), onEnd);
  };
  speechQueue.forEach((utterance) => synth.speak(utterance));
}

export function stopSpeaking(): void {
  // While a textbook section is read, the device voice is its own: Voice speaking would have ended it.
  cancelSpeech(!isReading());
}
