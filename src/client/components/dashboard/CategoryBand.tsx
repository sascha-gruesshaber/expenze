import { useEffect, useRef, useState } from 'react';
import { Link } from '@tanstack/react-router';
import type { MonthOverview } from '../../api/hooks';
import type { CategoryColor } from '../../lib/categoryColors';
import { eur0, formatPct, monthLong } from '../../lib/format';
import { monthSearch, txSearch } from '../../lib/urlState';

const GAP = 2;
/** Ab dieser Breite passt der Anteil mit Luft in das Feld */
const LABEL_MIN = 46;

/**
 * „Wohin es ging“: die Ausgaben des Monats als ein Band, aufgeteilt nach Kategorien. Felder und Legende
 * führen zu den Buchungen der Kategorie. Kategorien ohne eigene Farbe stehen gemeinsam als „Weitere“ am Ende.
 */
export function CategoryBand({ overview, colorOf, account }: {
  overview: MonthOverview;
  colorOf: (category: string) => CategoryColor;
  account?: string;
}) {
  const band = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = band.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setWidth(el.clientWidth));
    observer.observe(el);
    setWidth(el.clientWidth);
    return () => observer.disconnect();
  }, []);

  const spent = overview.categories.filter((c) => c.spent > 0);
  const rest = colorOf('');
  const named = spent.filter((c) => colorOf(c.category) !== rest);
  const others = spent.filter((c) => colorOf(c.category) === rest);
  const parts = [
    ...named.map((c) => ({ name: c.category, amount: c.spent, color: colorOf(c.category), category: c.category as string | null })),
    // Eine einzelne Kategorie ohne Farbe behält ihren Namen
    ...(others.length === 1
      ? [{ name: others[0].category, amount: others[0].spent, color: rest, category: others[0].category as string | null }]
      : others.length > 1
        ? [{ name: `${others.length} weitere`, amount: others.reduce((s, c) => s + c.spent, 0), color: rest, category: null }]
        : []),
  ];
  const total = parts.reduce((s, p) => s + p.amount, 0);
  if (!total) return null;

  const month = monthSearch(overview.month);
  const usable = width - GAP * (parts.length - 1);
  const search = (category: string) => txSearch({ ...month, category }, account);

  return (
    <div>
      {/* Für Maus und Finger; Tastatur und Screenreader nehmen die Legende darunter, die dasselbe als Liste von Links zeigt */}
      <div ref={band} className="band-unroll flex h-7" style={{ gap: GAP }} aria-hidden="true">
        {parts.map((p) => {
          const share = p.amount / total;
          const label = formatPct(share * 100);
          const props = {
            title: `${p.name}: ${eur0(p.amount)} (${label})`,
            className: `min-w-[3px] rounded-[4px] flex items-center pl-[7px] text-[12px] font-semibold overflow-hidden ${p.category ? 'hover:brightness-110 transition-[filter]' : ''}`,
            style: { flex: `${p.amount} 1 0`, background: p.color.fill, color: p.color.on },
          };
          const text = share * usable >= LABEL_MIN && label;
          // „Weitere“ ist keine einzelne Kategorie und führt deshalb nirgends hin
          return p.category
            ? <Link key={p.name} to="/transactions" search={search(p.category)} tabIndex={-1} {...props}>{text}</Link>
            : <div key={p.name} {...props}>{text}</div>;
        })}
      </div>
      <ul className="flex flex-wrap gap-x-5 gap-y-1.5 mt-3 text-[13px]" aria-label={`Ausgaben im ${monthLong(overview.month)} nach Kategorie`}>
        {parts.map((p) => {
          const entry = (
            <>
              <i className="w-2 h-2 rounded-full shrink-0" style={{ background: p.color.fill }} />
              <span className={`text-text-2 ${p.category ? 'group-hover:text-text transition-colors' : ''}`}>{p.name}</span>
              <span className="num text-text">{eur0(p.amount)}</span>
            </>
          );
          return (
            <li key={p.name}>
              {p.category
                ? <Link to="/transactions" search={search(p.category)} className="inline-flex items-center gap-2 whitespace-nowrap group">{entry}</Link>
                : <span className="inline-flex items-center gap-2 whitespace-nowrap">{entry}</span>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
