import { useEffect, useState } from 'react';
import { Link, useNavigate } from '@tanstack/react-router';
import { Line } from 'react-chartjs-2';
import {
  AlertTriangle, ArrowUpRight, Check, Pencil, RefreshCw, Repeat, Sparkles, TrendingUp, X, Zap,
} from 'lucide-react';
import {
  useAnomalies, useBalanceHistory, useGenerateReview, useMonthlyReview, useRecurring, useSetBudget, useApiKey,
  type Anomaly, type CategoryMonthStat, type MonthOverview,
} from '../../api/hooks';
import { MONTHS_SHORT, fmtDate, fmtDateTime, formatEUR, formatPct, monthLong, monthShort } from '../../lib/format';
import { parseAmount } from '../../lib/zones';
import { monthSearch, txSearch, type TxSearch } from '../../lib/urlState';
import { C, alpha, tooltip } from '../../lib/colors';
import { useChartTheme } from '../../lib/theme';
import { useToast } from '../layout/Toast';
import { ChartBox } from '../ChartBox';
import { Card } from '../ui/Card';
import { Button } from '../ui/Button';
import { EmptyState, Loading } from '../ui/States';
import { Notice } from '../ui/Notice';
import { AiSetupHint } from '../AiSetupHint';

const eur = (n: number) => formatEUR(n, { compact: true });
/** „2026-12-15“ → „15. Dez.“ */
function dayMonth(iso: string): string {
  const name = MONTHS_SHORT[parseInt(iso.slice(5, 7)) - 1] ?? '';
  return `${parseInt(iso.slice(8, 10))}. ${name}${name === 'Mai' ? '' : '.'}`;
}

const ANOMALY_ICON: Record<Anomaly['kind'], React.ReactNode> = {
  unusual_amount: <AlertTriangle size={14} className="text-exp-amber" />,
  category_spike: <TrendingUp size={14} className="text-exp-red" />,
  new_recurring: <Repeat size={14} className="text-exp-blue" />,
  price_change: <ArrowUpRight size={14} className="text-exp-red" />,
};

export function ReviewCard({ month, running = false, latestDate }: { month?: string; running?: boolean; latestDate?: string | null }) {
  const { data: review, isLoading } = useMonthlyReview(month);
  const generate = useGenerateReview();
  const { data: key } = useApiKey();

  return (
    <Card
      title={<span className="flex items-center gap-2"><Sparkles size={15} className="text-accent" /> {running ? 'Zwischenstand' : 'Monatsrückblick'}</span>}
      right={monthLong(month)}
    >
      <div className="space-y-3">
        {isLoading ? (
          <Loading className="h-16" />
        ) : review ? (
          <div className="space-y-2">
            <div className="text-[14px] font-semibold text-text leading-snug">{review.headline}</div>
            <p className="text-[13px] text-text-2 leading-relaxed">{review.summary}</p>
            {review.highlights.length > 0 && (
              <ul className="text-[13px] text-text-2 space-y-1 list-disc pl-4 marker:text-text-3">
                {review.highlights.map((h, i) => <li key={i}>{h}</li>)}
              </ul>
            )}
            {review.tips.map((t, i) => (
              <div key={i} className="text-[12px] text-accent bg-accent/5 border border-accent/10 rounded-lg px-3 py-2 flex gap-2">
                <Zap size={13} className="shrink-0 mt-0.5" /> {t}
              </div>
            ))}
            <div className="flex items-center gap-2 text-[11px] text-text-3 pt-1">
              {review.preliminary && <span className="px-1.5 py-0.5 rounded bg-surface-2">vorläufig</span>}
              {review.data_until && latestDate && latestDate > review.data_until && (
                <span className="px-1.5 py-0.5 rounded bg-exp-amber/10 text-exp-amber">neue Buchungen seit {fmtDate(review.data_until)}</span>
              )}
              <span>erstellt {fmtDateTime(review.generated_at)}</span>
              <button onClick={() => month && generate.mutate(month)} disabled={generate.isPending} className="ml-auto flex items-center gap-1 hover:text-text">
                <RefreshCw size={11} className={generate.isPending ? 'animate-spin' : ''} /> aktualisieren
              </button>
            </div>
            {generate.error && <Notice tone="error">{generate.error.message}</Notice>}
          </div>
        ) : key && !key.hasKey ? (
          <AiSetupHint what="den Monatsrückblick" />
        ) : (
          <div className="rounded-xl border border-dashed border-border p-4 text-center">
            <p className="text-[13px] text-text-3 mb-3">
              {running ? 'Der Monat läuft noch. Der bisherige Stand in drei Sätzen.' : `${monthLong(month)} in drei Sätzen: was auffällt und ein Tipp.`}
            </p>
            <Button onClick={() => month && generate.mutate(month)} disabled={!month} busy={generate.isPending} icon={<Sparkles size={14} />}>
              {running ? 'Zwischenstand erstellen' : 'Rückblick erstellen'}
            </Button>
            {generate.error && <Notice tone="error" className="mt-2 text-left">{generate.error.message}</Notice>}
          </div>
        )}

      </div>
    </Card>
  );
}

/** „Fällt auf“: Auffälligkeiten der letzten Wochen als schlichte Liste; ohne Treffer erscheint nichts. */
export function Anomalies({ account }: { account?: string }) {
  const { data } = useAnomalies(account);
  const items = data?.items ?? [];
  if (!items.length) return null;
  return (
    <section>
      <h2 className="font-heading font-semibold text-[15px] text-text mb-1">Fällt auf</h2>
      <ul className="divide-y divide-border">
        {items.slice(0, 4).map((a, i) => (
          <li key={i}>
            <Link to="/transactions" search={txSearch(a.link, account)} className="flex gap-3 items-start py-2.5 -mx-2 px-2 rounded-lg hover:bg-surface/70 transition-colors">
              <span className="mt-0.5 shrink-0">{ANOMALY_ICON[a.kind]}</span>
              <span className="min-w-0">
                <span className="block text-[14px] font-medium text-text">{a.title}</span>
                <span className="block text-[13px] text-text-3">{a.detail}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** „Demnächst fällig“: die nächsten erwarteten Abbuchungen aus den wiederkehrenden Zahlungen. */
export function Upcoming({ account, after }: { account?: string; after?: string | null }) {
  const { data } = useRecurring(account);
  const items = (data?.items ?? [])
    .filter(r => r.active && r.direction === 'debit' && (!after || r.next_date > after))
    .sort((a, b) => a.next_date.localeCompare(b.next_date))
    .slice(0, 4);
  if (!items.length) return null;
  return (
    <section>
      <h2 className="font-heading font-semibold text-[15px] text-text mb-1">Demnächst fällig</h2>
      <ul className="divide-y divide-border">
        {items.map(r => (
          <li key={r.key}>
            <Link to="/transactions" search={txSearch({ counterparty: r.counterparty }, account)} className="flex items-baseline gap-3 py-2 -mx-2 px-2 rounded-lg hover:bg-surface/70 transition-colors">
              <time dateTime={r.next_date} className="num w-[58px] shrink-0 text-[13px] text-text-3">{dayMonth(r.next_date)}</time>
              <span className="flex-1 min-w-0 truncate text-[14px] text-text">{r.counterparty}</span>
              <span className="num text-[14px] font-medium text-text">{formatEUR(r.amount)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function BudgetCard({ overview, account }: { overview?: MonthOverview; account?: string }) {
  const [showAll, setShowAll] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const cats = (overview?.categories ?? []).filter(c => c.spent > 0 || c.budget || c.avg > 0);
  const visible = showAll ? cats : cats.filter((c, i) => i < 7 || c.budget);
  const hasBudgets = cats.some(c => c.budget);
  const scaleMax = Math.max(1, ...cats.map(c => Math.max(c.spent, c.avg)));

  return (
    <Card title={`Ausgaben ${monthLong(overview?.month)}`} right={overview?.is_current && overview.progress < 1 ? `Stand ${fmtDate(overview.latest_date)}` : undefined}>
      {!overview ? <Loading className="h-40" /> : cats.length === 0 ? (
        <EmptyState title="Keine Ausgaben in diesem Monat" className="py-10" />
      ) : (
        <>
          <div className="flex flex-col gap-3">
            {visible.map(c => (
              <BudgetRow key={c.category} c={c} scaleMax={scaleMax} progress={overview.is_current ? overview.progress : 1}
                editing={editing === c.category} onEdit={(v) => setEditing(v ? c.category : null)}
                search={txSearch({ category: c.category, ...monthSearch(overview.month) }, account)} />
            ))}
          </div>
          <div className="flex items-center justify-between mt-4 text-[12px] text-text-3">
            {cats.length > visible.length || showAll ? (
              <button onClick={() => setShowAll(v => !v)} className="hover:text-text">{showAll ? 'weniger' : `alle ${cats.length} Kategorien`}</button>
            ) : <span />}
            {!hasBudgets && <span>Stift = Monatsbudget setzen</span>}
          </div>
        </>
      )}
    </Card>
  );
}

function BudgetRow({ c, scaleMax, progress, editing, onEdit, search }: { c: CategoryMonthStat; scaleMax: number; progress: number; editing: boolean; onEdit: (v: boolean) => void; search: TxSearch }) {
  const setBudget = useSetBudget();
  const { toast, toastError } = useToast();
  const initial = String(c.budget ?? Math.round(c.avg));
  const [value, setValue] = useState(initial);
  // Beim Öffnen immer vom gespeicherten Stand ausgehen, nicht von einer abgebrochenen Eingabe
  useEffect(() => { if (editing) setValue(initial); }, [editing, initial]);
  // Mit Budget: Fortschritt zum Budget. Ohne: Größe relativ zur größten Kategorie, Strich = Schnitt
  const ref = c.budget ?? scaleMax;
  const pct = Math.min(100, (c.spent / ref) * 100);
  const projectedPct = Math.min(100, (c.projected / ref) * 100);
  const avgPct = Math.min(100, (c.avg / scaleMax) * 100);
  // Ampel: gemessen am zeitanteiligen Budget
  const ratio = c.budget ? c.spent / (c.budget * Math.max(progress, 0.05)) : 0;
  const color = !c.budget ? (c.avg > 0 && c.spent > c.avg * 1.25 ? 'bg-exp-red/60' : 'bg-exp-blue/50') : c.spent > c.budget ? 'bg-exp-red' : ratio > 1.1 ? 'bg-exp-amber' : 'bg-good';
  const delta = c.avg > 0 ? Math.round(((c.spent - c.avg) / c.avg) * 100) : null;

  const save = () => {
    // parseAmount versteht „1.200“ und „1.200,50“; leer = Budget entfernen
    const n = parseAmount(value);
    if (value.trim() && (!Number.isFinite(n) || n < 0)) { toast('Betrag fehlt, z. B. 1.200', 'error'); return; }
    setBudget.mutate({ category: c.category, amount: value.trim() ? n : null }, { onError: (e) => toastError(e) });
    onEdit(false);
  };

  return (
    <div className="group">
      <div className="flex items-center justify-between gap-2 mb-1.5">
        <Link to="/transactions" search={search} className="text-[13px] text-text-2 hover:text-text truncate">{c.category}</Link>
        <div className="flex items-center gap-2 shrink-0">
          {editing ? (
            <form onSubmit={(e) => { e.preventDefault(); save(); }} className="flex items-center gap-1">
              <input autoFocus value={value} onChange={e => setValue(e.target.value)} onKeyDown={e => e.key === 'Escape' && onEdit(false)} inputMode="decimal"
                className="w-20 bg-surface-2 border border-border rounded-md px-1.5 py-0.5 text-[12px] text-right outline-hidden focus:border-accent" placeholder="leer = keins" aria-label="Monatsbudget" />
              <span className="text-[12px] text-text-3">€</span>
              <button type="submit" aria-label="Speichern" className="text-accent"><Check size={13} /></button>
              <button type="button" aria-label="Abbrechen" onClick={() => onEdit(false)} className="text-text-3"><X size={13} /></button>
            </form>
          ) : (
            <>
              <span className="text-[13px] text-text font-semibold">{eur(c.spent)}</span>
              <button
                onClick={() => onEdit(true)}
                title={c.budget ? 'Budget ändern' : 'Budget setzen'}
                aria-label={`Budget für ${c.category} ${c.budget ? 'ändern' : 'setzen'}`}
                className="inline-flex items-center justify-end gap-1 min-w-[84px] min-h-[24px] -my-1 px-1.5 rounded-md text-[11px] text-text-3 hover:bg-surface-2 hover:text-text-2"
              >
                {c.budget ? `von ${eur(c.budget)}` : c.avg > 0 ? `Ø ${eur(c.avg)}` : 'neu'}
                <Pencil size={11} className="opacity-60 group-hover:opacity-100" />
              </button>
            </>
          )}
        </div>
      </div>
      <div className="relative h-1.5 bg-surface-2 rounded-full overflow-visible">
        <div className={`h-full rounded-full ${color} transition-all duration-500`} style={{ width: `${pct}%` }} />
        {!c.budget && c.avg > 0 && (
          <div className="absolute top-[-2px] h-[10px] w-[2px] bg-text-2/50 rounded" style={{ left: `${avgPct}%` }} title={`Schnitt: ${eur(c.avg)}`} />
        )}
        {c.budget && c.projected > c.spent && (
          <div className="absolute top-[-2px] h-[10px] w-[2px] bg-text-3/60 rounded" style={{ left: `${projectedPct}%` }} title={`Hochrechnung: ${eur(c.projected)}`} />
        )}
      </div>
      {(c.budget && c.projected > c.budget) || (delta !== null && Math.abs(delta) >= 25 && c.spent > 30) ? (
        <div className="text-[11px] mt-1 text-text-3">
          {c.budget && c.projected > c.budget
            ? <span className="text-exp-red">Hochrechnung {eur(c.projected)} – {eur(c.projected - c.budget)} über Budget</span>
            : <span className={delta! > 0 ? 'text-exp-red' : 'text-good'}>{delta! > 0 ? '+' : ''}{formatPct(delta)} ggü. Schnitt</span>}
        </div>
      ) : null}
    </div>
  );
}

export function RecurringCard({ account }: { account?: string }) {
  const { data, isLoading } = useRecurring(account);
  const items = (data?.items ?? []).filter(r => r.active && r.direction === 'debit');
  const [showAll, setShowAll] = useState(false);
  const visible = showAll ? items : items.slice(0, 7);

  return (
    <Card title="Fixkosten und Abos" right={data ? `${eur(data.monthly_total)} / Monat` : undefined}>
      {isLoading ? <Loading className="h-40" /> : items.length === 0 ? (
        <EmptyState title="Noch keine wiederkehrenden Zahlungen erkannt" text="Dafür braucht es mindestens drei Monate Daten." className="py-8" />
      ) : (
        <>
          <div className="flex flex-col">
            {visible.map(r => (
              <Link key={r.key} to="/transactions" search={txSearch({ counterparty: r.counterparty }, account)}
                className="flex items-center gap-3 py-2.5 border-b border-border/60 last:border-0 hover:bg-surface-2/50 -mx-2 px-2 rounded-lg">
                <div className="flex-1 min-w-0">
                  <div className="text-[13px] text-text truncate">{r.counterparty}</div>
                  <div className="text-[11px] text-text-3">
                    {r.rhythm} · nächste {fmtDate(r.next_date)}
                    {r.category ? ` · ${r.category}` : ''}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-[13px] font-semibold text-text">{formatEUR(r.amount)}</div>
                  {r.price_change && r.price_change.to > r.price_change.from && (
                    <div className="text-[11px] text-exp-red">vorher {formatEUR(r.price_change.from)}</div>
                  )}
                </div>
              </Link>
            ))}
          </div>
          {items.length > 7 && (
            <button onClick={() => setShowAll(v => !v)} className="mt-3 text-[12px] text-text-3 hover:text-text self-start">
              {showAll ? 'weniger' : `alle ${items.length} anzeigen`}
            </button>
          )}
          <div className="mt-3 text-[12px] text-text-3">Aufs Jahr gerechnet: <span className="text-text font-semibold">{eur((data?.monthly_total ?? 0) * 12)}</span></div>
        </>
      )}
    </Card>
  );
}

export function BalanceCard({ account }: { account?: string }) {
  useChartTheme();
  const { data } = useBalanceHistory(account);
  const navigate = useNavigate();
  const series = data?.series ?? [];
  if (series.length < 2) return null;
  const last = series[series.length - 1];
  const prev = series[Math.max(0, series.length - 13)];
  const diff = last.total - prev.total;

  return (
    <Card title="Kontostand" right={<span>{formatEUR(last.total, { decimals: 0 })} <span className={diff >= 0 ? 'text-good' : 'text-exp-red'}>({formatEUR(diff, { sign: true, decimals: 0 })} seit {monthLong(prev.month)})</span></span>}>
      <ChartBox className="h-[220px]">
        <Line
          data={{
            labels: series.map(s => monthShort(s.month)),
            datasets: [{
              label: 'Summe der Konten',
              data: series.map(s => s.total),
              borderColor: C.blue,
              backgroundColor: alpha(C.blue, 0.08),
              fill: true,
              tension: 0.3,
              borderWidth: 2,
              pointRadius: 0,
              pointHoverRadius: 4,
            }],
          }}
          options={{
            maintainAspectRatio: false,
            interaction: { mode: 'index', intersect: false },
            onClick: (_e, els) => {
              const s = series[els[0]?.index ?? -1];
              if (s) navigate({ to: '/transactions', search: txSearch(monthSearch(s.month), account) });
            },
            plugins: {
              legend: { display: false },
              tooltip: {
                ...tooltip(),
                callbacks: {
                  label: (ctx) => {
                    const s = series[ctx.dataIndex];
                    return [`Summe: ${formatEUR(s.total)}`, ...Object.entries(s.accounts).map(([n, v]) => `${n}: ${formatEUR(v)}`)];
                  },
                },
              },
            },
            scales: {
              x: { grid: { display: false }, ticks: { color: C.text3, font: { size: 11 }, maxTicksLimit: 8 } },
              y: { grid: { color: C.grid }, ticks: { color: C.text3, font: { size: 11 }, callback: (v) => formatEUR(Number(v), { decimals: 0 }) } },
            },
          }}
        />
      </ChartBox>
    </Card>
  );
}
