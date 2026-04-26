import { useState, useRef, useEffect } from 'react';
import { ChevronDown, ChevronRight, Plus, Pencil, Trash2, Check, X, PiggyBank, Archive, ArrowLeftRight, Tag, Search } from 'lucide-react';
import { useCategoryOverview, useCategoryRules, useCreateCategoryRule, useUpdateCategoryMeta, type CategoryOverview, type CategoryRule } from '../../api/hooks';
import { fmt } from '../../lib/format';
import { useToast } from '../layout/Toast';
import { RuleList } from './RuleList';
import { RuleForm } from './RuleForm';
import { DeleteCategoryDialog } from './DeleteCategoryDialog';
import type { FilterState } from '../../lib/filterContext';

const CATEGORY_TYPES = [
  { value: 'default', label: 'Standard', icon: null, color: 'text-text-3' },
  { value: 'savings', label: 'Sparen', icon: PiggyBank, color: 'text-accent' },
  { value: 'transfer', label: 'Umbuchung', icon: ArrowLeftRight, color: 'text-blue-400' },
] as const;

const TYPE_LABELS: Record<string, string> = {
  default: 'Typ: Standard',
  savings: 'Als Spar-Kategorie markiert',
  transfer: 'Als Umbuchung markiert — wird in Analysen ignoriert',
  fallback: 'Standard-Auffangkategorie',
};

interface Props {
  filters?: FilterState;
}

export function CategoryOverviewTable({ filters }: Props) {
  const { data: overview = [] } = useCategoryOverview(filters);
  const { data: rules = [] } = useCategoryRules();
  const createRule = useCreateCategoryRule();
  const updateCategory = useUpdateCategoryMeta();
  const { toast } = useToast();
  const [expanded, setExpanded] = useState<string | null>(null);
  const [addingFor, setAddingFor] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<number | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<CategoryOverview | null>(null);
  const [typeMenuFor, setTypeMenuFor] = useState<number | null>(null);
  const typeMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (typeMenuRef.current && !typeMenuRef.current.contains(e.target as Node)) {
        setTypeMenuFor(null);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  const toggle = (cat: string) => {
    setExpanded(expanded === cat ? null : cat);
    setAddingFor(null);
  };

  const startRename = (cat: CategoryOverview, e: React.MouseEvent) => {
    e.stopPropagation();
    setRenamingId(cat.category_id);
    setRenameValue(cat.category);
  };

  const submitRename = (cat: CategoryOverview) => {
    const trimmed = renameValue.trim();
    if (!trimmed || trimmed === cat.category) {
      setRenamingId(null);
      return;
    }
    updateCategory.mutate(
      { id: cat.category_id, name: trimmed },
      {
        onSuccess: () => { toast('Kategorie umbenannt'); setRenamingId(null); },
        onError: (err) => toast('Fehler: ' + err.message, 'error'),
      },
    );
  };

  const setCategoryType = (cat: CategoryOverview, newType: string) => {
    if (cat.category_type === newType) { setTypeMenuFor(null); return; }
    updateCategory.mutate(
      { id: cat.category_id, category_type: newType },
      {
        onSuccess: () => { toast(TYPE_LABELS[newType] || 'Typ geändert'); setTypeMenuFor(null); },
        onError: (err) => toast('Fehler: ' + err.message, 'error'),
      },
    );
  };

  const isSonstiges = (cat: string) => cat === 'Sonstiges';

  return (
    <div className="space-y-1">
      <RuleTestHelper rules={rules} />

      {/* Header — desktop only */}
      <div className="hidden md:grid grid-cols-[1fr_80px_100px_100px_60px_80px] gap-2 px-4 py-2 text-[11px] uppercase tracking-wider text-text-3 font-semibold">
        <div>Kategorie</div>
        <div className="text-right">Buchungen</div>
        <div className="text-right">Ausgaben</div>
        <div className="text-right">Einnahmen</div>
        <div className="text-right">Regeln</div>
        <div></div>
      </div>

      {overview.map((cat) => {
        const isExpanded = expanded === cat.category;
        const isRenaming = renamingId === cat.category_id;
        const isEmpty = cat.tx_count === 0;
        const showActions = !isSonstiges(cat.category) && !isRenaming;

        return (
          <div key={cat.category_id} className={`bg-surface rounded-xl border border-border ${isEmpty ? 'opacity-60' : ''}`}>
            {/* ── Desktop row ── */}
            <div
              className="hidden md:grid grid-cols-[1fr_80px_100px_100px_60px_80px] gap-2 items-center px-4 py-3 cursor-pointer hover:bg-surface-2/50 transition-colors"
              onClick={() => !isRenaming && toggle(cat.category)}
            >
              <CategoryName
                cat={cat}
                isExpanded={isExpanded}
                isRenaming={isRenaming}
                renameValue={renameValue}
                setRenameValue={setRenameValue}
                submitRename={submitRename}
                setRenamingId={setRenamingId}
              />
              <div className="text-[13px] text-text-2 text-right">{cat.tx_count}</div>
              <div className="text-[13px] text-exp-red text-right font-medium">
                {cat.total_debit > 0 ? fmt(cat.total_debit) : '—'}
              </div>
              <div className="text-[13px] text-accent text-right font-medium">
                {cat.total_credit > 0 ? fmt(cat.total_credit) : '—'}
              </div>
              <div className="text-[13px] text-text-2 text-right">{cat.rule_count}</div>
              <ActionButtons
                cat={cat}
                show={showActions}
                typeMenuFor={typeMenuFor}
                typeMenuRef={typeMenuRef}
                setTypeMenuFor={setTypeMenuFor}
                setCategoryType={setCategoryType}
                startRename={startRename}
                setDeleteTarget={setDeleteTarget}
              />
            </div>

            {/* ── Mobile row ── */}
            <div
              className="md:hidden px-4 py-3 cursor-pointer hover:bg-surface-2/50 transition-colors"
              onClick={() => !isRenaming && toggle(cat.category)}
            >
              {/* Line 1: name + actions */}
              <div className="flex items-center justify-between gap-2">
                <CategoryName
                  cat={cat}
                  isExpanded={isExpanded}
                  isRenaming={isRenaming}
                  renameValue={renameValue}
                  setRenameValue={setRenameValue}
                  submitRename={submitRename}
                  setRenamingId={setRenamingId}
                />
                <ActionButtons
                  cat={cat}
                  show={showActions}
                  typeMenuFor={typeMenuFor}
                  typeMenuRef={typeMenuRef}
                  setTypeMenuFor={setTypeMenuFor}
                  setCategoryType={setCategoryType}
                  startRename={startRename}
                  setDeleteTarget={setDeleteTarget}
                />
              </div>
              {/* Line 2: stats */}
              <div className="flex items-center gap-3 mt-2 text-[12px] flex-wrap">
                <span className="text-text-2">{cat.tx_count} Buch.</span>
                {cat.total_debit > 0 && (
                  <span className="text-exp-red font-medium">&minus; {fmt(cat.total_debit)}</span>
                )}
                {cat.total_credit > 0 && (
                  <span className="text-accent font-medium">+ {fmt(cat.total_credit)}</span>
                )}
                {cat.rule_count > 0 && (
                  <span className="text-text-3">{cat.rule_count} Regeln</span>
                )}
              </div>
            </div>

            {/* ── Expanded area ── */}
            {isExpanded && (
              <div className="px-4 pb-4 border-t border-border/60">
                <div className="pt-3">
                  <RuleList rules={rules} category={cat.category} />
                  {addingFor === cat.category ? (
                    <div className="mt-3 bg-surface rounded-xl p-4 border border-accent/30">
                      <RuleForm
                        initial={{
                          category: cat.category,
                          pattern: '',
                          match_field: 'description',
                          match_type: 'regex',
                          priority: 100,
                        }}
                        onSubmit={(data) => {
                          createRule.mutate(data, {
                            onSuccess: () => { toast('Regel erstellt'); setAddingFor(null); },
                            onError: (err) => toast('Fehler: ' + err.message, 'error'),
                          });
                        }}
                        onCancel={() => setAddingFor(null)}
                      />
                    </div>
                  ) : (
                    <button
                      onClick={(e) => { e.stopPropagation(); setAddingFor(cat.category); }}
                      className="mt-2 flex items-center gap-1.5 text-[12px] text-accent hover:text-accent/80 transition-colors"
                    >
                      <Plus size={14} /> Regel hinzufügen
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        );
      })}

      {overview.length === 0 && (
        <div className="text-center py-12 text-text-3 text-[14px]">Keine Kategorien vorhanden</div>
      )}

      {deleteTarget && (
        <DeleteCategoryDialog
          category={deleteTarget}
          allCategories={overview}
          onClose={() => setDeleteTarget(null)}
        />
      )}
    </div>
  );
}

/* ─── Sub-components ─────────────────────────────────────────────────── */

function findMatchingRule(rules: CategoryRule[], description: string, counterparty: string) {
  const sorted = [...rules].sort((a, b) => a.priority - b.priority);

  for (const rule of sorted) {
    const textToMatch =
      rule.match_field === 'counterparty' ? counterparty :
      rule.match_field === 'both' ? `${description} ${counterparty}` :
      description;

    if (rule.match_type === 'keyword') {
      if (textToMatch.toLowerCase().includes(rule.pattern.toLowerCase())) {
        return rule;
      }
      continue;
    }

    try {
      if (new RegExp(rule.pattern, 'i').test(textToMatch)) {
        return rule;
      }
    } catch {
      // Invalid regexes are ignored here, matching the server behavior.
    }
  }

  return null;
}

function RuleTestHelper({ rules }: { rules: CategoryRule[] }) {
  const [description, setDescription] = useState('');
  const [counterparty, setCounterparty] = useState('');
  const hasInput = description.trim() || counterparty.trim();
  const match = hasInput ? findMatchingRule(rules, description, counterparty) : null;
  const inputClass = 'w-full px-3 py-2 bg-surface-2 border border-border rounded-lg text-[13px] text-text outline-none focus:border-accent';

  return (
    <div className="mb-4 rounded-xl border border-border bg-surface px-4 py-3">
      <div className="flex items-start gap-3">
        <Search size={16} className="mt-0.5 text-accent shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-semibold text-text">Regeln sicher testen</div>
          <p className="mt-1 text-[12px] text-text-3">
            Gib Beispieltext manuell ein. Es werden keine echten Buchungen gelesen. Spezifische Regeln sollten über breiten Regeln stehen: Wenn „miete + internet“ Miete sein soll, muss „miete“ vor „internet“ greifen. Nutze besser Anbieternamen wie „Telekom“ oder „Vodafone“ statt sehr breite Wörter wie „internet“.
          </p>

          <div className="mt-3 grid gap-2 md:grid-cols-2">
            <input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className={inputClass}
              placeholder="Beispiel-Beschreibung, z.B. miete + internet"
            />
            <input
              value={counterparty}
              onChange={(e) => setCounterparty(e.target.value)}
              className={inputClass}
              placeholder="Optionaler Empfänger"
            />
          </div>

          {hasInput && (
            <div className="mt-3 rounded-lg bg-surface-2/70 px-3 py-2 text-[12px] text-text-2">
              {match ? (
                <>
                  Erste passende Regel: <span className="font-semibold text-text">{match.category}</span>
                  <span className="text-text-3"> · Priorität {match.priority} · {match.match_type === 'regex' ? 'Regex' : 'Stichwort'} · </span>
                  <code className="font-mono text-text break-all">{match.pattern}</code>
                </>
              ) : (
                <span>Keine Regel passt. Beim Import würde „Sonstiges“ verwendet.</span>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function CategoryName({ cat, isExpanded, isRenaming, renameValue, setRenameValue, submitRename, setRenamingId }: {
  cat: CategoryOverview;
  isExpanded: boolean;
  isRenaming: boolean;
  renameValue: string;
  setRenameValue: (v: string) => void;
  submitRename: (cat: CategoryOverview) => void;
  setRenamingId: (id: number | null) => void;
}) {
  return (
    <div className="flex items-center gap-2 min-w-0">
      {isExpanded
        ? <ChevronDown size={14} className="text-text-3 shrink-0" />
        : <ChevronRight size={14} className="text-text-3 shrink-0" />
      }
      {isRenaming ? (
        <div className="flex items-center gap-1 flex-1 min-w-0" onClick={(e) => e.stopPropagation()}>
          <input
            type="text"
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') submitRename(cat);
              if (e.key === 'Escape') setRenamingId(null);
            }}
            autoFocus
            className="flex-1 min-w-0 text-[13px] font-medium bg-transparent border border-accent/40 rounded px-2 py-0.5 outline-none text-text"
          />
          <button onClick={() => submitRename(cat)} className="text-accent hover:text-accent/80"><Check size={14} /></button>
          <button onClick={() => setRenamingId(null)} className="text-text-3 hover:text-text"><X size={14} /></button>
        </div>
      ) : (
        <>
          <span className="text-[13px] font-medium text-text truncate">{cat.category}</span>
          {cat.category_type === 'savings' && (
            <span className="shrink-0 inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-accent/10 text-accent">
              <PiggyBank size={10} /> Sparen
            </span>
          )}
          {cat.category_type === 'fallback' && (
            <span className="shrink-0 inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-text-3/10 text-text-3">
              <Archive size={10} /> Standard
            </span>
          )}
          {cat.category_type === 'transfer' && (
            <span className="shrink-0 inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-blue-500/10 text-blue-400">
              <ArrowLeftRight size={10} /> Umbuchung
            </span>
          )}
        </>
      )}
    </div>
  );
}

function ActionButtons({ cat, show, typeMenuFor, typeMenuRef, setTypeMenuFor, setCategoryType, startRename, setDeleteTarget }: {
  cat: CategoryOverview;
  show: boolean;
  typeMenuFor: number | null;
  typeMenuRef: React.RefObject<HTMLDivElement | null>;
  setTypeMenuFor: (id: number | null) => void;
  setCategoryType: (cat: CategoryOverview, type: string) => void;
  startRename: (cat: CategoryOverview, e: React.MouseEvent) => void;
  setDeleteTarget: (cat: CategoryOverview | null) => void;
}) {
  if (!show) return <div />;

  return (
    <div className="flex items-center gap-1 shrink-0">
      <div className="relative" ref={typeMenuFor === cat.category_id ? typeMenuRef : undefined}>
        <button
          onClick={(e) => { e.stopPropagation(); setTypeMenuFor(typeMenuFor === cat.category_id ? null : cat.category_id); }}
          className={`p-1.5 rounded-lg transition-colors ${
            cat.category_type !== 'default'
              ? (cat.category_type === 'savings' ? 'text-accent bg-accent/10 hover:bg-accent/20' : 'text-blue-400 bg-blue-500/10 hover:bg-blue-500/20')
              : 'text-text-3 hover:text-accent hover:bg-accent/10'
          }`}
          title={TYPE_LABELS[cat.category_type] || 'Typ ändern'}
        >
          <Tag size={14} />
        </button>
        {typeMenuFor === cat.category_id && (
          <div className="absolute right-0 top-full mt-1 z-50 bg-surface border border-border rounded-xl shadow-lg py-1 min-w-[160px] animate-dropdown" onClick={(e) => e.stopPropagation()}>
            {CATEGORY_TYPES.map((t) => (
              <button
                key={t.value}
                onClick={() => setCategoryType(cat, t.value)}
                className={`w-full flex items-center gap-2 px-3 py-1.5 text-[12px] hover:bg-surface-2/50 transition-colors cursor-pointer ${cat.category_type === t.value ? 'font-semibold ' + t.color : 'text-text-2'}`}
              >
                {t.icon ? <t.icon size={12} /> : <span className="w-3" />}
                {t.label}
                {cat.category_type === t.value && <Check size={11} className="ml-auto" />}
              </button>
            ))}
          </div>
        )}
      </div>
      <button
        onClick={(e) => startRename(cat, e)}
        className="p-1.5 rounded-lg text-text-3 hover:text-accent hover:bg-accent/10 transition-colors"
        title="Umbenennen"
      >
        <Pencil size={14} />
      </button>
      <button
        onClick={(e) => { e.stopPropagation(); setDeleteTarget(cat); }}
        className="p-1.5 rounded-lg text-text-3 hover:text-red-500 hover:bg-red-500/10 transition-colors"
        title="Löschen"
      >
        <Trash2 size={14} />
      </button>
    </div>
  );
}
