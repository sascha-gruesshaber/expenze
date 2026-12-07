import { createFileRoute, Link } from '@tanstack/react-router';
import { useMemo } from 'react';
import { ResponsiveSankey } from '@nivo/sankey';
import { Bar } from 'react-chartjs-2';
import { Chart as ChartJS, BarElement, CategoryScale, LinearScale, Tooltip, Legend, LineElement, PointElement, LineController, BarController, type ChartDataset } from 'chart.js';
import { ArrowDownLeft, ArrowUpRight, PiggyBank, Percent, Home } from 'lucide-react';
import { useFlowSummary, useAccountCandidates, type FlowSummary } from '../api/hooks';
import { useFilters } from '../lib/filterContext';
import { keepGlobalSearch } from '../lib/urlState';
import { formatEUR, fmtDate, eur0, monthShort, formatPct } from '../lib/format';
import { nivoTheme, C, alpha, accountShades, tooltip } from '../lib/colors';
import { useChartTheme } from '../lib/theme';
import { TYPE_LABELS, zoneColor, ZONE_LABELS } from '../lib/zones';
import { Card, SectionLabel } from '../components/ui/Card';
import { Kpi } from '../components/ui/Kpi';
import { EmptyState, Loading } from '../components/ui/States';
import { ChartBox } from '../components/ChartBox';

ChartJS.register(BarElement, CategoryScale, LinearScale, Tooltip, Legend, LineElement, PointElement, LineController, BarController);

export const Route = createFileRoute('/flows')({
  component: FlowsPage,
});

/** Feste Farbe je Konto, in allen Diagrammen dieselbe; Mietkonten in der Farbe der Vermietung. */
function accountColors(d: FlowSummary): Record<number, string> {
  const out: Record<number, string> = {};
  let i = 0;
  for (const a of d.accounts) out[a.id] = a.zone === 'rental' ? zoneColor('rental') : accountShades()[i++ % accountShades().length];
  return out;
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

  topN(d.income_categories, 5, 'Sonstige Einnahmen').forEach((c, i) => add('in', `inc_${i}`, c.category, c.total, C.good));
  topN(d.expense_categories, 8, 'Sonstige Ausgaben').forEach((c, i) => add('out', `exp_${i}`, c.category, c.total, C.red));

  // Konten außerhalb des Alltags: netto hinein = rechts, netto heraus = links
  const colors = accountColors(d);
  const account = (a: FlowSummary['accounts'][number]) => {
    if (a.net > 0) add('out', `acc_${a.id}`, a.name, a.net, colors[a.id]);
    else add('in', `acc_${a.id}`, `Aus ${a.name}`, -a.net, colors[a.id]);
  };
  d.accounts.filter(a => a.zone !== 'rental').forEach(account);
  if (d.saved.rest > 0) add('out', 'rest', 'Bleibt auf dem Girokonto', d.saved.rest, alpha(C.good, 0.55));
  else add('in', 'rest', 'Vom Girokonto', -d.saved.rest, C.grey);
  d.accounts.filter(a => a.zone === 'rental').forEach(account);

  if (!links.length) return null;
  nodes.push({ id: HUB, label: 'Alltag', color: C.text2 });
  return { nodes, links };
}

function FlowSankey({ data }: { data: FlowSummary }) {
  const theme = useChartTheme();
  // Die Knotenfarben hängen am Theme
  const sankey = useMemo(() => buildSankey(data), [data, theme]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!sankey) return <EmptyState title="Keine Buchungen im Zeitraum" className="h-[200px]" />;
  const colors = Object.fromEntries(sankey.nodes.map(n => [n.id, n.color]));
  const labels = Object.fromEntries(sankey.nodes.map(n => [n.id, n.label]));
  const height = Math.max(360, Math.max(sankey.links.filter(l => l.target === 'hub').length, sankey.links.filter(l => l.source === 'hub').length) * 34);
  return (
    <div className="overflow-x-auto -mx-4 md:mx-0 px-4 md:px-0">
      <div className="min-w-[640px]" style={{ height }}>
        <ResponsiveSankey
          data={sankey}
          theme={nivoTheme()}
          margin={{ top: 12, right: 200, bottom: 12, left: 180 }}
          align="justify"
          sort="input"
          label={(node) => { const l = labels[node.id] || node.id; return l.length > 28 ? l.slice(0, 28) + '…' : l; }}
          colors={(node) => colors[node.id] || C.grey}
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
          labelTextColor={C.text}
          nodeTooltip={({ node }) => (
            <div className="bg-surface border border-border rounded-xl px-3 py-2 shadow-lg text-[12px]">
              <strong>{node.label}</strong>
              <div className="text-text-2">{eur0(node.value)}</div>
            </div>
          )}
          linkTooltip={({ link }) => (
            <div className="bg-surface border border-border rounded-xl px-3 py-2 shadow-lg text-[12px]">
              <span>{link.source.label}</span><span className="text-text-3 mx-1">→</span><span>{link.target.label}</span>
              <div className="text-text-2 font-medium">{eur0(link.value)}</div>
            </div>
          )}
        />
      </div>
    </div>
  );
}

/** Je Monat: wohin das Übriggebliebene ging (je Sparkonto, Girokonto), dazu die Sparquote. */
function SavingsByMonth({ data }: { data: FlowSummary }) {
  useChartTheme();
  const months = data.months;
  const saving = data.accounts.filter(a => a.zone !== 'rental' && months.some(m => m.by_account[a.id]));
  const hasRental = months.some(m => m.rental);
  if (!months.length) return <EmptyState title="Keine Buchungen im Zeitraum" />;
  const colors = accountColors(data);

  // Gemeinsame Nulllinie für Euro- und Prozentachse: beide bekommen dasselbe Verhältnis unter zu über null
  const stack = (m: FlowSummary['months'][number]) => [...saving.map(a => m.by_account[a.id] || 0), m.rest];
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
            labels: months.map(m => monthShort(m.month)),
            datasets: [
              ...saving.map(a => ({
                type: 'bar' as const, label: a.name, stack: 'saved', borderRadius: 3,
                data: months.map(m => m.by_account[a.id] || 0),
                backgroundColor: colors[a.id],
              })),
              { type: 'bar' as const, label: 'Girokonto', stack: 'saved', borderRadius: 3, data: months.map(m => m.rest), backgroundColor: alpha(C.good, 0.35) },
              ...(hasRental ? [{ type: 'bar' as const, label: 'Zuschuss Vermietung', stack: 'rental', borderRadius: 3, data: months.map(m => m.rental), backgroundColor: zoneColor('rental') }] : []),
              { type: 'line' as const, label: 'Sparquote', data: months.map(m => m.savings_rate), borderColor: C.good, backgroundColor: C.good, yAxisID: 'rate', tension: 0.3, pointRadius: 2 } as unknown as ChartDataset<'bar'>,
            ],
          }}
          options={{
            maintainAspectRatio: false,
            interaction: { mode: 'index', intersect: false },
            plugins: {
              legend: { labels: { boxWidth: 10, font: { size: 11 }, color: C.text2 } },
              tooltip: {
                ...tooltip(),
                callbacks: {
                  label: (ctx) => ctx.dataset.yAxisID === 'rate' ? ` Sparquote: ${ctx.parsed.y == null ? '–' : formatPct(ctx.parsed.y)}` : ` ${ctx.dataset.label}: ${formatEUR(ctx.parsed.y, { sign: true })}`,
                  afterBody: (items) => { const m = months[items[0].dataIndex]; return [`Gespart gesamt: ${formatEUR(m.saved, { sign: true })}`, `Einnahmen: ${formatEUR(m.income)}`, `Ausgaben: ${formatEUR(m.expenses)}`]; },
                },
              },
            },
            scales: {
              x: { stacked: true, grid: { display: false }, ticks: { font: { size: 11 }, color: C.text3 } },
              y: { stacked: true, min: -ratio * yMax, max: yMax, grid: { color: (c) => c.tick.value === 0 ? C.zero : C.grid }, ticks: { includeBounds: false, font: { size: 11 }, color: C.text3, callback: (v) => eur0(Number(v)) } },
              rate: { position: 'right', min: -ratio * rMax, max: rMax, grid: { display: false }, ticks: { includeBounds: false, font: { size: 11 }, color: C.good, callback: (v) => formatPct(Number(v)) } },
            },
          }}
        />
      </ChartBox>
      <div className="mt-2 text-[12px] text-text-3">
        Über null: Geld ging dorthin. Unter null: Geld kam zurück. „Girokonto“ ist, was im Alltag übrig blieb oder fehlte.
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
          <tr className="text-[11px] text-text-3 text-right">
            <th className="text-left font-semibold pb-2">Konto</th>
            <th className="font-semibold pb-2">Eingezahlt</th>
            <th className="font-semibold pb-2">Entnommen</th>
            <th className="font-semibold pb-2">Netto</th>
            <th className="font-semibold pb-2">Stand</th>
          </tr>
        </thead>
        <tbody className="">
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
              <td className={`py-2.5 font-semibold ${a.net >= 0 ? 'text-good' : 'text-exp-red'}`}>{formatEUR(a.net, { sign: true, decimals: 0 })}</td>
              <td className="py-2.5">
                {a.balance != null ? (
                  <>
                    <div className="font-semibold text-text">{eur0(a.balance)}</div>
                    {a.balance_date && <div className="text-[11px] text-text-3">{fmtDate(a.balance_date)}</div>}
                  </>
                ) : (
                  <Link to="/accounts" search={keepGlobalSearch} className="text-accent hover:underline text-[12px]">Stand eintragen</Link>
                )}
              </td>
            </tr>
          ))}
        </tbody>
        {rows.length > 1 && (
          <tfoot className="">
            <tr className="border-t-2 border-border text-right font-semibold text-text">
              <td className="py-2.5 text-left">Summe</td>
              <td className="py-2.5">{eur0(total.in)}</td>
              <td className="py-2.5">{total.out ? eur0(total.out) : '–'}</td>
              <td className={`py-2.5 ${total.net >= 0 ? 'text-good' : 'text-exp-red'}`}>{formatEUR(total.net, { sign: true, decimals: 0 })}</td>
              <td className="py-2.5">{rows.every(a => a.balance != null) ? eur0(total.balance) : '–'}</td>
            </tr>
          </tfoot>
        )}
      </table>
      {rows.some(a => a.zone === 'investment' && a.is_virtual) && (
        <div className="mt-2 text-[12px] text-text-3">Depots ohne Auszüge zeigen Einzahlungen, keine Kursänderungen: Trag ab und zu den Depotwert ein.</div>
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
    <div className="flex justify-between py-1.5 text-[13px]"><span className="text-text-2">{label}</span><span className={`font-semibold ${cls}`}>{value}</span></div>
  );
  return (
    <Card title="Vermietung" right={accounts.map(a => a.name).join(', ')}>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-x-10 gap-y-4">
        <div>
          {line('Zuschuss aus dem Alltag (netto)', formatEUR(r.net, { sign: true, decimals: 0 }), r.net > 0 ? 'text-exp-amber' : 'text-good')}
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
              <SectionLabel className="mb-1">Ausgaben der Mietkonten</SectionLabel>
              {r.categories.slice(0, 6).map(c => (
                <div key={c.category} className="flex justify-between py-1 text-[13px]"><span className="text-text-2">{c.category}</span><span className=" text-text">{eur0(c.total)}</span></div>
              ))}
            </>
          ) : (
            <div className="text-[12px] text-text-3 leading-snug">
              Ohne Auszüge der Mietkonten siehst du nur deinen Zuschuss.
            </div>
          )}
        </div>
      </div>
      <div className="mt-3 text-[12px] text-text-3">
        Der Zuschuss zählt weder als Ausgabe noch als Sparen. Darlehensraten sind noch nicht in Zins (Kosten) und Tilgung (Vermögensaufbau) geteilt.
      </div>
    </Card>
  );
}

function FlowsPage() {
  const { filters } = useFilters();
  const { data, isLoading } = useFlowSummary(filters);
  const { data: candidates } = useAccountCandidates();

  if (isLoading || !data) return <Loading className="h-[320px]" />;

  const hasTargets = data.accounts.length > 0;
  const openCandidates = candidates?.items.length ?? 0;
  const s = data.saved;
  const parts = [
    s.accounts ? `${formatEUR(s.accounts, { sign: true, decimals: 0 })} Spar- und Anlagekonten` : '',
    `${formatEUR(s.rest, { sign: true, decimals: 0 })} Girokonto`,
  ].filter(Boolean).join(' · ');

  return (
    <div className="space-y-5">
      {(!hasTargets || openCandidates > 0) && (
        <div className="bg-surface rounded-2xl shadow-card border border-border p-4 md:p-5 flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1 text-[13px] text-text-2">
            {!hasTargets
              ? 'Noch kein Spar-, Anlage- oder Mietkonto. Leg eins unter „Konten“ an, auch ohne Auszüge.'
              : `${openCandidates} ${openCandidates === 1 ? 'Empfänger von Umbuchungen ist' : 'Empfänger von Umbuchungen sind'} noch keinem Konto zugeordnet. Bis dahin zählen diese Buchungen nirgends mit.`}
          </div>
          <Link to="/accounts" search={keepGlobalSearch} className="shrink-0 px-3.5 py-2 rounded-lg text-[13px] font-medium bg-accent text-on-accent hover:bg-accent-2 transition-colors">
            Zu den Konten
          </Link>
        </div>
      )}

      <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
        <Kpi label="Einnahmen" value={eur0(data.income)} icon={<ArrowDownLeft size={14} />} tone="green" />
        <Kpi label="Ausgaben" value={eur0(data.expenses)} icon={<ArrowUpRight size={14} />} />
        <Kpi label="Gespart" value={formatEUR(s.total, { sign: true, decimals: 0 })} sub={parts} icon={<PiggyBank size={14} />} tone={s.total >= 0 ? 'blue' : 'red'} />
        <Kpi
          label="Sparquote"
          value={data.savings_rate === null ? '–' : formatPct(data.savings_rate)}
          sub={data.rental.net !== 0 ? `Gespart ÷ Einnahmen, nach ${eur0(data.rental.net)} Zuschuss zur Vermietung` : 'Gespart ÷ Einnahmen'}
          icon={data.rental.net !== 0 ? <Home size={14} /> : <Percent size={14} />}
        />
      </div>

      <Card title="Woher und wohin" right="Einnahmen und Entnahmen → Ausgaben, Sparen, Rest">
        <FlowSankey data={data} />
        <div className="mt-2 text-[12px] text-text-3">
          Gespart = Einnahmen − Ausgaben{data.rental.net !== 0 ? ' − Zuschuss zur Vermietung' : ''}. Geld vom Sparkonto steht links als Quelle: Wird es ausgegeben, sinkt das Gesparte.
        </div>
      </Card>

      <Card title="Gespart je Monat" right="Wohin das Übriggebliebene floss">
        <SavingsByMonth data={data} />
      </Card>

      {data.accounts.some(a => a.zone !== 'rental') && (
        <Card title="Spar- und Anlagekonten" right="Flüsse im Zeitraum und Stand">
          <AccountsTable data={data} />
        </Card>
      )}

      <RentalCard data={data} />
    </div>
  );
}
