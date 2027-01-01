import { useEffect } from 'react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { refreshReviewCopy } from '../services/review-store';
import './OfflineBanner.css';

/** What is waiting to be sent. Offline there is nothing to do about it, and the bar says "Offline". */
export function OfflineBanner() {
  const { isOnline, queueLength, lastSyncAt, triggerSync } = useOnlineStatus();

  if (!isOnline || queueLength === 0) return null;

  return (
    <div className="offline-banner syncing">
      <div className="banner-content">
        <span className="banner-icon" aria-hidden="true">{'\uD83D\uDD04'}</span>
        <span className="banner-text">
          {queueLength} pending sync {queueLength === 1 ? 'item' : 'items'}
        </span>
        <button className="sync-btn" onClick={triggerSync}>Sync Now</button>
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
