import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { Flashcard as FlashcardContent } from '../types';
import './Flashcard.css';

interface FlashcardProps {
  card: FlashcardContent;
  /** Called when the answer is shown. */
  onReveal: () => void;
  /** On the card, under the answer. */
  children?: ReactNode;
}

/** The question, then on request the answer under it. */
export function Flashcard({ card, onReveal, children }: FlashcardProps) {
  const [shown, setShown] = useState(false);
  const answerRef = useRef<HTMLDivElement>(null);

  // The button that had focus is gone.
  useEffect(() => {
    if (shown) answerRef.current?.focus();
  }, [shown]);

  return (
    <>
      <div className={`flashcard${shown ? ' shown' : ''}`}>
        {!shown && <span className="flashcard-label">Question</span>}
        <p className="flashcard-question">{card.front}</p>
        {shown && (
          <>
            <div ref={answerRef} className="flashcard-answer" tabIndex={-1}>
              <h3 className="flashcard-label">Answer</h3>
              <p>{card.back}</p>
              {card.source && <p className="flashcard-source">Source: {card.source}</p>}
            </div>
            {children}
          </>
        )}
      </div>
      {!shown && (
        <button
          type="button"
          className="flashcard-show"
          onClick={() => {
            setShown(true);
            onReveal();
          }}
        >
          Show answer
        </button>
      )}
      <span className="flashcard-announcer" role="status">{shown ? 'Answer shown' : ''}</span>
    </>
  );
}
