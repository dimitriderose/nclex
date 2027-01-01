import { useState, useEffect, useCallback } from 'react';
import { syncQueue } from '../services/sync-queue';
import { offlineBank } from '../services/offline-bank';
import { offlineCases } from '../services/offline-cases';
import { refreshReviewCopy } from '../services/review-store';
import { getStudyDataUser, onStudyDataUserChange } from '../services/user-study-data';
import type { OfflineState } from '../types/content';

// Lets the first screen load first.
export const EARLY_FILL_DELAY_MS = 5000;

export function useOnlineStatus(): OfflineState & {
  offlineCaseCount: number;
  triggerSync: () => Promise<void>;
} {
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [queueLength, setQueueLength] = useState(syncQueue.getQueueLength());
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null);
  const [offlineBankSize, setOfflineBankSize] = useState(offlineBank.getBankSize());

  const [offlineCaseCount, setOfflineCaseCount] = useState(offlineCases.getCases().length);

  const triggerSync = useCallback(async () => {
    const student = getStudyDataUser();
    const result = await syncQueue.flush();
    setQueueLength(syncQueue.getQueueLength());
    if (result.success > 0 && getStudyDataUser() === student) {
      setLastSyncAt(new Date().toISOString());
      // What was sent may have changed what is due.
      refreshReviewCopy();
    }
  }, []);

  // The banner stays mounted from one student to the next.
  useEffect(
    () =>
      onStudyDataUserChange(() => {
        setQueueLength(syncQueue.getQueueLength());
        setLastSyncAt(null);
      }),
    []
  );

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      // Auto-flush sync queue on reconnect
      triggerSync();
    };

    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [triggerSync]);

  // Offline-bank population trigger (Phase 3 / PRD §5.9): "session end" isn't a single
  // browser event, so we treat the tab going hidden (user switches away/minimizes — the
  // most reliable cross-browser proxy for "wrapping up a session", unlike 'beforeunload'
  // which is unreliable for async work) and the connection actually going offline as the
  // two practical "session end" signals. Both are while-online checks (regeneration needs
  // network); `maybeRegenerateBank` itself decides whether to do anything (signed in, bank
  // stale, no recent failed refill), so this is safe to fire opportunistically.
  useEffect(() => {
    const maybeRegenerate = () => {
      if (!navigator.onLine) return;
      refreshReviewCopy();
      offlineBank.maybeRegenerateBank()
        .then((didRegenerate) => {
          if (didRegenerate) {
            setOfflineBankSize(offlineBank.getBankSize());
          }
        })
        .catch(() => {});
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        maybeRegenerate();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', maybeRegenerate);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', maybeRegenerate);
    };
  }, []);

  // Signal may be lost before the tab is ever hidden, so some are saved soon after the app opens,
  // or once a student signs in or the connection returns.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const fill = () => {
      if (!navigator.onLine) return;
      offlineBank.fillFromSaved()
        .then((saved) => {
          if (!saved) return;
          setOfflineBankSize(offlineBank.getBankSize());
          setOfflineCaseCount(offlineCases.getCases().length);
        })
        .catch(() => {});
    };
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(fill, EARLY_FILL_DELAY_MS);
    };

    schedule();
    window.addEventListener('online', schedule);
    const unsubscribe = onStudyDataUserChange(schedule);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('online', schedule);
      unsubscribe();
    };
  }, []);

  // Periodically check queue length
  useEffect(() => {
    const interval = setInterval(() => {
      setQueueLength(syncQueue.getQueueLength());
      setOfflineBankSize(offlineBank.getBankSize());
      setOfflineCaseCount(offlineCases.getCases().length);
    }, 5000);
    return () => clearInterval(interval);
  }, []);

  return { isOnline, queueLength, lastSyncAt, offlineBankSize, offlineCaseCount, triggerSync };
}
