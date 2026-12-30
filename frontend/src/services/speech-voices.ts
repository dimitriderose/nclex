/**
 * Which browser voice reads aloud. A voice with localService false sends the text to the
 * browser's maker, and Voice's replies hold student data, so one is used only when picked.
 */

import { studyKey } from './user-study-data';

const VOICE_KEY = 'voice-name';

// Best first: names that mark a higher quality voice, then voices known to sound good,
// then the rest, then Microsoft David and Apple's novelty voices.
const PREMIUM = /\b(natural|premium|enhanced|siri)\b/i;
const GOOD = /google (us|uk) english|\b(samantha|ava|allison|zoe|evan|tom)\b|microsoft (zira|mark)\b/i;
const POOR = /microsoft david|\b(albert|bad news|bahh|bells|boing|bubbles|cellos|fred|good news|jester|junior|organ|superstar|trinoids|whisper|wobble|zarvox|ralph|kathy|eddy|flo|grandma|grandpa|reed|rocko|sandy|shelley)\b/i;

function tier({ name }: SpeechSynthesisVoice): number {
  if (POOR.test(name)) return 3;
  if (PREMIUM.test(name)) return 0;
  return GOOD.test(name) ? 1 : 2;
}

const notUS = ({ lang }: SpeechSynthesisVoice) => (/^en[-_]us$/i.test(lang) ? 0 : 1);

/** The browser's English voices, best first. */
export function englishVoices(): SpeechSynthesisVoice[] {
  const all = window.speechSynthesis?.getVoices?.() ?? [];
  const english = all.filter((voice) => /^en([-_]|$)/i.test(voice.lang));
  return [...new Map(english.map((voice) => [voice.voiceURI, voice])).values()]
    .sort((a, b) => tier(a) - tier(b) || notUS(a) - notUS(b));
}

export const isOnline = (voice: SpeechSynthesisVoice) => voice.localService === false;

function shortLabel({ name, lang }: SpeechSynthesisVoice): string {
  const short = name
    .replace(/^Microsoft\s+/, '')
    .replace(/\s*Online\s*\(Natural\)/i, '')
    .replace(/\s*-\s*English\s*\(.*\)$/i, '')
    .replace(/\s*\(English \([^()]*\)\)/i, '');
  const region = lang.split(/[-_]/)[1]?.toUpperCase();
  if (!region || /\b(US|UK)\b/.test(short)) return short;
  return `${short} (${region === 'GB' ? 'UK' : region})`;
}

/** Short names for a list of voices, numbered where two would read the same. */
export function voiceLabels(voices: SpeechSynthesisVoice[]): string[] {
  const seen = new Map<string, number>();
  return voices.map((voice) => {
    const label = shortLabel(voice);
    const count = (seen.get(label) ?? 0) + 1;
    seen.set(label, count);
    return count > 1 ? `${label} ${count}` : label;
  });
}

// Choices that could not be stored, by student; they last until the page is closed.
const unsaved = new Map<string, string>();

export function savedVoiceURI(): string | null {
  const key = studyKey(VOICE_KEY);
  const kept = unsaved.get(key);
  if (kept) return kept;
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function saveVoiceURI(voiceURI: string): void {
  const key = studyKey(VOICE_KEY);
  try {
    localStorage.setItem(key, voiceURI);
    unsaved.delete(key);
  } catch {
    unsaved.set(key, voiceURI);
  }
}

/** Called when another tab saves this student's choice. Returns an unsubscribe function. */
export function onSavedVoiceChange(listener: () => void): () => void {
  const check = (event: StorageEvent) => {
    if (event.key !== studyKey(VOICE_KEY)) return;
    unsaved.delete(event.key);
    listener();
  };
  window.addEventListener('storage', check);
  return () => window.removeEventListener('storage', check);
}

/** The best voice that keeps the text on this device. */
export function bestLocalVoice(): SpeechSynthesisVoice | undefined {
  return englishVoices().find((voice) => !isOnline(voice));
}

/** The student's voice if the browser still has it, else the best one on the device. */
export function voiceForSpeech(): SpeechSynthesisVoice | undefined {
  const saved = savedVoiceURI();
  return englishVoices().find((voice) => voice.voiceURI === saved) ?? bestLocalVoice();
}
