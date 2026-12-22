/**
 * Sync queue for offline operations
 * Queues stats/flags operations when offline, flushes on reconnect
 */

import type { SyncQueueItem } from '../types/content';
import { api } from './api';
import { watchForStudyDataClear } from './user-study-data';

const QUEUE_KEY = 'nclex:sync_queue';
const MAX_RETRIES = 3;

let inFlight: Promise<{ success: number; failed: number }> | null = null;

// An expired login or an unreachable server says nothing about the item itself.
export function isTransient(e: unknown): boolean {
  const status = (e as { status?: number } | null)?.status;
  return e instanceof TypeError || status === 401 || status === 403 || status === 503;
}

export const syncQueue = {
  getQueue(): SyncQueueItem[] {
    try {
      const raw = localStorage.getItem(QUEUE_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  },

  saveQueue(queue: SyncQueueItem[]): void {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
  },

  /**
   * Add an operation to the sync queue
   */
  enqueue(type: SyncQueueItem['type'], payload: Record<string, unknown>): void {
    const queue = this.getQueue();
    const item: SyncQueueItem = {
      id: crypto.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      type,
      payload,
      createdAt: new Date().toISOString(),
      retries: 0,
    };
    queue.push(item);
    this.saveQueue(queue);
  },

  /**
   * Flush the queue - process all pending operations
   * Returns number of successful operations.
   * Callers that arrive while a flush is running share its result.
   */
  flush(): Promise<{ success: number; failed: number }> {
    inFlight ??= this.sendQueued().finally(() => {
      inFlight = null;
    });
    return inFlight;
  },

  async sendQueued(): Promise<{ success: number; failed: number }> {
    const queue = this.getQueue();
    if (queue.length === 0) return { success: 0, failed: 0 };

    let success = 0;
    let failed = 0;
    const done = new Set<string>();
    const retried = new Map<string, number>();

    const cleared = watchForStudyDataClear();

    for (const item of queue) {
      // The account was deleted mid-flush: send and save nothing more.
      if (cleared()) return { success, failed };

      try {
        await this.processItem(item);
        success++;
        done.add(item.id);
      } catch (e) {
        console.warn(`Sync failed for ${item.type}:`, e);
        if (!isTransient(e)) {
          const retries = item.retries + 1;
          if (retries < MAX_RETRIES) {
            retried.set(item.id, retries);
          } else {
            done.add(item.id);
          }
        }
        failed++;
      }
    }

    if (cleared()) return { success, failed };
    // Read again: items may have been enqueued while we were sending.
    const remaining = this.getQueue()
      .filter((item) => !done.has(item.id))
      .map((item) => ({ ...item, retries: retried.get(item.id) ?? item.retries }));
    this.saveQueue(remaining);
    return { success, failed };
  },

  /**
   * Process a single queue item
   */
  async processItem(item: SyncQueueItem): Promise<void> {
    switch (item.type) {
      case 'stats_update':
        await api.updateStats(item.payload);
        break;
      case 'flag_create':
        await api.createFlag(item.payload as Parameters<typeof api.createFlag>[0]);
        break;
      case 'flag_update': {
        const { id, ...data } = item.payload as { id: string } & Record<string, unknown>;
        await api.updateFlag(id, data);
        break;
      }
      case 'flag_delete':
        await api.deleteFlag(item.payload.id as string);
        break;
      case 'history_append':
        await api.appendHistory(item.payload);
        break;
      case 'report_create':
        await api.submitReport(item.payload as Parameters<typeof api.submitReport>[0]);
        break;
      default:
        console.warn('Unknown sync queue item type:', item.type);
    }
  },

  getQueueLength(): number {
    return this.getQueue().length;
  },

  clearQueue(): void {
    localStorage.removeItem(QUEUE_KEY);
  },
};
