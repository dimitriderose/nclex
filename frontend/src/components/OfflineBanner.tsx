import { useCallback, useEffect, useRef, useState } from 'react';
import { useConnection } from '../hooks/useConnection';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { getConnection, onReconnect } from '../services/connection';
import { refreshReviewCopy } from '../services/review-store';
import { syncQueue } from '../services/sync-queue';
import { getStudyDataUser } from '../services/user-study-data';
import type { SyncQueueItem } from '../types/content';
import './OfflineBanner.css';

// Younger items may well be on their way already.
const LEFT_OVER_MS = 10_000;
const RETRY_MS = 60_000;
const LOOK_MS = 5_000;
const SAVED_SIGN_MS = 4_000;
const ANSWERS: SyncQueueItem['type'][] = ['attempt_record', 'history_append', 'case_result'];

function unsent(items: SyncQueueItem[]): string {
  // One practice answer is queued twice, under the same time.
  const count = new Set(
    items.map(({ id, type, payload }) =>
      type === 'attempt_record' ? payload.attemptedAt : type === 'history_append' ? payload.timestamp : id
    )
  ).size;
  const noun = items.every((item) => ANSWERS.includes(item.type)) ? 'answer' : 'change';
  return count === 1 ? `1 ${noun} hasn't been sent yet.` : `${count} ${noun}s haven't been sent yet.`;
}

/** What could not be sent although connected. Otherwise there is nothing for the student to do. */
export function OfflineBanner() {
  const { isOnline, triggerSync } = useOnlineStatus();
  // The items that an attempt to send has left behind.
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const triedAt = useRef(-Infinity);

  const send = useCallback(async () => {
    const tried = syncQueue.getQueue().map((item) => item.id);
    triedAt.current = Date.now();
    await triggerSync().catch(() => {});
    setLeft(new Set(tried));
  }, [triggerSync]);

  useEffect(() => {
    if (!isOnline) {
      // Returning sends everything anyway, so what was left before says nothing.
      setLeft(new Set());
      return;
    }
    const timer = setInterval(() => {
      if (getStudyDataUser() === null || Date.now() - triedAt.current < RETRY_MS) return;
      const old = syncQueue.getQueue().some((item) => Date.now() - Date.parse(item.createdAt) >= LEFT_OVER_MS);
      if (old) send();
    }, LOOK_MS);
    return () => clearInterval(timer);
  }, [isOnline, send]);

  const waiting = isOnline ? syncQueue.getQueue().filter((item) => left.has(item.id)) : [];
  if (waiting.length === 0) return null;

  return (
    <div className="offline-banner syncing">
      <div className="banner-content">
        <span className="banner-icon" aria-hidden="true">{'\uD83D\uDD04'}</span>
        <span className="banner-text">{unsent(waiting)}</span>
        <button className="sync-btn" onClick={send}>Send now</button>
      </div>
    </div>
  );
}

/** The sign in the bar while disconnected, and for a moment once waiting answers have gone. */
export function SyncStatusIndicator({ held = false }: { held?: boolean }) {
  const connection = useConnection();
  const { triggerSync } = useOnlineStatus();
  const [saved, setSaved] = useState(false);

  // Only rendered when logged in, so it is safe to send what was left queued last time.
  useEffect(() => {
    if (!navigator.onLine) return;
    triggerSync()
      .catch(() => {})
      .then(refreshReviewCopy);
  }, [triggerSync]);

  useEffect(
    () =>
      onReconnect(() => {
        const student = getStudyDataUser();
        if (student === null || syncQueue.getQueueLength() === 0) return;
        // Shares the run that sends them.
        syncQueue.flush().then(({ failed }) => {
          const allSent = !failed && syncQueue.getQueueLength() === 0;
          if (allSent && getStudyDataUser() === student && getConnection() === 'online') setSaved(true);
        }, () => {});
      }, { sends: true }),
    []
  );

  useEffect(() => {
    if (!saved) return;
    const timer = setTimeout(() => setSaved(false), SAVED_SIGN_MS);
    return () => clearTimeout(timer);
  }, [saved]);

  const sign = connection !== 'online'
    ? {
        className: 'offline-pill',
        icon: 'M3 3l18 18M5 12.5a10 10 0 0 1 5-2.7M19 12.5a10 10 0 0 0-4-2.4M8.5 16a5 5 0 0 1 7 0M12 20h.01',
        words: connection === 'offline' ? 'Offline' : "Can't connect",
      }
    : saved ? { className: 'saved-pill', icon: 'M5 12.5l4.5 4.5L19 7.5', words: 'Answers saved' } : null;

  // Always there, so that screen readers hear the sign arrive.
  return (
    <div className="offline-status" role="status">
      {sign && (
        <span className={held ? `${sign.className} held` : sign.className}>
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d={sign.icon} />
          </svg>
          <span className="pill-words">{sign.words}</span>
        </span>
      )}
    </div>
  );
}
