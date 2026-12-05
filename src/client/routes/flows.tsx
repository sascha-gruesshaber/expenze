import { createFileRoute, Link } from '@tanstack/react-router';
import { useMemo } from 'react';
import { ResponsiveSankey } from '@nivo/sankey';
import { Bar } from 'react-chartjs-2';
import { Chart as ChartJS, BarElement, CategoryScale, LinearScale, Tooltip, Legend, LineElement, PointElement, LineController, BarController } from 'chart.js';
import { ArrowDownLeft, ArrowUpRight, PiggyBank, Percent, Home } from 'lucide-react';
import { useFlowSummary, useAccountCandidates, type FlowSummary } from '../api/hooks';
import { useFilters } from '../lib/filterContext';
import { keepGlobalSearch } from '../lib/urlState';
import { formatEUR, fmtDate } from '../lib/format';
import { nivoTheme, fmtEuro } from '../lib/nivoTheme';
import { TYPE_LABELS, ZONE_COLORS, ZONE_LABELS } from '../lib/zones';
import { ChartCard } from '../components/analytics/ChartCard';
import { ChartBox } from '../components/ChartBox';

ChartJS.register(BarElement, CategoryScale, LinearScale, Tooltip, Legend, LineElement, PointElement, LineController, BarController);

export const Route = createFileRoute('/flows')({
  component: FlowsPage,
});

const SHORT = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
const monthLabel = (m: string) => `${SHORT[parseInt(m.slice(5)) - 1]} ${m.slice(2, 4)}`;
const eur0 = (n: number) => formatEUR(n, { decimals: 0 });
const GREEN = '#0D9373', RED = '#DC5944', GREY = '#A8A29E';
// Farben je Sparkonto: Blau- und Violetttöne, damit sie sich von Einnahmen (grün) und Ausgaben (rot) abheben
const ACCOUNT_SHADES = ['#4A7AE5', '#7C5CDB', '#3BA0A8', '#A85C9E', '#6B8FE8', '#9C86E3'];

/** Feste Farbe je Konto, in allen Diagrammen dieselbe; Mietkonten in der Farbe der Vermietung. */
function accountColors(d: FlowSummary): Record<number, string> {
  const out: Record<number, string> = {};
  let i = 0;
  for (const a of d.accounts) out[a.id] = a.zone === 'rental' ? ZONE_COLORS.rental : ACCOUNT_SHADES[i++ % ACCOUNT_SHADES.length];
  return out;
}

function Kpi({ label, value, sub, icon, tone }: { label: string; value: string; sub?: string; icon: React.ReactNode; tone: string }) {
  return (
    <div className="bg-surface rounded-2xl shadow-card p-4 md:p-5">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-semibold text-text-3 uppercase tracking-wider">{label}</span>
        <span className={tone}>{icon}</span>
      </div>
      <div className={`mt-2 text-[22px] font-heading font-bold tabular-nums ${tone}`}>{value}</div>
      {sub && <div className="text-[12px] text-text-3 mt-0.5">{sub}</div>}
    </div>
  );
}

/** Links, woher das Geld kam; rechts, wohin es ging. Beide Seiten sind gleich groß. */
function buildSankey(d: FlowSummary) {
  const nodes: { id: string; label: string; color: string }[] = [];
  const links: { source: string; target: string; value: number }[] = [];
  const HUB = 'hub';
  const add = (side: 'in' | 'out', id: string, label: string, value: number, color: string) => {
    if (value < 0.5) return;
    nodes.push({ id, label, color });
    links.push(side === 'in' ? { source: id, target: HUB, value } : { source: HUB, target: id, value });
  };
  const topN = (rows: { category: string; total: number }[], n: number, rest: string) => {
    const top = rows.slice(0, n);
    const other = rows.slice(n).reduce((s, r) => s + r.total, 0);
    return other > 0 ? [...top, { category: rest, total: other }] : top;
  };

  topN(d.income_categories, 5, 'Sonstige Einnahmen').forEach((c, i) => add('in', `inc_${i}`, c.category, c.total, GREEN));
  topN(d.expense_categories, 8, 'Sonstige Ausgaben').forEach((c, i) => add('out', `exp_${i}`, c.category, c.total, RED));

  // Konten außerhalb des Alltags: netto hinein = rechts, netto heraus = links
  const colors = accountColors(d);
  const account = (a: FlowSummary['accounts'][number]) => {
    if (a.net > 0) add('out', `acc_${a.id}`, a.name, a.net, colors[a.id]);
    else add('in', `acc_${a.id}`, `Aus ${a.name}`, -a.net, colors[a.id]);
  };
  d.accounts.filter(a => a.zone !== 'rental').forEach(account);
  if (d.saved.category > 0) add('out', 'cat', 'Sparkategorien (ohne Konto)', d.saved.category, ZONE_COLORS.savings);
  else add('in', 'cat', 'Aus Sparkategorien', -d.saved.category, ZONE_COLORS.savings);
  if (d.saved.rest > 0) add('out', 'rest', 'Bleibt auf dem Girokonto', d.saved.rest, '#6FCFB5');
  else add('in', 'rest', 'Vom Girokonto', -d.saved.rest, GREY);
  d.accounts.filter(a => a.zone === 'rental').forEach(account);

  if (!links.length) return null;
  nodes.push({ id: HUB, label: 'Alltag', color: '#57534E' });
  return { nodes, links };
}

function FlowSankey({ data }: { data: FlowSummary }) {
  const sankey = useMemo(() => buildSankey(data), [data]);
  if (!sankey) return <div className="h-[200px] flex items-center justify-center text-text-3 text-sm">Keine Daten im Zeitraum</div>;
  const colors = Object.fromEntries(sankey.nodes.map(n => [n.id, n.color]));
  const height = Math.max(360, Math.max(sankey.links.filter(l => l.target === 'hub').length, sankey.links.filter(l => l.source === 'hub').length) * 34);
  return (
    <div className="overflow-x-auto -mx-4 md:mx-0 px-4 md:px-0">
      <div className="min-w-[640px]" style={{ height }}>
        <ResponsiveSankey
          data={sankey}
          theme={nivoTheme}
          margin={{ top: 12, right: 200, bottom: 12, left: 180 }}
          align="justify"
          sort="input"
          label={(node: any) => { const l = node.label || node.id; return l.length > 28 ? l.slice(0, 28) + '…' : l; }}
          colors={(node: any) => colors[node.id] || GREY}
          nodeOpacity={1}
          nodeHoverOthersOpacity={0.35}
          nodeThickness={16}
          nodeSpacing={12}
          nodeBorderWidth={0}
          nodeBorderRadius={3}
          linkOpacity={0.28}
          linkHoverOthersOpacity={0.1}
          linkContract={1}
          linkBlendMode="normal"
          enableLinkGradient
          labelPosition="outside"
          labelOrientation="horizontal"
          labelPadding={10}
          labelTextColor={{ from: 'color', modifiers: [['darker', 1.2]] }}
          nodeTooltip={({ node }: any) => (
            <div className="bg-white border border-border rounded-xl px-3 py-2 shadow-lg text-[12px]">
              <strong>{node.label}</strong>
              <div className="text-text-2">{fmtEuro(node.value)}</div>
            </div>
          )}
          linkTooltip={({ link }: any) => (
            <div className="bg-white border border-border rounded-xl px-3 py-2 shadow-lg text-[12px]">
              <span>{link.source.label}</span><span className="text-text-3 mx-1">&rarr;</span><span>{link.target.label}</span>
              <div className="text-text-2 font-medium">{fmtEuro(link.value)}</div>
            </div>
          )}
        />
      </div>
    </div>
  );
}

/** Je Monat: wohin das Übriggebliebene ging (je Sparkonto, Sparkategorien, Girokonto), dazu die Sparquote. */
function SavingsByMonth({ data }: { data: FlowSummary }) {
  const months = data.months;
  const saving = data.accounts.filter(a => a.zone !== 'rental' && months.some(m => m.by_account[a.id]));
  const hasCategory = months.some(m => m.saved_category);
  const hasRental = months.some(m => m.rental);
  if (!months.length) return <div className="text-text-3 text-sm text-center py-10">Keine Daten im Zeitraum</div>;
  const colors = accountColors(data);

  // Gemeinsame Nulllinie für Euro- und Prozentachse: beide bekommen dasselbe Verhältnis unter zu über null
  const stack = (m: FlowSummary['months'][number]) => [...saving.map(a => m.by_account[a.id] || 0), m.saved_category, m.rest];
  const above = (xs: number[]) => xs.reduce((sum, v) => sum + Math.max(0, v), 0);
  const below = (xs: number[]) => xs.reduce((sum, v) => sum + Math.min(0, v), 0);
  const yMax = Math.max(1, ...months.map(m => Math.max(above(stack(m)), m.rental))) * 1.08;
  const yMin = Math.min(0, ...months.map(m => Math.min(below(stack(m)), m.rental))) * 1.08;
  const rates = months.map(m => m.savings_rate ?? 0);
  const rMax = Math.max(100, ...rates);
  const ratio = Math.max(-yMin / yMax, -Math.min(0, ...rates) * 1.08 / rMax);

  return (
    <div>
      <ChartBox className="h-[300px]">
        <Bar
          data={{
            labels: months.map(m => monthLabel(m.month)),
            datasets: [
              ...saving.map(a => ({
                type: 'bar' as const, label: a.name, stack: 'saved', borderRadius: 3,
                data: months.map(m => m.by_account[a.id] || 0),
                backgroundColor: colors[a.id],
              })),
              ...(hasCategory ? [{ type: 'bar' as const, label: 'Sparkategorien (ohne Konto)', stack: 'saved', borderRadius: 3, data: months.map(m => m.saved_category), backgroundColor: 'rgba(74,122,229,0.4)' }] : []),
              { type: 'bar' as const, label: 'Girokonto', stack: 'saved', borderRadius: 3, data: months.map(m => m.rest), backgroundColor: 'rgba(13,147,115,0.35)' },
              ...(hasRental ? [{ type: 'bar' as const, label: 'Zuschuss Vermietung', stack: 'rental', borderRadius: 3, data: months.map(m => m.rental), backgroundColor: ZONE_COLORS.rental }] : []),
              { type: 'line' as const, label: 'Sparquote', data: months.map(m => m.savings_rate), borderColor: GREEN, backgroundColor: GREEN, yAxisID: 'rate', tension: 0.3, pointRadius: 2 } as any,
            ],
          }}
          options={{
            maintainAspectRatio: false,
            interaction: { mode: 'index', intersect: false },
            plugins: {
              legend: { labels: { boxWidth: 10, font: { size: 11 } } },
              tooltip: {
                callbacks: {
                  label: (ctx) => ctx.dataset.yAxisID === 'rate' ? ` Sparquote: ${ctx.parsed.y ?? '–'} %` : ` ${ctx.dataset.label}: ${formatEUR(ctx.parsed.y, { sign: true })}`,
                  afterBody: (items) => { const m = months[items[0].dataIndex]; return [`Gespart gesamt: ${formatEUR(m.saved, { sign: true })}`, `Einnahmen: ${formatEUR(m.income)}`, `Ausgaben: ${formatEUR(m.expenses)}`]; },
                },
              },
            },
            scales: {
              x: { stacked: true, grid: { display: false }, ticks: { font: { size: 11 }, color: GREY } },
              y: { stacked: true, min: -ratio * yMax, max: yMax, grid: { color: (c) => c.tick.value === 0 ? 'rgba(0,0,0,0.25)' : 'rgba(0,0,0,0.04)' }, ticks: { includeBounds: false, font: { size: 11 }, color: GREY, callback: (v) => eur0(Number(v)) } },
              rate: { position: 'right', min: -ratio * rMax, max: rMax, grid: { display: false }, ticks: { includeBounds: false, font: { size: 11 }, color: GREEN, callback: (v) => `${Math.round(Number(v))} %` } },
            },
          }}
        />
      </ChartBox>
      <div className="mt-2 text-[12px] text-text-3">
        Balken über null: dorthin ist Geld geflossen. Unter null: von dort wurde Geld geholt. „Girokonto“ ist, was rechnerisch auf den Alltagskonten geblieben ist oder gefehlt hat.
      </div>
    </div>
  );
}

function AccountsTable({ data }: { data: FlowSummary }) {
  const rows = data.accounts.filter(a => a.zone !== 'rental');
  if (!rows.length) return null;
  const total = rows.reduce((s, a) => ({ in: s.in + a.in, out: s.out + a.out, net: s.net + a.net, balance: s.balance + (a.balance ?? 0) }), { in: 0, out: 0, net: 0, balance: 0 });
  return (
    <div className="overflow-x-auto -mx-4 md:mx-0 px-4 md:px-0">
      <table className="w-full text-[13px] min-w-[560px]">
        <thead>
          <tr className="text-[11px] uppercase tracking-wider text-text-3 text-right">
            <th className="text-left font-semibold pb-2">Konto</th>
            <th className="font-semibold pb-2">Eingezahlt</th>
            <th className="font-semibold pb-2">Entnommen</th>
            <th className="font-semibold pb-2">Netto</th>
            <th className="font-semibold pb-2">Stand</th>
          </tr>
        </thead>
        <tbody className="tabular-nums">
          {rows.map(a => (
            <tr key={a.id} className="border-t border-border text-right">
              <td className="py-2.5 text-left">
                <div className="font-semibold text-text">{a.name}</div>
                <div className="text-[11px] text-text-3">
                  {TYPE_LABELS[a.zone]} · {ZONE_LABELS[a.zone]}{a.is_virtual && ' · ohne Auszüge'}
                  {a.ext_in > 0 && ` · ${eur0(a.ext_in)} Zinsen/Erträge`}
                </div>
              </td>
              <td className="py-2.5 text-text-2">{eur0(a.in)}</td>
              <td className="py-2.5 text-text-2">{a.out ? eur0(a.out) : '–'}</td>
              <td className={`py-2.5 font-semibold ${a.net >= 0 ? 'text-accent' : 'text-exp-red'}`}>{formatEUR(a.net, { sign: true, decimals: 0 })}</td>
              <td className="py-2.5">
                {a.balance != null ? (
                  <>
                    <div className="font-semibold text-text">{eur0(a.balance)}</div>
                    {a.balance_date && <div className="text-[11px] text-text-3">{fmtDate(a.balance_date)}</div>}
                  </>
                ) : (
                  <Link to="/accounts" search={keepGlobalSearch as any} className="text-accent hover:underline text-[12px]">Stand eintragen</Link>
                )}
              </td>
            </tr>
          ))}
        </tbody>
        {rows.length > 1 && (
          <tfoot className="tabular-nums">
            <tr className="border-t-2 border-border text-right font-semibold text-text">
              <td className="py-2.5 text-left">Summe</td>
              <td className="py-2.5">{eur0(total.in)}</td>
              <td className="py-2.5">{total.out ? eur0(total.out) : '–'}</td>
              <td className={`py-2.5 ${total.net >= 0 ? 'text-accent' : 'text-exp-red'}`}>{formatEUR(total.net, { sign: true, decimals: 0 })}</td>
              <td className="py-2.5">{rows.every(a => a.balance != null) ? eur0(total.balance) : '–'}</td>
            </tr>
          </tfoot>
        )}
      </table>
      {rows.some(a => a.zone === 'investment' && a.is_virtual) && (
        <div className="mt-2 text-[12px] text-text-3">Depots ohne Auszüge zeigen Einzahlungen, keine Kursänderungen: Der Stand ist der eingetragene Wert plus Einzahlungen seitdem.</div>
      )}
    </div>
  );
}

function RentalCard({ data }: { data: FlowSummary }) {
  const accounts = data.accounts.filter(a => a.zone === 'rental');
  if (!accounts.length) return null;
  const r = data.rental;
  const hasStatements = accounts.some(a => !a.is_virtual);
  const line = (label: string, value: string, cls = 'text-text') => (
    <div className="flex justify-between py-1.5 text-[13px]"><span className="text-text-2">{label}</span><span className={`font-semibold tabular-nums ${cls}`}>{value}</span></div>
  );
  return (
    <ChartCard title="Vermietung" subtitle={accounts.map(a => a.name).join(', ')}>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-x-10 gap-y-4">
        <div>
          {line('Zuschuss aus dem Alltag (netto)', formatEUR(r.net, { sign: true, decimals: 0 }), r.net > 0 ? 'text-exp-amber' : 'text-accent')}
          {hasStatements && (
            <>
              {line('Mieteinnahmen und andere Eingänge', eur0(r.income))}
              {line('Raten, Hausgeld und andere Ausgaben', eur0(r.expenses))}
              <div className="border-t border-border mt-1 pt-1">
                {line('Veränderung auf den Mietkonten', formatEUR(r.net + r.income - r.expenses, { sign: true, decimals: 0 }))}
              </div>
            </>
          )}
        </div>
        <div>
          {hasStatements && r.categories.length > 0 ? (
            <>
              <div className="text-[11px] font-semibold text-text-3 uppercase tracking-wider mb-1">Ausgaben der Mietkonten</div>
              {r.categories.slice(0, 6).map(c => (
                <div key={c.category} className="flex justify-between py-1 text-[13px]"><span className="text-text-2">{c.category}</span><span className="tabular-nums text-text">{eur0(c.total)}</span></div>
              ))}
            </>
          ) : (
            <div className="text-[12px] text-text-3 leading-snug">
              Ohne Auszüge der Mietkonten ist nur dein Zuschuss sichtbar. Mit importierten Auszügen erscheinen hier Mieteinnahmen, Darlehensraten und Kosten.
            </div>
          )}
        </div>
      </div>
      <div className="mt-3 text-[12px] text-text-3">
        Der Zuschuss zählt weder als Ausgabe noch als Sparen. Darlehensraten sind noch nicht in Zins (Kosten) und Tilgung (Vermögensaufbau) geteilt.
      </div>
    </ChartCard>
  );
}

function FlowsPage() {
  const { filters } = useFilters();
  const { data, isLoading } = useFlowSummary(filters);
  const { data: candidates } = useAccountCandidates();

  if (isLoading || !data) {
    return <div className="h-[320px] flex items-center justify-center"><span className="spinner" /></div>;
  }

  const hasTargets = data.accounts.length > 0;
  const openCandidates = candidates?.items.length ?? 0;
  const s = data.saved;
  const parts = [
    s.accounts ? `${formatEUR(s.accounts, { sign: true, decimals: 0 })} Spar- und Anlagekonten` : '',
    s.category ? `${formatEUR(s.category, { sign: true, decimals: 0 })} Sparkategorien` : '',
    `${formatEUR(s.rest, { sign: true, decimals: 0 })} Girokonto`,
  ].filter(Boolean).join(' · ');

  return (
    <div className="space-y-5">
      {(!hasTargets || openCandidates > 0) && (
        <div className="bg-surface rounded-2xl shadow-card border border-border p-4 md:p-5 flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1 text-[13px] text-text-2">
            {!hasTargets
              ? 'Noch kein Spar-, Anlage- oder Mietkonto angelegt. Leg sie unter „Konten“ an (auch ohne Auszüge), dann erscheinen hier die Flüsse dorthin und zurück.'
              : `${openCandidates} ${openCandidates === 1 ? 'Empfänger sieht' : 'Empfänger sehen'} nach eigenen Konten aus, ${openCandidates === 1 ? 'ist' : 'sind'} aber noch keinem Konto zugeordnet.`}
          </div>
          <Link to="/accounts" search={keepGlobalSearch as any} className="shrink-0 px-4 py-2 rounded-xl text-[13px] font-medium bg-accent text-white hover:bg-accent/90 transition-colors">
            Zu den Konten
          </Link>
        </div>
      )}

      <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
        <Kpi label="Einnahmen" value={eur0(data.income)} icon={<ArrowDownLeft size={16} />} tone="text-accent" />
        <Kpi label="Ausgaben" value={eur0(data.expenses)} icon={<ArrowUpRight size={16} />} tone="text-exp-red" />
        <Kpi label="Gespart" value={formatEUR(s.total, { sign: true, decimals: 0 })} sub={parts} icon={<PiggyBank size={16} />} tone={s.total >= 0 ? 'text-exp-blue' : 'text-exp-red'} />
        <Kpi
          label="Sparquote"
          value={data.savings_rate === null ? '–' : `${data.savings_rate} %`}
          sub={data.rental.net !== 0 ? `Gespart ÷ Einnahmen, nach ${eur0(data.rental.net)} Zuschuss zur Vermietung` : 'Gespart ÷ Einnahmen'}
          icon={data.rental.net !== 0 ? <Home size={16} /> : <Percent size={16} />}
          tone="text-text"
        />
      </div>

      <ChartCard title="Woher und wohin" subtitle="Einnahmen und Entnahmen → Ausgaben, Sparen, Rest">
        <FlowSankey data={data} />
        <div className="mt-2 text-[12px] text-text-3">
          Gespart = Einnahmen − Ausgaben{data.rental.net !== 0 ? ' − Zuschuss zur Vermietung' : ''}. Geld, das vom Sparkonto zurückkommt, steht links als Quelle: Wird es ausgegeben, sinkt das Gesparte; bleibt es auf dem Girokonto, ändert sich die Summe nicht.
        </div>
      </ChartCard>

      <ChartCard title="Gespart je Monat" subtitle="Wohin das Übriggebliebene floss">
        <SavingsByMonth data={data} />
      </ChartCard>

      {data.accounts.some(a => a.zone !== 'rental') && (
        <ChartCard title="Spar- und Anlagekonten" subtitle="Flüsse im Zeitraum und Stand">
          <AccountsTable data={data} />
        </ChartCard>
      )}

      <RentalCard data={data} />
    </div>
  );
}
