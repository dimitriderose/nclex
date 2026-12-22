import { useState } from 'react';
import type { Flashcard as FlashcardContent } from '../types';
import './Flashcard.css';

interface FlashcardProps {
  card: FlashcardContent;
  /** Called each time the back is turned up. */
  onReveal: () => void;
}

export function Flashcard({ card, onReveal }: FlashcardProps) {
  const [flipped, setFlipped] = useState(false);

  function handleFlip() {
    if (!flipped) onReveal();
    setFlipped(!flipped);
  }

  // A native button, so Enter and Space flip it too. aria-hidden keeps the face that is
  // turned away out of the accessible name.
  return (
    <>
      <button type="button" className={`flashcard${flipped ? ' flipped' : ''}`} onClick={handleFlip}>
        <span className="flashcard-inner">
          <span className="flashcard-face flashcard-front" aria-hidden={flipped}>
            <span className="flashcard-text">{card.front}</span>
            <span className="flashcard-hint">Show answer</span>
          </span>
          <span className="flashcard-face flashcard-back" aria-hidden={!flipped}>
            <span className="flashcard-text">{card.back}</span>
            {card.source && <span className="flashcard-source">Source: {card.source}</span>}
            <span className="flashcard-hint">Show question</span>
          </span>
        </span>
      </button>
      <span className="flashcard-announcer" role="status">{flipped ? 'Answer shown' : ''}</span>
    </>
  );
}
