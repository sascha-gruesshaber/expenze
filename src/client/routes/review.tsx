import { createFileRoute, Link } from '@tanstack/react-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Sparkles, Loader2, Check, X, Bot, ChevronDown, ChevronRight, Repeat, CheckCheck, CircleSlash, AlertCircle, PartyPopper } from 'lucide-react';
import {
  useSuggestions, useRefreshSuggestions, useDecideSuggestion, useSuggestionTransactions, useCategoryList, useApiKey,
  type CategorySuggestion,
} from '../api/hooks';
import { fmtDate, formatEUR } from '../lib/format';
import { useToast } from '../components/layout/Toast';

export const Route = createFileRoute('/review')({
  component: ReviewPage,
});

const CONFIDENCE: Record<string, { label: string; cls: string }> = {
  high: { label: 'sicher', cls: 'bg-accent/10 text-accent' },
  medium: { label: 'wahrscheinlich', cls: 'bg-exp-amber/10 text-exp-amber' },
  low: { label: 'unsicher', cls: 'bg-exp-red/10 text-exp-red' },
};

interface RowState { category: string; createRule: boolean }

function ReviewPage() {
  const { data, isLoading } = useSuggestions();
  const refresh = useRefreshSuggestions();
  const decide = useDecideSuggestion();
  const { data: categories = [] } = useCategoryList();
  const { data: apiKey } = useApiKey();
  const noKey = !!apiKey && !apiKey.hasKey;
  const { toast } = useToast();
  const items = data?.items ?? [];
  const run = data?.run;

  // Eingaben je Vorschlag (Kategorie geändert, Regel an/aus)
  const [rows, setRows] = useState<Record<number, RowState>>({});
  const rowOf = (s: CategorySuggestion): RowState => rows[s.id] ?? {
    category: s.suggested_category === 'Sonstiges' ? '' : s.suggested_category,
    createRule: s.confidence !== 'low',
  };
  const setRow = (id: number, patch: Partial<RowState>, s: CategorySuggestion) =>
    setRows(r => ({ ...r, [id]: { ...rowOf(s), ...patch } }));

  const [active, setActive] = useState(0);
  useEffect(() => { if (active >= items.length) setActive(Math.max(0, items.length - 1)); }, [items.length, active]);

  const act = (s: CategorySuggestion, action: 'accept' | 'reject' | 'keep') => {
    const row = rowOf(s);
    if (action === 'accept' && !row.category) {
      toast('Bitte zuerst eine Kategorie wählen', 'error');
      return;
    }
    decide.mutate(
      { id: s.id, action, category: row.category, create_rule: row.createRule },
      {
        onSuccess: (r) => {
          if (action === 'accept') toast(`${r.updated} Buchungen → ${row.category}${r.rule_created ? ' · Regel angelegt' : ''}`);
          else if (action === 'keep') toast(`${s.counterparty}: bleibt „Sonstiges“`);
        },
        onError: (e) => toast((e as Error).message, 'error'),
      },
    );
  };

  const highConfidence = useMemo(() => items.filter(s => s.confidence === 'high' && s.suggested_category !== 'Sonstiges'), [items]);
  // Nacheinander: Gleichzeitige Anfragen legten dieselbe Kategorie oder Regel doppelt an und überholten sich
  const [acceptingAll, setAcceptingAll] = useState(false);
  const acceptAllHigh = async () => {
    setAcceptingAll(true);
    let done = 0, updated = 0, failed = 0;
    for (const s of highConfidence) {
      const row = rowOf(s);
      if (!row.category) continue;
      try {
        const r = await decide.mutateAsync({ id: s.id, action: 'accept', category: row.category, create_rule: row.createRule });
        done++; updated += r.updated;
      } catch { failed++; }
    }
    setAcceptingAll(false);
    if (failed) toast(`${done} übernommen, ${failed} fehlgeschlagen`, 'error');
    else toast(`${done} Vorschläge übernommen · ${updated} Buchungen`);
  };

  // Tastatur: j/k bzw. Pfeile, Enter = übernehmen, x = ablehnen, s = Sonstiges passt
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      // Auch auf Knöpfen und Links nichts abfangen: Enter auf „Ablehnen“ soll ablehnen, nicht übernehmen
      if (t.closest?.('input, select, textarea, button, a, [role="button"]')) return;
      // Strg+S, Cmd+X usw. gehören dem Browser
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      // Gehaltene Taste: weiterblättern ja, aber nicht Vorschlag um Vorschlag entscheiden
      const moves = ['j', 'k', 'ArrowDown', 'ArrowUp'].includes(e.key);
      if (!moves && (e.repeat || acceptingAll)) return;
      const s = items[active];
      if (!s) return;
      if (e.key === 'j' || e.key === 'ArrowDown') { e.preventDefault(); setActive(a => Math.min(items.length - 1, a + 1)); }
      else if (e.key === 'k' || e.key === 'ArrowUp') { e.preventDefault(); setActive(a => Math.max(0, a - 1)); }
      else if (e.key === 'Enter') { e.preventDefault(); act(s, 'accept'); }
      else if (e.key === 'x') { e.preventDefault(); act(s, 'reject'); }
      else if (e.key === 's') { e.preventDefault(); act(s, 'keep'); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  useEffect(() => {
    listRef.current?.querySelector(`[data-idx="${active}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [active]);

  return (
    <div className="max-w-4xl">
      <div className="bg-surface rounded-2xl shadow-card p-5 mb-4">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div className="min-w-0">
            <div className="font-heading font-semibold text-[15px] flex items-center gap-2">
              <Sparkles size={16} className="text-accent" /> Kategorien prüfen
            </div>
            <p className="text-[12px] text-text-3 mt-1 max-w-xl">
              Die KI schlägt für Buchungen in „Sonstiges“ eine Kategorie vor, gruppiert nach Empfänger. Du siehst die konkreten Buchungen
              und entscheidest. Abgelehnte Vorschläge kommen erst wieder, wenn neue Buchungen dieses Empfängers dazukommen.
            </p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {highConfidence.length > 1 && (
              <button
                onClick={acceptAllHigh}
                disabled={decide.isPending || acceptingAll}
                className="px-3 py-2 text-[12px] font-medium rounded-xl border border-accent/40 text-accent hover:bg-accent/5 inline-flex items-center gap-1.5"
              >
                <CheckCheck size={14} /> {highConfidence.length} sichere übernehmen
              </button>
            )}
            <button
              onClick={() => refresh.mutate()}
              disabled={!!run?.running || refresh.isPending || noKey}
              title={noKey ? 'Dafür wird ein API-Key benötigt' : undefined}
              className="px-3 py-2 text-[12px] font-medium text-white bg-accent rounded-xl hover:bg-accent/90 disabled:opacity-50 inline-flex items-center gap-1.5"
            >
              {run?.running ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
              {run?.running ? `KI prüft… ${run.done}/${run.total}` : 'Neue Vorschläge holen'}
            </button>
          </div>
        </div>
        {noKey && (
          <div className="mt-3 text-[13px] text-exp-amber bg-exp-amber/10 border border-exp-amber/20 rounded-xl px-4 py-2.5">
            Für KI-Vorschläge richte zuerst einen KI-Anbieter in den <Link to="/settings" search={{} as any} className="underline">Einstellungen</Link> ein.
            {' '}Ohne KI geht es auch von Hand:{' '}
            <Link to="/transactions" search={{ category: 'Sonstiges', sort: 'counterparty', order: 'asc' } as any} className="underline">
              Buchungen in „Sonstiges“ nach Empfänger sortiert
            </Link>{' '}
            – Kategorie anklicken, ändern, und mit „Auch N weitere“ oder „+ Regel“ gleich alle gleichartigen erledigen.
          </div>
        )}
        {(data?.unsuggested ?? 0) > 0 && !run?.running && (
          <div className="mt-3 text-[12px] text-text-2">
            {data!.unsuggested} {data!.unsuggested === 1 ? 'Empfänger hat' : 'Empfänger haben'} noch keinen Vorschlag.
          </div>
        )}
        {run?.error && !run.running && (
          <div className="mt-3 flex items-start gap-2 text-[12px] text-exp-red">
            <AlertCircle size={14} className="shrink-0 mt-0.5" />
            <span>{run.error}{/API-Key/.test(run.error) && <> — <Link to="/settings" search={{} as any} className="underline">Einstellungen</Link></>}</span>
          </div>
        )}
        {items.length > 0 && (
          <div className="mt-3 text-[11px] text-text-3 hidden md:block">
            Tastatur: <kbd className="px-1 rounded bg-surface-2">j</kbd>/<kbd className="px-1 rounded bg-surface-2">k</kbd> wechseln ·
            {' '}<kbd className="px-1 rounded bg-surface-2">Enter</kbd> übernehmen · <kbd className="px-1 rounded bg-surface-2">x</kbd> ablehnen ·
            {' '}<kbd className="px-1 rounded bg-surface-2">s</kbd> „Sonstiges“ passt
          </div>
        )}
      </div>

      {isLoading ? (
        <div className="flex items-center gap-2 text-text-3 text-[13px] py-10 justify-center"><Loader2 size={16} className="animate-spin" /> Lade…</div>
      ) : items.length === 0 ? (
        <div className="bg-surface rounded-2xl shadow-card p-10 text-center">
          {(data?.open_groups ?? 0) === 0 ? (
            <>
              <PartyPopper size={28} className="mx-auto text-accent mb-3" />
              <div className="font-medium text-text">Alles kategorisiert</div>
              <div className="text-[12px] text-text-3 mt-1">Keine Buchungen mehr in „Sonstiges“, die offen sind.</div>
            </>
          ) : (
            <>
              <div className="font-medium text-text">Keine offenen Vorschläge</div>
              <div className="text-[12px] text-text-3 mt-1">
                {(data?.unsuggested ?? 0) > 0 ? 'Hol dir neue Vorschläge für die übrigen Empfänger.' : 'Für alle offenen Empfänger hast du bereits entschieden.'}
              </div>
            </>
          )}
        </div>
      ) : (
        <div ref={listRef} className="space-y-3">
          {items.map((s, idx) => (
            <SuggestionCard
              key={s.id}
              s={s}
              idx={idx}
              active={idx === active}
              row={rowOf(s)}
              categories={categories}
              onFocus={() => setActive(idx)}
              onChange={(patch) => setRow(s.id, patch, s)}
              onAct={(a) => act(s, a)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function SuggestionCard({ s, idx, active, row, categories, onFocus, onChange, onAct }: {
  s: CategorySuggestion;
  idx: number;
  active: boolean;
  row: RowState;
  categories: string[];
  onFocus: () => void;
  onChange: (patch: Partial<RowState>) => void;
  onAct: (a: 'accept' | 'reject' | 'keep') => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const { data: all, isLoading } = useSuggestionTransactions(expanded ? s.id : null);
  const conf = CONFIDENCE[s.confidence] ?? CONFIDENCE.low;
  const options = useMemo(() => {
    const set = new Set(categories.filter(c => c !== 'Sonstiges'));
    if (s.suggested_category && s.suggested_category !== 'Sonstiges') set.add(s.suggested_category);
    return [...set].sort((a, b) => a.localeCompare(b, 'de'));
  }, [categories, s.suggested_category]);
  const sign = s.direction === 'credit' ? '+' : '−';
  const list = expanded && all ? all.map(t => ({ id: t.id, bu_date: t.bu_date, amount: t.amount, direction: t.direction, text: t.purpose || t.description })) : s.samples;

  return (
    <div
      data-idx={idx}
      onClick={onFocus}
      className={`bg-surface rounded-2xl shadow-card p-4 border transition-colors ${active ? 'border-accent/50 ring-1 ring-accent/20' : 'border-transparent'}`}
    >
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="min-w-0">
          <div className="font-medium text-[14px] text-text truncate">{s.counterparty}</div>
          <div className="text-[12px] text-text-3 mt-0.5 flex items-center gap-2 flex-wrap">
            <span>{s.tx_count} {s.tx_count === 1 ? 'Buchung' : 'Buchungen'}</span>
            <span className={`tabular-nums ${s.direction === 'credit' ? 'text-accent' : 'text-exp-red'}`}>{sign} {formatEUR(Math.abs(s.total))}</span>
            {s.rhythm && <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-exp-blue/8 text-exp-blue"><Repeat size={10} />{s.rhythm}</span>}
          </div>
        </div>
        <span className={`text-[10px] font-medium px-1.5 py-0.5 rounded ${conf.cls}`}>KI: {conf.label}</span>
      </div>

      {s.reason && (
        <div className="mt-2 flex items-start gap-1.5 text-[12px] text-text-2 italic">
          <Bot size={13} className="shrink-0 mt-0.5 text-purple-400" />
          <span>{s.reason}</span>
        </div>
      )}

      {/* Konkrete Buchungen */}
      <div className="mt-3 rounded-xl bg-surface-2/50 divide-y divide-border/50">
        {(isLoading && expanded ? s.samples : list).map(t => (
          <div key={t.id} className="flex flex-wrap sm:flex-nowrap items-center gap-x-3 px-3 py-1.5 text-[12px]">
            {/* Schmal: der Zweck entscheidet über die Kategorie, also zweizeilig statt abgeschnitten */}
            <span className="order-first sm:order-none basis-full sm:basis-auto sm:flex-1 min-w-0 text-text-2 line-clamp-2 sm:line-clamp-none sm:truncate" title={t.text || ''}>{t.text || '—'}</span>
            <span className="order-first text-text-3 flex-1 sm:flex-none sm:w-[78px] shrink-0">{fmtDate(t.bu_date)}</span>
            <span className={`tabular-nums shrink-0 ${t.direction === 'credit' ? 'text-accent' : 'text-exp-red'}`}>
              {t.direction === 'credit' ? '+' : '−'} {formatEUR(t.amount)}
            </span>
          </div>
        ))}
        {s.tx_count > s.samples.length && (
          <button onClick={(e) => { e.stopPropagation(); setExpanded(x => !x); }} className="w-full flex items-center gap-1 px-3 py-1.5 text-[11px] text-text-3 hover:text-text-2">
            {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            {expanded ? 'Weniger anzeigen' : `Alle ${s.tx_count} Buchungen anzeigen`}
            {isLoading && expanded && <Loader2 size={11} className="animate-spin ml-1" />}
          </button>
        )}
      </div>

      <div className="mt-3 flex items-center gap-2 flex-wrap">
        <select
          value={row.category}
          onChange={(e) => onChange({ category: e.target.value })}
          onFocus={onFocus}
          className="flex-1 min-w-[180px] px-2.5 py-2 bg-surface-2 border border-border rounded-xl text-[13px] text-text outline-hidden focus:border-accent"
          aria-label="Kategorie"
        >
          <option value="">Kategorie wählen…</option>
          {options.map(c => (
            <option key={c} value={c}>{c}{c === s.suggested_category && s.is_new_category ? ' (neu)' : ''}{c === s.suggested_category ? ' ★' : ''}</option>
          ))}
        </select>
        <button
          onClick={(e) => { e.stopPropagation(); onAct('accept'); }}
          disabled={!row.category}
          className="px-3 py-2 text-[12px] font-medium text-white bg-accent rounded-xl hover:bg-accent/90 disabled:opacity-40 inline-flex items-center gap-1.5"
        >
          <Check size={14} /> Übernehmen
        </button>
        <button
          onClick={(e) => { e.stopPropagation(); onAct('keep'); }}
          className="px-3 py-2 text-[12px] rounded-xl border border-border text-text-2 hover:bg-surface-2 inline-flex items-center gap-1.5"
          title="Diese Buchungen gehören wirklich zu „Sonstiges“"
        >
          <CircleSlash size={13} /> Sonstiges passt
        </button>
        <button
          onClick={(e) => { e.stopPropagation(); onAct('reject'); }}
          className="px-2.5 py-2 text-[12px] rounded-xl text-text-3 hover:text-exp-red hover:bg-exp-red/5 inline-flex items-center gap-1"
          title="Vorschlag ablehnen, später selbst entscheiden"
        >
          <X size={14} /> Ablehnen
        </button>
      </div>
      <label className="mt-2 flex items-center gap-2 text-[11px] text-text-3 cursor-pointer">
        <input type="checkbox" checked={row.createRule} onChange={(e) => onChange({ createRule: e.target.checked })} className="accent-accent" />
        Künftige Buchungen automatisch zuordnen · Regel: {s.rule.label}
      </label>
    </div>
  );
}
