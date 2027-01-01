import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { api } from '../services/api';
import { connectionLoss } from '../services/connection';
import { syncQueue } from '../services/sync-queue';
import { getStudyDataUser } from '../services/user-study-data';
import { REPORT_REASONS } from '../services/report-reasons';
import './ReportQuestion.css';

const SENT = 'Thanks. Your report was sent for review.';
const QUEUED = "You're offline. Your report is saved and will be sent when you're back online.";
const QUEUED_SERVER_DOWN = "Can't reach the server. Your report is saved and will be sent when it's back.";

interface ReportQuestionProps {
  topic: string;
  questionData: Record<string, unknown>;
  /** The quiet one-word button. */
  short?: boolean;
}

export function ReportQuestion({ topic, questionData, short }: ReportQuestionProps) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [notes, setNotes] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const dialogRef = useRef<HTMLDialogElement>(null);
  const confirmationRef = useRef<HTMLParagraphElement>(null);
  // State updates too late to stop a second click in the same tick.
  const inFlight = useRef(false);
  const id = useId();

  const valid = reason !== '' && (reason !== 'Other' || notes.trim() !== '');

  useEffect(() => {
    if (open) dialogRef.current?.showModal();
  }, [open]);

  // The button that had focus is gone once the confirmation replaces it.
  useEffect(() => {
    if (confirmation) confirmationRef.current?.focus();
  }, [confirmation]);

  function handleOpen() {
    setError('');
    setOpen(true);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!valid || inFlight.current) return;
    inFlight.current = true;
    setSending(true);
    setError('');
    const student = getStudyDataUser();

    const report = {
      questionTopic: topic,
      questionData,
      reportReason: reason,
      userNotes: notes.trim() || undefined,
    };

    try {
      if (navigator.onLine) {
        try {
          await api.submitReport(report);
          dialogRef.current?.close();
          setConfirmation(SENT);
          return;
        } catch (err) {
          // The server's own refusal is shown. No answer from it, and the report waits.
          if (navigator.onLine && !connectionLoss(err)) throw err;
        }
      }
      syncQueue.enqueue('report_create', report, student);
      dialogRef.current?.close();
      setConfirmation(navigator.onLine ? QUEUED_SERVER_DOWN : QUEUED);
    } catch (err) {
      // Server messages are readable; other errors' messages are not.
      const detail = err instanceof Error && err.name === 'ApiError' ? ` ${err.message}` : '';
      setError(`Your report couldn't be sent. Please try again.${detail}`);
    } finally {
      inFlight.current = false;
      setSending(false);
    }
  }

  if (confirmation) {
    return (
      <p ref={confirmationRef} className="report-confirmation" role="status" tabIndex={-1}>
        {confirmation}
      </p>
    );
  }

  return (
    <div className="report-question">
      <button type="button" className="report-trigger" onClick={handleOpen} aria-label={short ? 'Report question' : undefined}>
        {short ? 'Report' : <><span aria-hidden="true">{'\u26A0\uFE0F'}</span> Report question</>}
      </button>

      <dialog
        ref={dialogRef}
        className="report-dialog"
        aria-labelledby={`${id}-title`}
        onClose={() => setOpen(false)}
        // Escape must not hide the dialog before we know whether the send failed.
        onCancel={(e) => {
          if (inFlight.current) e.preventDefault();
        }}
      >
        {open && (
          <form onSubmit={handleSubmit}>
            <h3 id={`${id}-title`}>Report this question</h3>
            <fieldset>
              <legend>What is wrong with it?</legend>
              {REPORT_REASONS.map((r) => (
                <label key={r} className="report-reason">
                  <input type="radio" name={`${id}-reason`} checked={reason === r} onChange={() => setReason(r)} />
                  {r}
                </label>
              ))}
            </fieldset>
            <label className="report-notes">
              Details ({reason === 'Other' ? 'required' : 'optional'})
              <textarea value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} rows={3} />
            </label>
            {error && <p className="report-error" role="alert">{error}</p>}
            <div className="report-actions">
              <button type="button" onClick={() => dialogRef.current?.close()} disabled={sending}>Cancel</button>
              <button type="submit" className="report-submit" disabled={!valid || sending}>
                {sending ? 'Sending...' : 'Submit Report'}
              </button>
            </div>
          </form>
        )}
      </dialog>
    </div>
  );
}
