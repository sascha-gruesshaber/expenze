import { useEffect, useRef, type ReactNode } from 'react';
import { Chart } from 'chart.js';

/**
 * Rahmen für ein Chart.js-Diagramm. Die Größe kommt allein aus dem Layout (`className`, z. B. eine Höhe):
 * - Die Canvas liegt absolut darin, ihre Größe wirkt also nicht aufs Layout zurück (sonst scrollt die Seite seitlich).
 * - Der Rahmen schneidet ab: Eine Canvas mit veralteter Größe kann nicht über Nachbarkarten zeichnen.
 * - Eigener ResizeObserver: Safari verpasst beim Laden gelegentlich Chart.js' eigene Größenmeldung, das Diagramm
 *   bleibt dann in einer alten Breite stehen. Hier wird bei jeder Größenänderung und nach dem Einhängen nachgemessen.
 */
export function ChartBox({ className = '', children }: { className?: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let frame = 0;
    const fit = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const canvas = el.querySelector('canvas');
        const chart = canvas ? Chart.getChart(canvas) : undefined;
        const w = el.clientWidth, h = el.clientHeight;
        if (chart && w && h && (Math.abs(chart.width - w) > 1 || Math.abs(chart.height - h) > 1)) chart.resize();
      });
    };
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    fit();
    document.fonts?.ready.then(fit);
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, []);

  return (
    <div className={`relative min-w-0 ${className}`}>
      <div ref={box} className="absolute inset-0 overflow-hidden">{children}</div>
    </div>
  );
}
