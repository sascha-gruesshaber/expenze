import type { Transaction } from '../../api/hooks';
import type { CategoryColor } from '../../lib/categoryColors';
import { MONTHS_LONG, formatEUR } from '../../lib/format';

const WEEKDAYS = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
const localIso = (d: Date) => d.toLocaleDateString('sv-SE');

/** „Heute“, „Gestern“ oder „Dienstag, 1. Dezember“ (mit Jahr, wenn es nicht das laufende ist). */
export function dayLabel(iso: string, now = new Date()): string {
  if (iso === localIso(now)) return 'Heute';
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (iso === localIso(yesterday)) return 'Gestern';
  const [y, m, d] = iso.split('-').map(Number);
  const weekday = WEEKDAYS[new Date(y, m - 1, d).getDay()];
  return `${weekday}, ${d}. ${MONTHS_LONG[m - 1]}${y === now.getFullYear() ? '' : ` ${y}`}`;
}

/** Zwei Buchstaben für das runde Feld vor dem Empfänger */
function initials(name: string): string {
  const words = name.replace(/[^\p{L}\p{N} ]/gu, ' ').split(/\s+/).filter(Boolean);
  if (!words.length) return '?';
  return (words.length > 1 ? words[0][0] + words[1][0] : words[0].slice(0, 2)).toUpperCase();
}

/** Buchungen nach Tagen gruppiert; ein Tipp öffnet die Details. */
export function DayList({ transactions, colorOf, onOpen }: {
  transactions: Transaction[];
  colorOf: (category: string | null | undefined) => CategoryColor;
  onOpen: (tx: Transaction) => void;
}) {
  const days: { date: string; items: Transaction[] }[] = [];
  for (const tx of transactions) {
    const date = tx.bu_date?.slice(0, 10) ?? '';
    const last = days[days.length - 1];
    if (last && last.date === date) last.items.push(tx);
    else days.push({ date, items: [tx] });
  }

  return (
    <div>
      {days.map((day) => (
        <section key={day.date}>
          <h3 className="text-[12.5px] font-medium text-text-3 pt-3.5 pb-1">{day.date ? dayLabel(day.date) : 'Ohne Datum'}</h3>
          <ul className="divide-y divide-border">
            {day.items.map((tx) => {
              const name = tx.counterparty || tx.description || 'Unbekannt';
              const credit = tx.direction === 'credit';
              const transfer = !!Number(tx.is_transfer);
              return (
                <li key={tx.id}>
                  <button onClick={() => onOpen(tx)} className="w-full flex items-center gap-3 py-2.5 text-left cursor-pointer rounded-lg hover:bg-surface/70 transition-colors -mx-2 px-2 box-content">
                    <span className="w-[34px] h-[34px] rounded-full bg-surface-2 text-text-2 grid place-items-center text-[12px] font-semibold shrink-0" aria-hidden="true">{initials(name)}</span>
                    <span className="flex-1 min-w-0">
                      <span className="block text-[14px] font-medium text-text truncate">{name}</span>
                      <span className="flex items-center gap-1.5 text-[12px] text-text-3">
                        {transfer ? 'Umbuchung' : (
                          <>
                            {tx.category && !credit && <i className="w-2 h-2 rounded-full shrink-0" style={{ background: colorOf(tx.category).fill }} />}
                            <span className="truncate">{tx.category || (credit ? 'Einnahme' : 'Ohne Kategorie')}</span>
                          </>
                        )}
                      </span>
                    </span>
                    <span className={`num text-[14.5px] font-medium shrink-0 ${credit && !transfer ? 'text-good' : 'text-text'}`}>
                      {formatEUR(credit ? tx.amount : -(tx.amount ?? 0), { sign: true })}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
