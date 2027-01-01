import './ResultIcon.css';

export type ResultKind = 'right' | 'partial' | 'wrong';

export function resultKind(credit: number): ResultKind {
  return credit >= 1 ? 'right' : credit > 0 ? 'partial' : 'wrong';
}

/** A tick, a half-filled circle or a cross. The words beside it say the same. */
export function ResultIcon({ kind, label }: { kind: ResultKind; label?: string }) {
  return (
    <span className={`result-icon ${kind}`} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      {kind === 'partial' ? (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
          <circle cx="12" cy="12" r="9.5" />
          <path d="M12 2.5a9.5 9.5 0 0 0 0 19z" fill="currentColor" stroke="none" />
        </svg>
      ) : (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d={kind === 'right' ? 'M5 13l4 4L19 7' : 'M6 6l12 12M18 6L6 18'} />
        </svg>
      )}
    </span>
  );
}
