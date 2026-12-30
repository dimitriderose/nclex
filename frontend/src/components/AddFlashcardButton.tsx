import { useEffect, useState } from 'react';
import { api } from '../services/api';
import type { Flashcard } from '../types';
import './AddFlashcardButton.css';

interface AddFlashcardButtonProps {
  topic: string;
  rationale: string;
  stem?: string;
  source?: string;
  label?: string;
}

export function AddFlashcardButton({ topic, rationale, stem, source, label }: AddFlashcardButtonProps) {
  // Not useOnlineStatus: it starts timers and sync for every instance.
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{ card: Flashcard; created: boolean } | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const update = () => setIsOnline(navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);

  // 'Error' is only used for the placeholder returned when question generation fails.
  if (!rationale?.trim() || source === 'Error') return null;

  async function handleClick() {
    setSaving(true);
    setError('');
    try {
      const { card, created } = await api.createFlashcard({ topic, rationale, stem, source });
      setResult({ card: card.question as unknown as Flashcard, created });
    } catch (e) {
      const status = e instanceof Error ? (e as Error & { status?: number }).status : undefined;
      // 400 and 429 messages are written for the student.
      const showServerMessage = status === 400 || status === 429;
      setError(showServerMessage ? (e as Error).message : "Couldn't make the flashcard. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  if (result) {
    return (
      <div className="add-flashcard">
        <dl className="add-flashcard-preview">
          <dt>Front</dt>
          <dd>{result.card.front}</dd>
          <dt>Back</dt>
          <dd>{result.card.back}</dd>
        </dl>
        <p className="add-flashcard-message" role="status">
          {result.created ? 'Added to your flashcards. First review tomorrow.' : 'Already in your flashcards.'}
        </p>
      </div>
    );
  }

  return (
    <div className="add-flashcard">
      <button type="button" className="add-flashcard-btn" onClick={handleClick} disabled={saving || !isOnline}>
        {saving ? 'Making flashcard...' : label ? <><span aria-hidden="true">+ </span>{label}</> : 'Add to flashcard +'}
      </button>
      {!isOnline && <p className="add-flashcard-message" role="status">Needs an internet connection</p>}
      {error && <p className="add-flashcard-message add-flashcard-error" role="alert">{error}</p>}
    </div>
  );
}
