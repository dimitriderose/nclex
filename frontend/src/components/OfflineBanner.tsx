import { useEffect } from 'react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { useHeldPlace } from '../hooks/usePlaceHold';
import { refreshReviewCopy } from '../services/review-store';
import './OfflineBanner.css';

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function OfflineBanner() {
  const { isOnline, queueLength, lastSyncAt, offlineBankSize, offlineCaseCount, triggerSync } = useOnlineStatus();

  const held = useHeldPlace();

  if (isOnline && queueLength === 0) return null;
  // During an exam or case the bar already says "Offline".
  if (!isOnline && held) return null;

  return (
    <div className={`offline-banner ${isOnline ? 'syncing' : 'offline'}`}>
      <div className="banner-content">
        {!isOnline && (
          <>
            <span className="banner-icon" aria-hidden="true">{'\u26A0\uFE0F'}</span>
            <span className="banner-text">
              You're offline. You can practice with {count(offlineBankSize, 'saved question', 'saved questions')} and{' '}
              {count(offlineCaseCount, 'case study', 'case studies')}.
            </span>
          </>
        )}

        {isOnline && queueLength > 0 && (
          <>
            <span className="banner-icon" aria-hidden="true">{'\uD83D\uDD04'}</span>
            <span className="banner-text">
              {queueLength} pending sync {queueLength === 1 ? 'item' : 'items'}
            </span>
            <button className="sync-btn" onClick={triggerSync}>Sync Now</button>
          </>
        )}
      </div>

      {lastSyncAt && (
        <div className="sync-status">
          Last synced: {new Date(lastSyncAt).toLocaleTimeString()}
        </div>
      )}
    </div>
  );
}

/** The amber "Offline" sign in the bar; nothing while online. */
export function SyncStatusIndicator({ icon = true }: { icon?: boolean }) {
  const { isOnline, triggerSync } = useOnlineStatus();

  // Only rendered when logged in, so it is safe to send what was left queued last time.
  useEffect(() => {
    if (!navigator.onLine) return;
    triggerSync()
      .catch(() => {})
      .then(refreshReviewCopy);
  }, [triggerSync]);

  // Always there, so that screen readers hear the sign arrive.
  return (
    <div className="offline-status" role="status">
      {!isOnline && (
        <span className="offline-pill">
          {icon && (
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M3 3l18 18M5 12.5a10 10 0 0 1 5-2.7M19 12.5a10 10 0 0 0-4-2.4M8.5 16a5 5 0 0 1 7 0M12 20h.01" />
            </svg>
          )}
          Offline
        </span>
      )}
    </div>
  );
}
