import { useEffect, useState } from 'react';
import { Link, useNavigate } from '@tanstack/react-router';
import { Line } from 'react-chartjs-2';
import {
  AlertTriangle, ArrowUpRight, Check, Loader2, Pencil, RefreshCw, Repeat, Sparkles, TrendingUp, X, Zap,
} from 'lucide-react';
import {
  useAnomalies, useBalanceHistory, useGenerateReview, useMonthlyReview, useRecurring, useSetBudget, useApiKey,
  type Anomaly, type CategoryMonthStat, type MonthOverview,
} from '../../api/hooks';
import { fmtDate, formatEUR } from '../../lib/format';
import { parseAmount } from '../../lib/zones';
import { useToast } from '../layout/Toast';
import { ChartBox } from '../ChartBox';

const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
export const monthLabel = (m?: string) => (m ? `${MONTHS[parseInt(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}` : '');
const eur0 = (n: number) => formatEUR(n, { decimals: n < 10 && n > -10 ? 2 : 0 });

/** Search-Params für die Transaktionsliste inkl. Kontofilter. */
function txSearch(params: Record<string, string | undefined>, account?: string) {
  const s: Record<string, string> = {};
  for (const [k, v] of Object.entries(params)) if (v) s[k] = v;
  if (account) s.account = account;
  return s;
}

export function Card({ title, right, children, className = '' }: { title: React.ReactNode; right?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <div className={`bg-surface rounded-2xl shadow-card p-5 md:p-6 flex flex-col min-w-0 ${className}`}>
      <div className="flex items-center justify-between gap-3 mb-4">
        <span className="font-heading font-semibold text-[15px] text-text">{title}</span>
        {right && <span className="text-[12px] text-text-3">{right}</span>}
      </div>
      {children}
    </div>
  );
}

// ── Monatsrückblick + Auffälligkeiten ───────────────────────────────

const ANOMALY_ICON: Record<Anomaly['kind'], React.ReactNode> = {
  unusual_amount: <AlertTriangle size={14} className="text-exp-amber" />,
  category_spike: <TrendingUp size={14} className="text-exp-red" />,
  new_recurring: <Repeat size={14} className="text-exp-blue" />,
  price_change: <ArrowUpRight size={14} className="text-exp-red" />,
};

export function ReviewCard({ month, running = false, account, latestDate, showAnomalies = true }: { month?: string; running?: boolean; account?: string; latestDate?: string | null; showAnomalies?: boolean }) {
  const { data: review, isLoading } = useMonthlyReview(month);
  const generate = useGenerateReview();
  const { data: anomalies } = useAnomalies(account);
  const { data: key } = useApiKey();
  const items = anomalies?.items ?? [];

  return (
    <Card
      title={<span className="flex items-center gap-2"><Sparkles size={15} className="text-accent" /> {running ? 'Zwischenstand' : 'Monatsrückblick'}</span>}
      right={monthLabel(month)}
    >
      <div className="space-y-3">
        {isLoading ? (
          <div className="h-16 rounded-xl bg-surface-2 animate-pulse" />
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
              <span>erstellt {new Date(review.generated_at).toLocaleDateString('de-DE')}</span>
              <button onClick={() => month && generate.mutate(month)} disabled={generate.isPending} className="ml-auto flex items-center gap-1 hover:text-text">
                <RefreshCw size={11} className={generate.isPending ? 'animate-spin' : ''} /> aktualisieren
              </button>
            </div>
            {generate.error && <div className="text-[12px] text-exp-red">{(generate.error as Error).message}</div>}
          </div>
        ) : (
          <div className="rounded-xl border border-dashed border-border p-4 text-center">
            <p className="text-[13px] text-text-3 mb-3">
              {running
                ? 'Der Monat läuft noch. Lass dir den bisherigen Stand in drei Sätzen erklären.'
                : `Lass dir den ${monthLabel(month)} in drei Sätzen erklären – mit dem, was auffällt, und einem konkreten Tipp.`}
            </p>
            {key && !key.hasKey ? (
              <Link to="/settings" search={{} as any} className="text-[12px] text-accent underline">OpenRouter-Key in den Einstellungen hinterlegen</Link>
            ) : (
              <button onClick={() => month && generate.mutate(month)} disabled={generate.isPending || !month}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-accent text-white text-[13px] font-medium hover:bg-accent/90 disabled:opacity-50">
                {generate.isPending ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />} {running ? 'Zwischenstand erstellen' : 'Rückblick erstellen'}
              </button>
            )}
            {generate.error && <div className="text-[12px] text-exp-red mt-2">{(generate.error as Error).message}</div>}
          </div>
        )}

        {showAnomalies && <div className="pt-2">
          <div className="text-[11px] uppercase tracking-wider text-text-3 font-semibold mb-2">Auffällig in den letzten Wochen</div>
          {items.length === 0 ? (
            <div className="text-[13px] text-text-3">Nichts Ungewöhnliches in den letzten Wochen.</div>
          ) : (
            <div className="space-y-1">
              {items.slice(0, 5).map((a, i) => (
                <Link key={i} to="/transactions" search={txSearch(a.link, account) as any}
                  className="flex gap-2.5 items-start rounded-lg px-2 py-1.5 -mx-2 hover:bg-surface-2 transition-colors">
                  <span className="mt-0.5">{ANOMALY_ICON[a.kind]}</span>
                  <span className="min-w-0">
                    <span className="block text-[13px] text-text">{a.title}</span>
                    <span className="block text-[12px] text-text-3">{a.detail}</span>
                  </span>
                </Link>
              ))}
            </div>
          )}
        </div>}
      </div>
    </Card>
  );
}

// ── Budgets & Kategorien ────────────────────────────────────────────

export function BudgetCard({ overview, account }: { overview?: MonthOverview; account?: string }) {
  const [showAll, setShowAll] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const cats = (overview?.categories ?? []).filter(c => c.spent > 0 || c.budget || c.avg > 0);
  const visible = showAll ? cats : cats.filter((c, i) => i < 7 || c.budget);
  const hasBudgets = cats.some(c => c.budget);
  const scaleMax = Math.max(1, ...cats.map(c => Math.max(c.spent, c.avg)));
  const [y, m] = (overview?.month ?? '').split('-');

  return (
    <Card title={`Ausgaben ${monthLabel(overview?.month)}`} right={overview?.is_current && overview.progress < 1 ? `Stand ${fmtDate(overview.latest_date)}` : undefined}>
      {!overview ? <div className="h-40 rounded-xl bg-surface-2 animate-pulse" /> : cats.length === 0 ? (
        <div className="text-text-3 text-sm text-center py-10">Keine Ausgaben in diesem Monat</div>
      ) : (
        <>
          <div className="flex flex-col gap-3">
            {visible.map(c => (
              <BudgetRow key={c.category} c={c} scaleMax={scaleMax} progress={overview.is_current ? overview.progress : 1}
                editing={editing === c.category} onEdit={(v) => setEditing(v ? c.category : null)}
                search={txSearch({ category: c.category, year: y, month: String(parseInt(m)) }, account)} />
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

function BudgetRow({ c, scaleMax, progress, editing, onEdit, search }: { c: CategoryMonthStat; scaleMax: number; progress: number; editing: boolean; onEdit: (v: boolean) => void; search: Record<string, string> }) {
  const setBudget = useSetBudget();
  const { toast } = useToast();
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
  const color = !c.budget ? (c.avg > 0 && c.spent > c.avg * 1.25 ? 'bg-exp-red/60' : 'bg-exp-blue/50') : c.spent > c.budget ? 'bg-exp-red' : ratio > 1.1 ? 'bg-exp-amber' : 'bg-accent';
  const delta = c.avg > 0 ? Math.round(((c.spent - c.avg) / c.avg) * 100) : null;

  const save = () => {
    // parseAmount versteht „1.200“ und „1.200,50“; leer = Budget entfernen
    const n = parseAmount(value);
    if (value.trim() && (!Number.isFinite(n) || n < 0)) { toast('Bitte einen Betrag eingeben, z. B. 1.200', 'error'); return; }
    setBudget.mutate({ category: c.category, amount: value.trim() ? n : null }, { onError: (e) => toast((e as Error).message, 'error') });
    onEdit(false);
  };

  return (
    <div className="group">
      <div className="flex items-center justify-between gap-2 mb-1.5">
        <Link to="/transactions" search={search as any} className="text-[13px] text-text-2 hover:text-text truncate">{c.category}</Link>
        <div className="flex items-center gap-2 shrink-0">
          {editing ? (
            <form onSubmit={(e) => { e.preventDefault(); save(); }} className="flex items-center gap-1">
              <input autoFocus value={value} onChange={e => setValue(e.target.value)} onKeyDown={e => e.key === 'Escape' && onEdit(false)} inputMode="decimal"
                className="w-20 bg-surface-2 border border-border rounded-md px-1.5 py-0.5 text-[12px] text-right" placeholder="leer = keins" aria-label="Monatsbudget" />
              <span className="text-[12px] text-text-3">€</span>
              <button type="submit" aria-label="Speichern" className="text-accent"><Check size={13} /></button>
              <button type="button" aria-label="Abbrechen" onClick={() => onEdit(false)} className="text-text-3"><X size={13} /></button>
            </form>
          ) : (
            <>
              <span className="text-[13px] text-text font-semibold tabular-nums">{eur0(c.spent)}</span>
              <button
                onClick={() => onEdit(true)}
                title={c.budget ? 'Budget ändern' : 'Budget setzen'}
                aria-label={`Budget für ${c.category} ${c.budget ? 'ändern' : 'setzen'}`}
                className="inline-flex items-center justify-end gap-1 min-w-[84px] min-h-[24px] -my-1 px-1.5 rounded-md text-[11px] text-text-3 tabular-nums hover:bg-surface-2 hover:text-text-2"
              >
                {c.budget ? `von ${eur0(c.budget)}` : c.avg > 0 ? `Ø ${eur0(c.avg)}` : 'neu'}
                <Pencil size={11} className="opacity-60 group-hover:opacity-100" />
              </button>
            </>
          )}
        </div>
      </div>
      <div className="relative h-1.5 bg-surface-2 rounded-full overflow-visible">
        <div className={`h-full rounded-full ${color} transition-all duration-500`} style={{ width: `${pct}%` }} />
        {!c.budget && c.avg > 0 && (
          <div className="absolute top-[-2px] h-[10px] w-[2px] bg-text-2/50 rounded" style={{ left: `${avgPct}%` }} title={`Schnitt: ${eur0(c.avg)}`} />
        )}
        {c.budget && c.projected > c.spent && (
          <div className="absolute top-[-2px] h-[10px] w-[2px] bg-text-3/60 rounded" style={{ left: `${projectedPct}%` }} title={`Hochrechnung: ${eur0(c.projected)}`} />
        )}
      </div>
      {(c.budget && c.projected > c.budget) || (delta !== null && Math.abs(delta) >= 25 && c.spent > 30) ? (
        <div className="text-[11px] mt-1 text-text-3">
          {c.budget && c.projected > c.budget
            ? <span className="text-exp-red">Hochrechnung {eur0(c.projected)} – {eur0(c.projected - c.budget)} über Budget</span>
            : <span className={delta! > 0 ? 'text-exp-red' : 'text-accent'}>{delta! > 0 ? '+' : ''}{delta} % ggü. Schnitt</span>}
        </div>
      ) : null}
    </div>
  );
}

// ── Fixkosten & Abos ────────────────────────────────────────────────

export function RecurringCard({ account }: { account?: string }) {
  const { data, isLoading } = useRecurring(account);
  const items = (data?.items ?? []).filter(r => r.active && r.direction === 'debit');
  const [showAll, setShowAll] = useState(false);
  const visible = showAll ? items : items.slice(0, 7);

  return (
    <Card title="Fixkosten & Abos" right={data ? `${eur0(data.monthly_total)} / Monat` : undefined}>
      {isLoading ? <div className="h-40 rounded-xl bg-surface-2 animate-pulse" /> : items.length === 0 ? (
        <div className="text-text-3 text-[13px] text-center py-8">Noch keine wiederkehrenden Zahlungen erkannt. Dafür braucht es mindestens drei Monate Daten.</div>
      ) : (
        <>
          <div className="flex flex-col">
            {visible.map(r => (
              <Link key={r.key} to="/transactions" search={txSearch({ counterparty: r.counterparty }, account) as any}
                className="flex items-center gap-3 py-2.5 border-b border-border/60 last:border-0 hover:bg-surface-2/50 -mx-2 px-2 rounded-lg">
                <div className="flex-1 min-w-0">
                  <div className="text-[13px] text-text truncate">{r.counterparty}</div>
                  <div className="text-[11px] text-text-3">
                    {r.rhythm} · nächste {fmtDate(r.next_date)}
                    {r.category ? ` · ${r.category}` : ''}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-[13px] font-semibold tabular-nums text-text">{formatEUR(r.amount)}</div>
                  {r.price_change && r.price_change.to > r.price_change.from && (
                    <div className="text-[11px] text-exp-red tabular-nums">vorher {formatEUR(r.price_change.from)}</div>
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
          <div className="mt-3 text-[12px] text-text-3">Aufs Jahr gerechnet: <span className="text-text font-semibold">{eur0((data?.monthly_total ?? 0) * 12)}</span></div>
        </>
      )}
    </Card>
  );
}

// ── Vermögensverlauf ────────────────────────────────────────────────

export function BalanceCard({ account }: { account?: string }) {
  const { data } = useBalanceHistory(account);
  const navigate = useNavigate();
  const series = data?.series ?? [];
  if (series.length < 2) return null;
  const last = series[series.length - 1];
  const prev = series[Math.max(0, series.length - 13)];
  const diff = last.total - prev.total;

  return (
    <Card title="Kontostand" right={<span>{formatEUR(last.total, { decimals: 0 })} <span className={diff >= 0 ? 'text-accent' : 'text-exp-red'}>({formatEUR(diff, { sign: true, decimals: 0 })} seit {monthLabel(prev.month)})</span></span>}>
      <ChartBox className="h-[220px]">
        <Line
          data={{
            labels: series.map(s => monthLabel(s.month).replace(/(\w{3})\w* (\d{2})(\d{2})/, '$1 $3')),
            datasets: [{
              label: 'Summe der Konten',
              data: series.map(s => s.total),
              borderColor: '#4A7AE5',
              backgroundColor: 'rgba(74,122,229,0.08)',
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
              if (s) navigate({ to: '/transactions', search: txSearch({ year: s.month.slice(0, 4), month: String(parseInt(s.month.slice(5))) }, account) as any });
            },
            plugins: {
              legend: { display: false },
              tooltip: {
                callbacks: {
                  label: (ctx) => {
                    const s = series[ctx.dataIndex];
                    return [`Summe: ${formatEUR(s.total)}`, ...Object.entries(s.accounts).map(([n, v]) => `${n}: ${formatEUR(v)}`)];
                  },
                },
              },
            },
            scales: {
              x: { grid: { display: false }, ticks: { color: '#A8A29E', font: { size: 11 }, maxTicksLimit: 8 } },
              y: { grid: { color: 'rgba(0,0,0,0.04)' }, ticks: { color: '#A8A29E', font: { size: 11 }, callback: (v) => formatEUR(Number(v), { decimals: 0 }) } },
            },
          }}
        />
      </ChartBox>
    </Card>
  );
}
