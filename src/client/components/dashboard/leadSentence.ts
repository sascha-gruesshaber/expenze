import type { MonthOverview } from '../../api/hooks';
import { MONTHS_LONG, eur0 } from '../../lib/format';

/**
 * Der Satz, mit dem die Übersicht beginnt: was im Monat rausgegangen ist und wie das zum üblichen
 * Verlauf steht. Im laufenden Monat zählt der Stand am selben Tag, sonst das Monatsende.
 */
export function leadSentence(o: Pick<MonthOverview, 'month' | 'is_current' | 'progress' | 'expenses' | 'pace'>): string {
  const month = MONTHS_LONG[parseInt(o.month.slice(5, 7)) - 1];
  const running = o.is_current && o.progress < 1;
  const spent = o.expenses;
  if (spent <= 0) return running ? `Im ${month} ist noch nichts rausgegangen.` : `Im ${month} ist nichts rausgegangen.`;

  const first = `Im ${month} sind ${running ? 'bisher ' : ''}${eur0(spent)} rausgegangen.`;
  const typical = o.pace.typical?.[(running ? o.pace.elapsed : o.pace.days) - 1];
  if (!typical) return first;
  const than = running ? `sonst bis zum ${o.pace.elapsed}.` : 'im Schnitt der Monate davor.';
  const diff = spent - typical;
  // Unter 3 % (mindestens 10 €) ist kein Unterschied, der eine Aussage trägt
  if (Math.abs(diff) < Math.max(10, typical * 0.03)) return `${first} Das ist etwa so viel wie ${than}`;
  return `${first} Das sind ${eur0(Math.abs(diff))} ${diff < 0 ? 'weniger' : 'mehr'} als ${than}`;
}
