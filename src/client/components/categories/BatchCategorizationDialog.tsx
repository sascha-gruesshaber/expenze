import { useMemo, useState, useCallback, useRef, useEffect } from 'react';
import { X, Minus, Loader2, Sparkles, CheckCircle2, AlertTriangle, HelpCircle, RotateCcw, SlidersHorizontal, ChevronDown, ChevronRight } from 'lucide-react';
import {
  useBatchApply,
  useCategoryList,
  useCategoryOverview,
  type BatchApplyAction,
} from '../../api/hooks';
import { useBatchContext, type RowState } from '../../lib/batchContext';
import { useFilters } from '../../lib/filterContext';
import { useToast } from '../layout/Toast';
import { useConfirmClose, ConfirmCloseBar } from '../../lib/useConfirmClose';
import { TransactionDetails } from '../transactions/TransactionDetails';

type ConfidenceFilter = 'all' | 'high' | 'medium' | 'low';
type ReviewSort = 'impact' | 'count' | 'amount' | 'uncertainty';
type PreAnalysisSort = 'impact' | 'count' | 'amount';

const confidenceMeta: Record<string, { label: string; color: string; icon: typeof CheckCircle2 }> = {
  high: { label: 'Sicher', color: 'text-emerald-400 bg-emerald-400/10', icon: CheckCircle2 },
  medium: { label: 'Wahrscheinlich', color: 'text-amber-400 bg-amber-400/10', icon: AlertTriangle },
  low: { label: 'Unsicher', color: 'text-red-400 bg-red-400/10', icon: HelpCircle },
};

const PROMPT_STORAGE_KEY = 'expenze.batchCategorizationPrompt.v4';
const DISABLE_THINKING_STORAGE_KEY = 'expenze.batchCategorization.disableThinking';
const DEFAULT_BATCH_PROMPT = `Du bist ein Experte für Banktransaktions-Kategorisierung.

Vorhandene Kategorien (bevorzuge diese wenn passend):
{{categories}}

Hier sind {{group_count}} Empfängergruppen. Kategorisiere jede einzeln:

{{groups_json}}

Antworte NUR mit JSON:
{"results": [{"index": 0, "category": "...", "confidence_score": 0}, ...]}

Regeln:
- Wähle pro Gruppe die beste passende Kategorie.
- Verwende bevorzugt eine vorhandene Kategorie.
- Verwende "Sonstiges" nur als absolute Ausnahme, wenn keine andere Kategorie auch nur ungefähr passt.
- "confidence_score" ist eine ganze Zahl von 0 bis 100.
- 90-100 = eindeutige Kategorie, 60-89 = wahrscheinlich, 1-59 = unsicher aber beste Kategorie, 0 = wirklich nicht kategorisierbar.
- Antworte mit einem Ergebnis pro Gruppe, sortiert nach index.`;

export function BatchCategorizationDialog() {
  const {
    progress, step, rowStates, dialogMode,
    start, stop, reset, closeDialog,
    setStep, setRowStates,
  } = useBatchContext();

  const [confidenceFilter, setConfidenceFilter] = useState<ConfidenceFilter>('all');
  const [minAmount, setMinAmount] = useState('');
  const [minCount, setMinCount] = useState('');
  const [minConfidenceScore, setMinConfidenceScore] = useState('');
  const [reviewSort, setReviewSort] = useState<ReviewSort>('impact');
  const [preMinAmount, setPreMinAmount] = useState('');
  const [preMinCount, setPreMinCount] = useState('');
  const [groupLimit, setGroupLimit] = useState(50);
  const [preSort, setPreSort] = useState<PreAnalysisSort>('impact');
  const [isLeaving, setIsLeaving] = useState(false);
  const [showPromptEditor, setShowPromptEditor] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
  const [promptTemplate, setPromptTemplate] = useState(() => {
    if (typeof window === 'undefined') return DEFAULT_BATCH_PROMPT;
    return window.localStorage.getItem(PROMPT_STORAGE_KEY) || DEFAULT_BATCH_PROMPT;
  });
  const [disableThinking, setDisableThinking] = useState(() => {
    if (typeof window === 'undefined') return false;
    return window.localStorage.getItem(DISABLE_THINKING_STORAGE_KEY) === 'true';
  });
  const panelRef = useRef<HTMLDivElement>(null);

  const { filters } = useFilters();
  const batchApply = useBatchApply();
  const { data: categories = [] } = useCategoryList();
  const { data: overview = [] } = useCategoryOverview(filters);
  const { toast } = useToast();

  const sonstigesEntry = overview.find(c => c.category === 'Sonstiges');
  const sonstigesCount = sonstigesEntry?.tx_count ?? 0;

  const suggestions = progress.suggestions;
  const isLoading = progress.status === 'loading';
  const canMinimize = progress.status !== 'idle';
  const hasDefaultPrompt = promptTemplate.trim() === DEFAULT_BATCH_PROMPT.trim();

  const startOptions = {
    disableThinking,
    groupLimit,
    minAmount: Number(preMinAmount.replace(',', '.')) || undefined,
    minCount: Math.floor(Number(preMinCount) || 0) || undefined,
    sort: preSort,
  };

  useEffect(() => {
    window.localStorage.setItem(PROMPT_STORAGE_KEY, promptTemplate);
  }, [promptTemplate]);

  useEffect(() => {
    window.localStorage.setItem(DISABLE_THINKING_STORAGE_KEY, String(disableThinking));
  }, [disableThinking]);

  // Dirty when AI analysis has produced results the user might lose
  const isDirty = step > 1 || suggestions.length > 0;

  const handleDismissInner = useCallback(() => {
    if (canMinimize && panelRef.current) {
      // Compute offset from dialog center to floating indicator center (bottom-16 right-6)
      const rect = panelRef.current.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const targetX = window.innerWidth - 24 - 130;  // right-6 + ~half indicator width
      const targetY = window.innerHeight - 64 - 24;  // bottom-16 + ~half indicator height
      panelRef.current.style.setProperty('--min-dx', `${targetX - cx}px`);
      panelRef.current.style.setProperty('--min-dy', `${targetY - cy}px`);

      setIsLeaving(true);
      setTimeout(() => {
        setIsLeaving(false);
        closeDialog();
      }, 330);
    } else {
      closeDialog();
    }
  }, [canMinimize, closeDialog]);

  const { showConfirm, requestClose, confirmClose, cancelClose } = useConfirmClose(isDirty, handleDismissInner);
  const handleDismiss = requestClose;

  const allCategories = useMemo(() => {
    const set = new Set(categories);
    for (const s of suggestions) {
      if (s.suggested_category && s.suggested_category !== 'Sonstiges') {
        set.add(s.suggested_category);
      }
    }
    return [...set].sort();
  }, [categories, suggestions]);

  const filteredSuggestions = useMemo(() => {
    const amount = Number(minAmount.replace(',', '.')) || 0;
    const count = Math.max(0, Math.floor(Number(minCount) || 0));
    const confidenceScore = Math.max(0, Math.min(100, Math.floor(Number(minConfidenceScore) || 0)));

    const filtered = suggestions.filter(s => {
      if (confidenceFilter !== 'all' && s.confidence !== confidenceFilter) return false;
      if (amount > 0 && (s.max_abs_amount || 0) < amount && (s.total_abs_amount || 0) < amount) return false;
      if (count > 0 && s.count < count) return false;
      if (confidenceScore > 0 && (s.confidence_score || 0) < confidenceScore) return false;
      return true;
    });

    return [...filtered].sort((a, b) => {
      if (reviewSort === 'count') return b.count - a.count;
      if (reviewSort === 'amount') return (b.max_abs_amount || 0) - (a.max_abs_amount || 0);
      if (reviewSort === 'uncertainty') return (a.confidence_score || 0) - (b.confidence_score || 0);
      return (b.total_abs_amount || 0) - (a.total_abs_amount || 0);
    });
  }, [suggestions, confidenceFilter, minAmount, minCount, minConfidenceScore, reviewSort]);

  const hiddenSuggestionCount = suggestions.length - filteredSuggestions.length;

  const selectedCount = useMemo(() => {
    let count = 0;
    for (const s of filteredSuggestions) {
      if (rowStates.get(s.counterparty)?.selected) count++;
    }
    return count;
  }, [filteredSuggestions, rowStates]);

  const selectedTxCount = useMemo(() => {
    let count = 0;
    for (const s of filteredSuggestions) {
      if (rowStates.get(s.counterparty)?.selected) count += s.count;
    }
    return count;
  }, [filteredSuggestions, rowStates]);

  const selectedRuleCount = useMemo(() => {
    let count = 0;
    for (const s of filteredSuggestions) {
      const row = rowStates.get(s.counterparty);
      if (row?.selected && row.createRule) count++;
    }
    return count;
  }, [filteredSuggestions, rowStates]);

  const updateRow = (key: string, update: Partial<RowState>) => {
    setRowStates(prev => {
      const next = new Map(prev);
      const current = next.get(key) || { selected: false, category: '', createRule: true };
      next.set(key, { ...current, ...update });
      return next;
    });
  };

  const toggleGroupDetails = (key: string) => {
    setExpandedGroups(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleAll = (selected: boolean) => {
    setRowStates(prev => {
      const next = new Map(prev);
      for (const s of filteredSuggestions) {
        const current = next.get(s.counterparty);
        if (current) {
          next.set(s.counterparty, { ...current, selected });
        }
      }
      return next;
    });
  };

  const handleApply = () => {
    const actions: BatchApplyAction[] = [];
    for (const s of suggestions) {
      const row = rowStates.get(s.counterparty);
      if (!row?.selected) continue;
      if (row.category === 'Sonstiges' || !row.category.trim()) continue;
      actions.push({
        counterparty: s.counterparty,
        transaction_ids: s.transaction_ids,
        category: row.category,
        create_rule: row.createRule,
      });
    }

    batchApply.mutate({ actions }, {
      onSuccess: (data) => {
        toast(`${data.updated_transactions} Transaktionen aktualisiert, ${data.rules_created} Regeln erstellt`);
        reset();
      },
      onError: (err) => toast('Fehler: ' + err.message, 'error'),
    });
  };

  if (dialogMode !== 'open') return null;

  const pct = progress.totalGroups > 0
    ? Math.round((progress.completed / progress.totalGroups) * 100)
    : 0;

  return (
    <div
      className={`fixed inset-0 z-50 flex items-center justify-center bg-black/40 ${isLeaving ? 'animate-backdrop-fade-out' : ''}`}
      onClick={handleDismiss}
    >
      <div
        ref={panelRef}
        className={`bg-surface rounded-2xl shadow-card-hover border border-border w-full max-w-2xl mx-4 max-h-[85vh] flex flex-col ${isLeaving ? 'animate-dialog-minimize' : ''}`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Confirm close banner */}
        {showConfirm && <ConfirmCloseBar onConfirm={confirmClose} onCancel={cancelClose} />}

        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-border shrink-0">
          <div className="flex items-center gap-2">
            <Sparkles size={16} className="text-accent" />
            <h3 className="font-heading font-semibold text-[15px] text-text">KI-Kategorisierung</h3>
          </div>
          <button
            onClick={handleDismiss}
            className="p-1 rounded-lg hover:bg-surface-2 text-text-3 hover:text-text transition-colors"
            title={canMinimize ? 'Minimieren' : 'Schließen'}
          >
            {canMinimize ? <Minus size={18} /> : <X size={18} />}
          </button>
        </div>

        <div className="px-6 py-5 overflow-y-auto flex-1">
          {/* Step indicator */}
          <div className="flex gap-1 mb-5">
            {[1, 2, 3].map((s) => (
              <div
                key={s}
                className={`h-1 flex-1 rounded-full transition-colors ${
                  s <= step ? 'bg-accent' : 'bg-surface-2'
                }`}
              />
            ))}
          </div>

          <div className="mb-5 rounded-xl border border-border bg-surface-2/30">
            <button
              type="button"
              onClick={() => setShowPromptEditor(v => !v)}
              className="w-full px-3 py-2 flex items-center justify-between text-left"
            >
              <span className="inline-flex items-center gap-2 text-[12px] font-medium text-text">
                <SlidersHorizontal size={13} className="text-accent" />
                KI-Prompt
              </span>
              <span className="text-[11px] text-text-3">
                {showPromptEditor ? 'Ausblenden' : hasDefaultPrompt ? 'Standard' : 'Angepasst'}
              </span>
            </button>
            {showPromptEditor && (
              <div className="px-3 pb-3">
                <textarea
                  value={promptTemplate}
                  onChange={(e) => setPromptTemplate(e.target.value)}
                  spellCheck={false}
                  disabled={isLoading}
                  className="w-full min-h-[220px] px-3 py-2 bg-surface border border-border rounded-lg text-[12px] text-text font-mono leading-relaxed outline-none focus:border-accent disabled:opacity-60"
                />
                <div className="flex items-center justify-between mt-2 gap-3">
                  <span className="text-[11px] text-text-3 truncate">
                    Platzhalter: {'{{categories}}'}, {'{{group_count}}'}, {'{{groups_json}}'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setPromptTemplate(DEFAULT_BATCH_PROMPT)}
                    disabled={isLoading || hasDefaultPrompt}
                    className="px-2 py-1 text-[11px] text-text-3 hover:text-text rounded-md hover:bg-surface-2 disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center gap-1.5"
                  >
                    <RotateCcw size={11} />
                    Zurücksetzen
                  </button>
                </div>
                <label className="mt-3 flex items-center justify-between gap-3 px-3 py-2 rounded-lg bg-surface border border-border cursor-pointer">
                  <span className="text-[12px] text-text-2">Thinking für diese KI-Kategorisierung ausschalten</span>
                  <input
                    type="checkbox"
                    checked={disableThinking}
                    onChange={(e) => setDisableThinking(e.target.checked)}
                    disabled={isLoading}
                    className="accent-accent"
                  />
                </label>
              </div>
            )}
          </div>

          {/* Step 1: Start + live progress */}
          {step === 1 && (
            <div>
              {/* Idle — no uncategorized */}
              {progress.status === 'idle' && sonstigesCount === 0 && (
                <div className="text-center py-6">
                  <div className="text-[14px] text-text-2 mb-2">Keine unkategorisierten Transaktionen</div>
                  <p className="text-[12px] text-text-3">Alle Transaktionen haben bereits eine Kategorie.</p>
                </div>
              )}

              {/* Idle — start button */}
              {progress.status === 'idle' && sonstigesCount > 0 && (
                <div className="text-center py-6">
                  <div className="w-12 h-12 rounded-full bg-accent/10 flex items-center justify-center mx-auto mb-4">
                    <Sparkles size={24} className="text-accent" />
                  </div>
                  <h4 className="text-[15px] font-medium text-text mb-2">
                    {sonstigesCount} unkategorisierte Transaktionen
                  </h4>
                  <p className="text-[12px] text-text-3 mb-6 max-w-sm mx-auto">
                    Die KI analysiert alle &quot;Sonstiges&quot;-Transaktionen gruppiert nach Empfänger und schlägt passende Kategorien vor.
                  </p>
                  <div className="mb-5 max-w-md mx-auto grid grid-cols-2 gap-2 p-3 rounded-xl border border-border bg-surface-2/30 text-left">
                    <label className="min-w-0">
                      <span className="block text-[10px] uppercase tracking-wider text-text-3 font-semibold mb-1">Batchgröße</span>
                      <select
                        value={groupLimit}
                        onChange={(e) => setGroupLimit(Number(e.target.value))}
                        className="w-full px-2 py-1.5 bg-surface border border-border rounded-lg text-[12px] text-text outline-none focus:border-accent"
                      >
                        {[25, 50, 100, 200].map(v => <option key={v} value={v}>{v} Gruppen</option>)}
                      </select>
                    </label>
                    <label className="min-w-0">
                      <span className="block text-[10px] uppercase tracking-wider text-text-3 font-semibold mb-1">Sortierung</span>
                      <select
                        value={preSort}
                        onChange={(e) => setPreSort(e.target.value as PreAnalysisSort)}
                        className="w-full px-2 py-1.5 bg-surface border border-border rounded-lg text-[12px] text-text outline-none focus:border-accent"
                      >
                        <option value="impact">Wirkung</option>
                        <option value="count">Treffer</option>
                        <option value="amount">Betrag</option>
                      </select>
                    </label>
                    <label className="min-w-0">
                      <span className="block text-[10px] uppercase tracking-wider text-text-3 font-semibold mb-1">Min. Betrag</span>
                      <input
                        value={preMinAmount}
                        onChange={(e) => setPreMinAmount(e.target.value)}
                        inputMode="decimal"
                        placeholder="z.B. 10"
                        className="w-full px-2 py-1.5 bg-surface border border-border rounded-lg text-[12px] text-text outline-none focus:border-accent"
                      />
                    </label>
                    <label className="min-w-0">
                      <span className="block text-[10px] uppercase tracking-wider text-text-3 font-semibold mb-1">Min. Treffer</span>
                      <input
                        value={preMinCount}
                        onChange={(e) => setPreMinCount(e.target.value)}
                        inputMode="numeric"
                        placeholder="z.B. 2"
                        className="w-full px-2 py-1.5 bg-surface border border-border rounded-lg text-[12px] text-text outline-none focus:border-accent"
                      />
                    </label>
                  </div>
                  <button
                    onClick={() => start(filters, promptTemplate, startOptions)}
                    className="px-6 py-2.5 text-[13px] font-medium text-white bg-accent rounded-lg hover:bg-accent/90 transition-colors inline-flex items-center gap-2"
                  >
                    <Sparkles size={14} />
                    KI-Analyse starten
                  </button>
                </div>
              )}

              {progress.status === 'done' && suggestions.length === 0 && (
                <div className="text-center py-6">
                  <div className="text-[14px] text-text-2 mb-2">Keine Gruppen für diese Vorfilter</div>
                  <p className="text-[12px] text-text-3 mb-4 max-w-sm mx-auto">
                    Reduziere Mindestbetrag oder Mindesttreffer, um weitere &quot;Sonstiges&quot;-Buchungen zu analysieren.
                  </p>
                  <div className="mb-4 max-w-sm mx-auto grid grid-cols-2 gap-2 text-left">
                    <input
                      value={preMinAmount}
                      onChange={(e) => setPreMinAmount(e.target.value)}
                      inputMode="decimal"
                      placeholder="Min. Betrag"
                      className="px-2 py-1.5 bg-surface border border-border rounded-lg text-[12px] text-text outline-none focus:border-accent"
                    />
                    <input
                      value={preMinCount}
                      onChange={(e) => setPreMinCount(e.target.value)}
                      inputMode="numeric"
                      placeholder="Min. Treffer"
                      className="px-2 py-1.5 bg-surface border border-border rounded-lg text-[12px] text-text outline-none focus:border-accent"
                    />
                  </div>
                  <button
                    onClick={() => start(filters, promptTemplate, startOptions)}
                    className="px-4 py-2 text-[13px] font-medium text-white bg-accent rounded-lg hover:bg-accent/90 transition-colors"
                  >
                    Erneut suchen
                  </button>
                </div>
              )}

              {/* Loading / error / stopped */}
              {(isLoading || progress.status === 'error' || progress.status === 'stopped') && (
                <div>
                  {/* Progress header */}
                  <div className="mb-4">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-[13px] text-text font-medium flex items-center gap-2">
                        {isLoading && <Loader2 size={14} className="animate-spin text-accent" />}
                        {isLoading ? 'Analysiere Empfängergruppen...' : progress.status === 'stopped' ? 'Analyse gestoppt' : 'Fehler bei der Analyse'}
                      </span>
                      <span className="text-[13px] font-semibold text-accent tabular-nums">
                        {progress.completed} / {progress.totalGroups}
                      </span>
                    </div>

                    {/* Progress bar */}
                    <div className="h-2.5 bg-surface-2 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-accent rounded-full transition-all duration-500 ease-out"
                        style={{ width: `${pct}%` }}
                      />
                    </div>

                    <div className="flex items-center justify-between mt-2">
                      <span className="text-[11px] text-text-3">
                        {progress.totalTransactions} Transaktionen in {progress.totalGroups} Gruppen
                      </span>
                      <span className="text-[11px] text-text-3 tabular-nums">{pct}%</span>
                    </div>
                  </div>

                  {/* Currently processing */}
                  {isLoading && progress.currentGroup && (
                    <div className="flex items-center gap-2 px-3 py-2 mb-3 rounded-lg bg-accent/5 border border-accent/20">
                      <Loader2 size={12} className="animate-spin text-accent shrink-0" />
                      <span className="text-[12px] text-text-2 truncate">
                        Analysiere: <span className="font-medium text-text">{progress.currentGroup}</span>
                      </span>
                    </div>
                  )}

                  {/* Completed results */}
                  {suggestions.length > 0 && (
                    <div className="space-y-1 max-h-[38vh] overflow-y-auto pr-1">
                      {[...suggestions].reverse().map((s) => {
                        const meta = confidenceMeta[s.confidence];
                        const Icon = meta.icon;
                        return (
                          <div
                            key={s.counterparty}
                            className="flex items-center gap-3 px-3 py-2 rounded-lg bg-surface-2/40 border border-border/40"
                          >
                            <CheckCircle2 size={13} className="text-accent shrink-0" />
                            <span className="text-[12px] text-text truncate flex-1 font-medium">{s.counterparty}</span>
                            <span className="text-[11px] text-text-3 shrink-0">{s.count} Tx</span>
                            <span className="text-[12px] text-text-2 shrink-0 max-w-[120px] truncate">{s.suggested_category}</span>
                            <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium shrink-0 ${meta.color}`}>
                              <Icon size={9} />
                              {meta.label}{typeof s.confidence_score === 'number' ? ` ${s.confidence_score}` : ''}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {progress.status === 'error' && (
                    <div className="mt-3 p-3 bg-red-400/10 border border-red-400/20 rounded-lg text-[12px] text-red-400">
                      {progress.error}
                    </div>
                  )}

                  {/* Action buttons */}
                  <div className="flex items-center justify-between mt-4">
                    <div>
                      {isLoading && (
                        <button
                          onClick={stop}
                          className="px-4 py-2 text-[13px] text-red-400 hover:text-red-300 rounded-lg hover:bg-red-400/10 transition-colors inline-flex items-center gap-2"
                        >
                          <span className="w-2.5 h-2.5 bg-current rounded-sm shrink-0" />
                          Stoppen
                        </button>
                      )}
                      {(progress.status === 'stopped' || progress.status === 'error') && (
                        <>
                          <button
                            onClick={reset}
                            className="px-4 py-2 text-[13px] text-text-3 hover:text-text rounded-lg hover:bg-surface-2 transition-colors"
                          >
                            Verwerfen
                          </button>
                          <button
                            onClick={() => start(filters, promptTemplate, startOptions)}
                            className="px-4 py-2 text-[13px] text-accent hover:text-accent/80 rounded-lg hover:bg-accent/10 transition-colors inline-flex items-center gap-2"
                          >
                            <Sparkles size={13} />
                            Neu starten
                          </button>
                        </>
                      )}
                    </div>
                    {suggestions.length > 0 && (
                      <button
                        onClick={() => setStep(2)}
                        className="text-[12px] text-accent hover:text-accent/80 transition-colors"
                      >
                        Vorschläge prüfen ({suggestions.length})
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Step 2: Review */}
          {step === 2 && (
            <div>
              {/* Loading indicator at top of step 2 */}
              {isLoading && (
                <div className="mb-4 flex items-center gap-3">
                  <div className="flex-1 h-1.5 bg-surface-2 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-accent rounded-full transition-all duration-500 ease-out"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <span className="text-[11px] text-text-3 shrink-0 flex items-center gap-1.5">
                    <Loader2 size={10} className="animate-spin text-accent" />
                    Noch {progress.totalGroups - progress.completed} Gruppen...
                  </span>
                </div>
              )}

              <div className="flex items-center justify-between mb-4">
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => {
                      const allSelected = filteredSuggestions.every(s => rowStates.get(s.counterparty)?.selected);
                      toggleAll(!allSelected);
                    }}
                    className="text-[12px] text-accent hover:text-accent/80 transition-colors"
                  >
                    {filteredSuggestions.every(s => rowStates.get(s.counterparty)?.selected) ? 'Keine auswählen' : 'Alle auswählen'}
                  </button>
                  <span className="text-[12px] text-text-3">
                    {selectedCount} von {filteredSuggestions.length} Gruppen ausgewählt
                  </span>
                </div>
                <div className="flex gap-1">
                  {(['all', 'high', 'medium', 'low'] as ConfidenceFilter[]).map(f => {
                    const labels: Record<ConfidenceFilter, string> = { all: 'Alle', high: 'Sicher', medium: 'Wahrsch.', low: 'Unsicher' };
                    return (
                      <button
                        key={f}
                        onClick={() => setConfidenceFilter(f)}
                        className={`px-2.5 py-1 text-[11px] rounded-md transition-colors ${
                          confidenceFilter === f
                            ? 'bg-accent text-white'
                            : 'bg-surface-2 text-text-3 hover:text-text'
                        }`}
                      >
                        {labels[f]}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="mb-4 grid grid-cols-2 md:grid-cols-4 gap-2 p-3 rounded-xl border border-border bg-surface-2/30">
                <label className="min-w-0">
                  <span className="block text-[10px] uppercase tracking-wider text-text-3 font-semibold mb-1">Min. Betrag</span>
                  <input
                    value={minAmount}
                    onChange={(e) => setMinAmount(e.target.value)}
                    inputMode="decimal"
                    placeholder="z.B. 10"
                    className="w-full px-2 py-1.5 bg-surface border border-border rounded-lg text-[12px] text-text outline-none focus:border-accent"
                  />
                </label>
                <label className="min-w-0">
                  <span className="block text-[10px] uppercase tracking-wider text-text-3 font-semibold mb-1">Min. Treffer</span>
                  <input
                    value={minCount}
                    onChange={(e) => setMinCount(e.target.value)}
                    inputMode="numeric"
                    placeholder="z.B. 2"
                    className="w-full px-2 py-1.5 bg-surface border border-border rounded-lg text-[12px] text-text outline-none focus:border-accent"
                  />
                </label>
                <label className="min-w-0">
                  <span className="block text-[10px] uppercase tracking-wider text-text-3 font-semibold mb-1">Min. Sicherheit</span>
                  <input
                    value={minConfidenceScore}
                    onChange={(e) => setMinConfidenceScore(e.target.value)}
                    inputMode="numeric"
                    placeholder="0-100"
                    className="w-full px-2 py-1.5 bg-surface border border-border rounded-lg text-[12px] text-text outline-none focus:border-accent"
                  />
                </label>
                <label className="min-w-0">
                  <span className="block text-[10px] uppercase tracking-wider text-text-3 font-semibold mb-1">Sortierung</span>
                  <select
                    value={reviewSort}
                    onChange={(e) => setReviewSort(e.target.value as ReviewSort)}
                    className="w-full px-2 py-1.5 bg-surface border border-border rounded-lg text-[12px] text-text outline-none focus:border-accent"
                  >
                    <option value="impact">Wirkung</option>
                    <option value="count">Treffer</option>
                    <option value="amount">Betrag</option>
                    <option value="uncertainty">Unsicherheit</option>
                  </select>
                </label>
                {hiddenSuggestionCount > 0 && (
                  <div className="col-span-2 md:col-span-4 text-[11px] text-text-3">
                    {hiddenSuggestionCount} Gruppen durch Filter ausgeblendet
                  </div>
                )}
              </div>

              <div className="space-y-2 max-h-[45vh] overflow-y-auto pr-1">
                {filteredSuggestions.map((s) => {
                  const row = rowStates.get(s.counterparty);
                  if (!row) return null;
                  const meta = confidenceMeta[s.confidence];
                  const Icon = meta.icon;
                  const isExpanded = expandedGroups.has(s.counterparty);
                  const samples = s.sample_transactions || [];

                  return (
                    <div
                      key={s.counterparty}
                      className={`p-3 rounded-xl border transition-colors ${
                        row.selected ? 'border-accent/30 bg-accent/[0.03]' : 'border-border bg-surface'
                      }`}
                    >
                      <div className="flex items-start gap-3">
                        <input
                          type="checkbox"
                          checked={row.selected}
                          onChange={(e) => updateRow(s.counterparty, { selected: e.target.checked })}
                          className="mt-1 accent-accent"
                        />
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 mb-1">
                            <span className="text-[13px] font-medium text-text truncate">{s.counterparty}</span>
                            <span className="text-[11px] text-text-3 shrink-0">{s.count} Tx</span>
                            <span className="text-[11px] text-text-3 shrink-0">
                              {new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(s.total_abs_amount || 0)}
                            </span>
                            <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium shrink-0 ${meta.color}`}>
                              <Icon size={10} />
                              {meta.label}{typeof s.confidence_score === 'number' ? ` ${s.confidence_score}` : ''}
                            </span>
                            {samples.length > 0 && (
                              <button
                                type="button"
                                onClick={() => toggleGroupDetails(s.counterparty)}
                                className="ml-auto inline-flex items-center gap-1 text-[11px] text-text-3 hover:text-text transition-colors"
                              >
                                {isExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                                Details
                              </button>
                            )}
                          </div>
                          <div className="flex items-center gap-2 mt-1.5">
                            <select
                              value={row.category}
                              onChange={(e) => updateRow(s.counterparty, { category: e.target.value })}
                              className="flex-1 px-2 py-1.5 bg-surface-2 border border-border rounded-lg text-[12px] text-text outline-none focus:border-accent"
                            >
                              {allCategories.map(c => (
                                <option key={c} value={c}>{c}{c === s.suggested_category && s.is_new_category ? ' (neu)' : ''}</option>
                              ))}
                            </select>
                            <label className="flex items-center gap-1.5 text-[11px] text-text-3 shrink-0 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={row.createRule}
                                onChange={(e) => updateRow(s.counterparty, { createRule: e.target.checked })}
                                className="accent-accent"
                              />
                              Regel
                            </label>
                          </div>
                          {isExpanded && samples.length > 0 && (
                            <div className="mt-3 space-y-2">
                              <div className="text-[11px] font-semibold text-text-3 uppercase tracking-wider">
                                Beispieltransaktionen
                              </div>
                              {samples.map((tx) => (
                                <TransactionDetails key={tx.id} transaction={tx} compact />
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {filteredSuggestions.length === 0 && (
                <div className="text-center py-8 text-[13px] text-text-3">
                  Keine Vorschläge für diesen Filter
                </div>
              )}

              <div className="flex justify-between items-center mt-5">
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setStep(1)}
                    className="px-4 py-2 text-[13px] text-text-2 hover:text-text rounded-lg hover:bg-surface-2 transition-colors"
                  >
                    Zurück
                  </button>
                  {isLoading && (
                    <button
                      onClick={stop}
                      className="px-3 py-2 text-[12px] text-red-400 hover:text-red-300 rounded-lg hover:bg-red-400/10 transition-colors inline-flex items-center gap-1.5"
                    >
                      <span className="w-2 h-2 bg-current rounded-sm shrink-0" />
                      Stoppen
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {isLoading && selectedCount > 0 && (
                    <span className="text-[11px] text-text-3">Stoppe die Analyse zuerst</span>
                  )}
                  <button
                    onClick={() => setStep(3)}
                    disabled={selectedCount === 0 || isLoading}
                    className="px-5 py-2 text-[13px] font-medium text-white bg-accent rounded-lg hover:bg-accent/90 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                  >
                    Ausgewählte anwenden ({selectedCount})
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Step 3: Confirm & Apply */}
          {step === 3 && (
            <div>
              <label className="block text-[11px] font-semibold text-text-3 uppercase tracking-wider mb-3">
                Zusammenfassung
              </label>
              <div className="space-y-2 text-[13px]">
                <div className="flex justify-between py-2 border-b border-border/40">
                  <span className="text-text-3">Gruppen</span>
                  <span className="font-medium text-text">{selectedCount}</span>
                </div>
                <div className="flex justify-between py-2 border-b border-border/40">
                  <span className="text-text-3">Transaktionen</span>
                  <span className="font-medium text-text">{selectedTxCount}</span>
                </div>
                <div className="flex justify-between py-2 border-b border-border/40">
                  <span className="text-text-3">Neue Regeln</span>
                  <span className="font-medium text-text">{selectedRuleCount}</span>
                </div>
              </div>

              <div className="flex justify-between mt-5">
                <button
                  onClick={() => setStep(2)}
                  className="px-4 py-2 text-[13px] text-text-2 hover:text-text rounded-lg hover:bg-surface-2 transition-colors"
                >
                  Zurück
                </button>
                <button
                  onClick={handleApply}
                  disabled={batchApply.isPending}
                  className="px-5 py-2 text-[13px] font-medium text-white bg-accent rounded-lg hover:bg-accent/90 disabled:opacity-40 transition-colors flex items-center gap-2"
                >
                  {batchApply.isPending && <Loader2 size={14} className="animate-spin" />}
                  Anwenden
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
