import { useEffect, useRef, type RefObject } from 'react';

/** Ruft `handler` bei einem Klick außerhalb von `ref` (nur solange `active`). */
export function useClickOutside(ref: RefObject<HTMLElement | null>, handler: () => void, active = true) {
  const cb = useRef(handler);
  cb.current = handler;
  useEffect(() => {
    if (!active) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) cb.current();
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [ref, active]);
}
