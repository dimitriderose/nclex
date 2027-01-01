import './AnswerMark.css';

export type AnswerMarkKind = 'picked' | 'wrong' | 'missed' | 'right';

const MARKS: Record<AnswerMarkKind, { word: string; path?: string }> = {
  picked: { word: 'You picked', path: 'M5 13l4 4L19 7' },
  wrong: { word: 'Wrong pick', path: 'M6 6l12 12M18 6L6 18' },
  // No path: a dashed circle, like the outline of the row it marks
  missed: { word: 'You missed' },
  right: { word: 'Right answer' },
};

/** The classes that outline an option row to match its mark. An unmarked row gets the plain outline. */
export function answerRowClass(kind?: AnswerMarkKind): string {
  return kind ? `answer-row answer-row-${kind}` : 'answer-row';
}

/** What happened to an option, as an icon and words, so it never rests on colour. */
export function AnswerMark({ kind }: { kind: AnswerMarkKind }) {
  const { word, path } = MARKS[kind];
  return (
    <span className={`answer-mark answer-mark-${kind}`}>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap={path ? 'round' : 'butt'} strokeLinejoin="round" aria-hidden="true">
        {path ? <path d={path} /> : <circle cx="12" cy="12" r="9" strokeDasharray="4.2 3.6" />}
      </svg>
      {word}
    </span>
  );
}
