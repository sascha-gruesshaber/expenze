import { useState, type ReactNode } from 'react';
import { Check, PiggyBank, Tags, Wand2, X } from 'lucide-react';
import {
  useApplyRules, useBulkUpdateTransactions, useCreateCategoryRule, useSetBudget,
  type Proposal, type ProposalSample, type ProposalState,
} from '../../api/hooks';
import { fmtDate, formatEUR } from '../../lib/format';
import { MATCH_FIELD_LABELS, MATCH_TYPE_LABELS } from '../../lib/labels';
import { Button } from '../ui/Button';

const plural = (n: number) => `${n} ${n === 1 ? 'Buchung' : 'Buchungen'}`;

export function ProposalCard({ data, state, onDone }: { data: Proposal; state?: ProposalState; onDone: (s: ProposalState) => void }) {
  const bulk = useBulkUpdateTransactions();
  const createRule = useCreateCategoryRule();
  const applyRules = useApplyRules();
  const setBudget = useSetBudget();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [applyPreview, setApplyPreview] = useState<number | null>(null);

  const run = async (fn: () => Promise<string | void>) => {
    setBusy(true); setErr(null);
    try {
      const msg = await fn();
      if (msg) setResult(msg);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const done = state === 'applied';
  const dismissed = state === 'dismissed';

  let icon: ReactNode;
  let title: ReactNode;
  let body: ReactNode;
  let action: { label: string; fn: () => Promise<string | void>; disabled?: boolean };

  if (data.proposal === 'category_change') {
    icon = <Tags size={14} />;
    title = <>{plural(data.count)} → <b>{data.new_category}</b></>;
    body = (
      <>
        {!data.category_exists && <div className="text-[12px] text-text-3">Die Kategorie wird neu angelegt.</div>}
        {data.locked > 0 && <div className="text-[12px] text-exp-amber">{data.locked} davon {data.locked === 1 ? 'ist' : 'sind'} festgeschrieben und {data.locked === 1 ? 'wird' : 'werden'} trotzdem geändert.</div>}
        <SampleList samples={data.samples} more={data.count - data.samples.length} />
      </>
    );
    action = {
      label: 'Übernehmen',
      disabled: data.count === 0,
      fn: async () => {
        await bulk.mutateAsync({ ids: data.ids, category: data.new_category });
        onDone('applied');
      },
    };
  } else if (data.proposal === 'rule') {
    const r = data.rule;
    const field = MATCH_FIELD_LABELS[r.match_field] ?? r.match_field;
    const verb = MATCH_TYPE_LABELS[r.match_type]?.verb ?? r.match_type;
    icon = <Wand2 size={14} />;
    const only = r.direction === 'debit' ? ', nur Ausgaben' : r.direction === 'credit' ? ', nur Einnahmen' : '';
    title = <>Regel: {field} {verb} „{r.pattern}“{only} → <b>{r.category}</b></>;
    body = (
      <>
        <div className="text-[12px] text-text-3">
          Trifft {plural(data.matches)}{data.differing ? `, davon ${data.differing} mit anderer Kategorie` : ''}{data.locked ? ` (${data.locked} festgeschriebene bleiben)` : ''}. Gilt für alle künftigen Importe.
          {!data.category_exists && ` Die Kategorie „${r.category}“ wird neu angelegt.`}
        </div>
        {data.already_exists && <div className="text-[12px] text-exp-amber">Diese Regel gibt es schon.</div>}
        <SampleList samples={data.samples} more={data.matches - data.samples.length} />
        {done && applyPreview !== null && applyPreview > 0 && !result && (
          <Button size="sm" variant="secondary" className="self-start" busy={busy} onClick={() => run(async () => {
            const res = await applyRules.mutateAsync(false);
            return `${plural(res.changed)} neu zugeordnet.`;
          })}>
            Regeln jetzt auf {applyPreview} offene {applyPreview === 1 ? 'Buchung' : 'Buchungen'} anwenden
          </Button>
        )}
      </>
    );
    action = {
      label: 'Regel anlegen',
      disabled: data.already_exists,
      fn: async () => {
        await createRule.mutateAsync({ ...r, priority: 50 });
        const dry = await applyRules.mutateAsync(true);
        setApplyPreview(dry.changed);
        onDone('applied');
      },
    };
  } else {
    icon = <PiggyBank size={14} />;
    title = <>Budget für <b>{data.category}</b>: {formatEUR(data.amount, { decimals: Number.isInteger(data.amount) ? 0 : 2 })} im Monat</>;
    body = (
      <div className="text-[12px] text-text-3">
        Schnitt der letzten 6 Monate: {formatEUR(data.avg, { decimals: 0 })}
        {data.current_budget ? ` · bisher ${formatEUR(data.current_budget, { decimals: 0 })}` : ''}
      </div>
    );
    action = {
      label: data.current_budget ? 'Budget ändern' : 'Budget setzen',
      fn: async () => {
        await setBudget.mutateAsync({ category: data.category, amount: data.amount });
        onDone('applied');
      },
    };
  }

  return (
    <div className={`rounded-xl border px-4 py-3 flex flex-col gap-2 ${done ? 'border-good/30 bg-good/8' : 'border-border bg-surface'} ${dismissed ? 'opacity-60' : ''}`}>
      <div className="flex items-start gap-2 text-[13px] text-text">
        <span className="mt-0.5 text-accent">{icon}</span>
        <div className="flex-1">{title}</div>
      </div>
      {data.reason && <div className="text-[12px] text-text-2 italic">{data.reason}</div>}
      {body}
      {err && <div className="text-[12px] text-exp-red">{err}</div>}
      {result && <div className="text-[12px] text-good">{result}</div>}
      {!done && !dismissed && (
        <div className="flex gap-2 pt-1">
          <Button size="sm" busy={busy} disabled={action.disabled} icon={<Check size={12} />} onClick={() => run(action.fn)}>{action.label}</Button>
          <Button size="sm" variant="secondary" disabled={busy} icon={<X size={12} />} onClick={() => onDone('dismissed')}>Verwerfen</Button>
        </div>
      )}
      {done && <div className="text-[12px] text-good flex items-center gap-1"><Check size={12} /> Übernommen</div>}
      {dismissed && <div className="text-[12px] text-text-3">Verworfen</div>}
    </div>
  );
}

function SampleList({ samples, more }: { samples: ProposalSample[] | undefined; more: number }) {
  if (!samples?.length) return null;
  return (
    <div className="rounded-lg border border-border/60 divide-y divide-border/60 text-[12px]">
      {samples.map((s) => (
        <div key={s.id} className="flex flex-wrap sm:flex-nowrap items-center gap-x-2 px-2.5 py-1.5">
          {/* Schmal: Empfänger in eigener Zeile, darunter Datum und Betrag */}
          <span className="order-first sm:order-none basis-full sm:basis-auto sm:flex-1 min-w-0 break-words sm:truncate text-text-2">{s.counterparty || '–'}</span>
          <span className="order-first text-text-3 flex-1 sm:flex-none sm:w-[72px] shrink-0">{fmtDate(s.bu_date)}</span>
          {s.category && <span className="hidden sm:inline text-text-3 truncate max-w-[110px]">{s.category}</span>}
          <span className={` shrink-0 ${s.direction === 'credit' ? 'text-good' : 'text-text'}`}>
            {formatEUR(s.direction === 'credit' ? Math.abs(s.amount ?? 0) : -Math.abs(s.amount ?? 0), { sign: true })}
          </span>
        </div>
      ))}
      {more > 0 && <div className="px-2.5 py-1.5 text-text-3">… und {more} weitere</div>}
    </div>
  );
}
