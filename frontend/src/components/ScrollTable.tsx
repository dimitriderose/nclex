import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

/** A table that says so when it is too wide to see all at once. */
export function ScrollTable({ label, children }: { label: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [overflows, setOverflows] = useState(false);

  useEffect(() => {
    const box = ref.current;
    if (!box || typeof ResizeObserver === 'undefined') return;
    // Also fires when a hidden view is shown, which is when the widths first exist.
    const observer = new ResizeObserver(() => setOverflows(box.scrollWidth > box.clientWidth + 1));
    observer.observe(box);
    if (box.firstElementChild) observer.observe(box.firstElementChild);
    return () => observer.disconnect();
  }, []);

  return (
    <>
      {overflows && <p className="swipe-hint">Swipe the table to see more</p>}
      {/* Focusable only when it scrolls, so a keyboard can scroll it. */}
      <div
        ref={ref}
        className="matrix-container"
        {...(overflows ? { tabIndex: 0, role: 'region', 'aria-label': label } : {})}
      >
        {children}
      </div>
    </>
  );
}
