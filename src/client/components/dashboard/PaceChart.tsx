import { useEffect, useMemo, useRef, useState } from 'react';
import type { MonthPace } from '../../api/hooks';
import { MONTHS_LONG, eur0, formatNum } from '../../lib/format';

const MARGIN = { left: 40, right: 8, top: 20, bottom: 22 };
const STEPS = [100, 200, 250, 500, 1000, 2000, 2500, 5000, 10000, 20000, 25000, 50000, 100000];

/** Achse: höchstens vier Schritte mit glatten Werten */
function axis(max: number): { top: number; ticks: number[] } {
  const step = STEPS.find((s) => max / s <= 4) ?? Math.ceil(max / 4 / 100000) * 100000;
  const ticks: number[] = [];
  for (let v = 0; v <= max; v += step) ticks.push(v);
  return { top: Math.max(max, step), ticks };
}

/**
 * Verlauf des Monats: aufgelaufene Ausgaben je Tag, daneben der übliche Verlauf der Vormonate und im
 * laufenden Monat die Hochrechnung. Die Einnahmen liegen als Obergrenze darüber, solange sie ins Bild passen.
 */
export function PaceChart({ pace, income, month, className = '' }: { pace: MonthPace; income: number; month: string; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    measure();
    return () => observer.disconnect();
  }, []);

  const monthName = MONTHS_LONG[parseInt(month.slice(5, 7)) - 1] ?? '';
  const { days, elapsed, current, typical, projected } = pace;
  const spent = current[current.length - 1] ?? 0;

  // Hochrechnung: vom heutigen Stand zum erwarteten Monatsende, in der Form des üblichen Verlaufs
  const projection = useMemo(() => {
    if (projected === null || elapsed >= days) return null;
    const rise = typical ? typical[days - 1] - typical[elapsed - 1] : 0;
    return Array.from({ length: days }, (_, i) => {
      if (i < elapsed - 1) return null;
      const share = typical && rise > 0 ? (typical[i] - typical[elapsed - 1]) / rise : (i - (elapsed - 1)) / (days - elapsed);
      return spent + (projected - spent) * share;
    });
  }, [projected, elapsed, days, typical, spent]);

  // Höchster Punkt aller Kurven, nicht nur ihr Ende: Eine Erstattung lässt den Stand im Monat wieder fallen
  const peak = Math.max(...current, ...(typical ?? []), projected ?? 0, 1);
  // Die Einnahmen nur zeigen, wenn die Kurven darunter noch lesbar bleiben
  const showIncome = income > 0 && income <= peak * 2.5;
  const { top, ticks } = axis(Math.max(peak, showIncome ? income : 0) * 1.04);

  const { w, h } = size;
  const plotW = Math.max(1, w - MARGIN.left - MARGIN.right);
  const plotH = Math.max(1, h - MARGIN.top - MARGIN.bottom);
  const x = (day: number) => MARGIN.left + (days > 1 ? ((day - 1) / (days - 1)) * plotW : 0);
  // Unter null (Erstattung vor der ersten Ausgabe) bleibt die Kurve auf der Grundlinie
  const y = (v: number) => MARGIN.top + plotH - (Math.min(Math.max(v, 0), top) / top) * plotH;
  const path = (values: (number | null)[]) => {
    let d = '';
    let pen = false;
    values.forEach((v, i) => {
      if (v === null) { pen = false; return; }
      d += `${pen ? 'L' : 'M'}${x(i + 1).toFixed(1)} ${y(v).toFixed(1)}`;
      pen = true;
    });
    return d;
  };

  const dayTicks = [...new Set([1, 8, 15, 22, days])];
  const endX = x(elapsed);
  const endY = y(spent);
  const labelLeft = endX > w - 84;
  // Nah an der Grundlinie steht der Betrag über dem Punkt, sonst läge er auf den Tagen
  const labelY = endY > h - MARGIN.bottom - 20 ? endY - 11 : endY + 17;

  function dayAt(clientX: number): number {
    const rect = box.current!.getBoundingClientRect();
    const rel = (clientX - rect.left - MARGIN.left) / plotW;
    return Math.max(1, Math.min(days, Math.round(1 + rel * (days - 1))));
  }
  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      setHover((d) => Math.max(1, Math.min(days, (d ?? elapsed) + (e.key === 'ArrowRight' ? 1 : -1))));
    } else if (e.key === 'Escape') setHover(null);
  }

  const hoverValue = hover === null ? null : hover <= elapsed ? current[hover - 1] : projection?.[hover - 1] ?? null;
  const tipWidth = tip.current?.offsetWidth ?? 150;
  const tipLeft = hover === null ? 0 : Math.max(0, Math.min(w - tipWidth, x(hover) > w / 2 ? x(hover) - tipWidth - 10 : x(hover) + 10));

  const summary = `Ausgaben im ${monthName}, aufgelaufen je Tag: bis zum ${elapsed}. sind es ${eur0(spent)}`
    + (typical ? `, üblich wären ${eur0(typical[elapsed - 1])}` : '')
    + (projected !== null ? `. Hochrechnung zum Monatsende: ${eur0(projected)}` : '')
    + (showIncome ? `. Einnahmen: ${eur0(income)}` : '') + '.';

  return (
    <div className={className}>
      <div
        ref={box}
        className="relative h-[168px] lg:h-[236px] select-none touch-pan-y outline-hidden focus-visible:ring-2 focus-visible:ring-accent rounded-lg"
        tabIndex={0}
        role="img"
        aria-label={`${summary} Mit den Pfeiltasten gehst du die Tage durch.`}
        onPointerMove={(e) => setHover(dayAt(e.clientX))}
        onPointerDown={(e) => setHover(dayAt(e.clientX))}
        onPointerLeave={() => setHover(null)}
        onBlur={() => setHover(null)}
        onKeyDown={onKeyDown}
      >
        {w > 0 && (
          <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="block overflow-visible" aria-hidden="true">
            {ticks.map((v) => (
              <g key={v}>
                <line x1={MARGIN.left} x2={w - MARGIN.right} y1={y(v)} y2={y(v)} stroke="var(--color-border)" strokeWidth="1" />
                <text x={MARGIN.left - 8} y={y(v) + 4} textAnchor="end" className="num fill-text-3 text-[11px]">{formatNum(v)}</text>
              </g>
            ))}
            {showIncome && (
              <>
                <line x1={MARGIN.left} x2={w - MARGIN.right} y1={y(income)} y2={y(income)} stroke="var(--color-border-2)" strokeWidth="1" />
                <text x={w - MARGIN.right} y={y(income) - 6} textAnchor="end" className="num fill-text-3 text-[11px]">Einnahmen {eur0(income)}</text>
              </>
            )}
            {dayTicks.map((d) => (
              <text key={d} x={x(d)} y={h - 5} textAnchor={d === 1 ? 'start' : d === days ? 'end' : 'middle'} className="num fill-text-3 text-[11px]">{d}.</text>
            ))}

            {current.length > 0 && (
              <path d={`${path(current)}L${endX.toFixed(1)} ${y(0)}L${x(1)} ${y(0)}Z`} fill="var(--color-text)" opacity="0.09" className="pace-late" />
            )}
            {typical && <path d={path(typical)} fill="none" stroke="var(--color-text-3)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />}
            {projection && (
              <path d={path(projection)} fill="none" stroke="var(--color-text)" strokeWidth="2" strokeLinecap="round" strokeDasharray="0.1 6" opacity="0.6" className="pace-late" />
            )}
            <path d={path(current)} pathLength={1} fill="none" stroke="var(--color-text)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" className="pace-line" />

            {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={MARGIN.top} y2={h - MARGIN.bottom} stroke="var(--color-border-2)" strokeWidth="1" />}
            {current.length > 0 && (
              <g className="pace-late">
                <circle cx={endX} cy={endY} r="5" fill="var(--color-text)" stroke="var(--color-bg)" strokeWidth="2" />
                <text x={labelLeft ? endX - 10 : endX + 10} y={labelY} textAnchor={labelLeft ? 'end' : 'start'} className="num fill-text text-[12px] font-semibold">{eur0(spent)}</text>
              </g>
            )}
          </svg>
        )}

        {hover !== null && (
          <div ref={tip} className="absolute top-0 z-10 pointer-events-none min-w-[140px] px-2.5 py-2 rounded-lg bg-surface border border-border-2 shadow-lg text-[12px]" style={{ left: tipLeft }}>
            <div className="font-semibold text-text mb-0.5">{hover}. {monthName}</div>
            {hoverValue !== null && (
              <div className="flex justify-between gap-3 text-text-2">
                {hover <= elapsed ? monthName : 'Hochrechnung'}<span className="num text-text">{eur0(hoverValue)}</span>
              </div>
            )}
            {typical && <div className="flex justify-between gap-3 text-text-2">Üblich<span className="num text-text">{eur0(typical[hover - 1])}</span></div>}
          </div>
        )}
      </div>

      <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2 text-[12px] text-text-2">
        <span className="inline-flex items-center gap-1.5"><i className="w-3.5 border-t-2 border-text" />{monthName}</span>
        {projection && <span className="inline-flex items-center gap-1.5"><i className="w-3.5 border-t-2 border-dotted border-text opacity-70" />Hochrechnung</span>}
        {typical && (
          <span className="inline-flex items-center gap-1.5">
            <i className="w-3.5 border-t-2 border-text-3" />Üblich, Schnitt aus {pace.months === 1 ? 'dem Vormonat' : `${pace.months} Vormonaten`}
          </span>
        )}
      </div>
    </div>
  );
}
