import { useState, useRef, useCallback, useEffect } from 'react';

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
  error: string | null;
  isSupported: boolean;
  /** Goes up each time the browser ends the current recognition. */
  endCount: number;
  startListening: () => void;
  /** Stops the mic; words already heard may still arrive. */
  stopListening: () => void;
  /** Stops the mic and drops anything it has not delivered yet. */
  cancelListening: () => void;
  resetTranscript: () => void;
}

export function useSpeechRecognition(): SpeechRecognitionHook {
  const [isListening, setIsListening] = useState(false);
  const [transcript, setTranscript] = useState('');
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
      return;
    }

    discard();
    setError(null);
    setIsListening(false);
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
    try {
      recognition.start();
    } catch (e) {
      console.warn('Could not start speech recognition:', e);
      recognitionRef.current = null;
    }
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
  }, []);

  return {
    isListening, transcript, error, isSupported, endCount,
    startListening, stopListening, cancelListening, resetTranscript,
  };
}

// Text-to-Speech utility

// Chrome stops an utterance after about 15 seconds, so text is queued in short pieces.
const MAX_CHUNK = 200;

function splitSpeech(text: string): string[] {
  // A stop counts only before a space, so "2.5 mg" stays whole.
  const sentences = text.match(/\S[\s\S]*?(?:[.!?](?=\s)|$)/g) ?? [];
  return sentences.flatMap((sentence) => {
    const pieces: string[] = [];
    let rest = sentence.trim();
    while (rest.length > MAX_CHUNK) {
      const head = rest.slice(0, MAX_CHUNK);
      const cut = Math.max(head.lastIndexOf(', ') + 1, head.lastIndexOf('; ') + 1) || head.lastIndexOf(' ');
      const end = cut > 0 ? cut : MAX_CHUNK;
      pieces.push(rest.slice(0, end).trim());
      rest = rest.slice(end).trim();
    }
    return rest ? [...pieces, rest] : pieces;
  });
}

// Changes on every speak and stop: some browsers fire onend for a cancelled utterance.
let speechToken = 0;
// Held so the utterances are not garbage collected before their events fire.
let speechQueue: SpeechSynthesisUtterance[] = [];

export function speak(text: string, onEnd?: () => void): void {
  const token = ++speechToken;
  const synth = window.speechSynthesis;
  let finished = false;
  const finish = () => {
    if (finished || token !== speechToken) return;
    finished = true;
    speechQueue = [];
    onEnd?.();
  };

  synth?.cancel();
  const chunks = synth ? splitSpeech(text) : [];
  if (chunks.length === 0) {
    setTimeout(finish, 0);
    return;
  }

  speechQueue = chunks.map((chunk, i) => {
    const utterance = new SpeechSynthesisUtterance(chunk);
    utterance.rate = 0.95;
    utterance.pitch = 1;
    utterance.lang = 'en-US';
    if (i === chunks.length - 1) utterance.onend = finish;
    utterance.onerror = (event) => {
      const reason = (event as SpeechSynthesisErrorEvent | undefined)?.error;
      if (finished || token !== speechToken || reason === 'canceled' || reason === 'interrupted') return;
      synth.cancel();
      finish();
    };
    return utterance;
  });
  speechQueue.forEach((utterance) => synth.speak(utterance));
}

export function stopSpeaking(): void {
  speechToken++;
  speechQueue = [];
  if (window.speechSynthesis) window.speechSynthesis.cancel();
}
