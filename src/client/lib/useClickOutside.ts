import { useEffect, useRef, type RefObject } from 'react';

type Ref = RefObject<HTMLElement | null>;

/** Ruft `handler` bei einem Klick außerhalb von `refs` (nur solange `active`). */
export function useClickOutside(refs: Ref | Ref[], handler: () => void, active = true) {
  const cb = useRef(handler);
  cb.current = handler;
  const list = useRef<Ref[]>([]);
  list.current = Array.isArray(refs) ? refs : [refs];
  useEffect(() => {
    if (!active) return;
    const onDown = (e: MouseEvent) => {
      const els = list.current.map(r => r.current).filter(Boolean) as HTMLElement[];
      if (els.length && !els.some(el => el.contains(e.target as Node))) cb.current();
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [active]);
}
