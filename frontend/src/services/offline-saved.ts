/**
 * Says when what is saved for offline use changes, and whether a save is under way, so that a
 * page can show it without polling. This tab only.
 */

let saves = 0;
const listeners = new Set<() => void>();

const changed = () => listeners.forEach((listener) => listener());

export const offlineSaved = {
  isSaving: () => saves > 0,

  changed,

  /** Returns an unsubscribe function. */
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },

  /** Marks a save as under way while `work` runs. */
  async during<T>(work: () => Promise<T>): Promise<T> {
    const done = this.begin();
    try {
      return await work();
    } finally {
      done();
    }
  },

  /** Marks a save as under way until the returned function is called. Saves may overlap. */
  begin(): () => void {
    saves++;
    changed();
    let ended = false;
    return () => {
      if (ended) return;
      ended = true;
      saves--;
      changed();
    };
  },
};
