'use client';
import { Button } from '@barakah/ui';
import { useCallback, useEffect, useRef, useState } from 'react';

// real input only: browsers fire mousemove on their own when the page redraws under a still cursor
const EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;
const KEY = 'barakah.lastActive';

/**
 * Signs the member out after the company's idle limit (FEAT-08). The app renews its sign-in in the background, so
 * the server cannot tell an idle tab from a busy one: the limit is kept here. Activity in any tab counts for all.
 */
export function IdleWatch({
  minutes,
  onIdle,
}: {
  minutes: number | null | undefined;
  onIdle: () => void;
}) {
  const last = useRef(Date.now());
  const [left, setLeft] = useState<number | null>(null);

  const touch = useCallback(() => {
    last.current = Date.now();
    try {
      localStorage.setItem(KEY, String(last.current));
    } catch {
      // storage blocked: this tab keeps its own count
    }
  }, []);

  useEffect(() => {
    if (!minutes) return;
    const limit = minutes * 60;
    const warn = Math.min(60, Math.floor(limit / 2));
    touch();
    const onActivity = () => {
      // once the warning is up, only "Stay signed in" keeps the session, so it is never kept by accident
      if (Date.now() - last.current < (limit - warn) * 1000) touch();
    };
    for (const e of EVENTS) window.addEventListener(e, onActivity, { passive: true });
    const tick = window.setInterval(() => {
      let seen = last.current;
      try {
        seen = Math.max(seen, Number(localStorage.getItem(KEY)) || 0);
      } catch {
        // as above
      }
      last.current = seen;
      const idle = (Date.now() - seen) / 1000;
      if (idle >= limit) {
        setLeft(null);
        onIdle();
      } else setLeft(idle >= limit - warn ? Math.ceil(limit - idle) : null);
    }, 1000);
    return () => {
      for (const e of EVENTS) window.removeEventListener(e, onActivity);
      window.clearInterval(tick);
    };
  }, [minutes, onIdle, touch]);

  if (left === null) return null;
  return (
    <div className="alert alert-warning" role="alert">
      <span>
        You will be signed out in {left} second{left === 1 ? '' : 's'} because there has been no
        activity. Your company signs people out when they are away.
      </span>
      <Button
        small
        variant="secondary"
        onClick={() => {
          touch();
          setLeft(null);
        }}
      >
        Stay signed in
      </Button>
    </div>
  );
}
