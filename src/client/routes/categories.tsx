import { useState } from 'react';
import { createFileRoute, Link } from '@tanstack/react-router';
import { Plus, Sparkles, RefreshCw } from 'lucide-react';
import { CategoryOverviewTable } from '../components/categories/CategoryOverviewTable';
import { useCategoryOverview, useCreateCategory, useSuggestions, useApplyRules, type RuleApplyResult } from '../api/hooks';
import { useToast } from '../components/layout/Toast';
import { useFilters } from '../lib/filterContext';
import { keepGlobalSearch } from '../lib/urlState';
import { Button } from '../components/ui/Button';

export const Route = createFileRoute('/categories')({
  component: CategoriesPage,
});

function CategoriesPage() {
  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState('');
  const { filters } = useFilters();
  const { data: overview = [] } = useCategoryOverview(filters);
  const createCategory = useCreateCategory();
  const { data: suggestions } = useSuggestions();
  const applyRules = useApplyRules();
  const [rulePreview, setRulePreview] = useState<RuleApplyResult | null>(null);
  const { toast, toastError } = useToast();

  const sonstigesEntry = overview.find(c => c.category === 'Sonstiges');
  const sonstigesCount = sonstigesEntry?.tx_count ?? 0;

  const handleCreate = () => {
    const trimmed = newName.trim();
    if (!trimmed) return;
    createCategory.mutate(trimmed, {
      onSuccess: () => {
        toast('Kategorie erstellt');
        setNewName('');
        setShowCreate(false);
      },
      onError: (err) => toastError(err),
    });
  };

  return (
    <div>
      {/* Am Handy eine Zeile: kurze Beschriftungen, „Regeln anwenden“ nur als Symbol */}
      <div className="mb-5 flex items-center justify-between gap-2 sm:gap-3 flex-wrap">
        <Button variant="secondary" onClick={() => setShowCreate(true)} icon={<Plus size={14} />} short="Neu" className="bg-surface">
          Neue Kategorie
        </Button>
        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            className="bg-surface"
            onClick={() => applyRules.mutate(true, { onSuccess: (r) => setRulePreview(r) })}
            disabled={applyRules.isPending}
            title="Alle Regeln erneut auf nicht festgeschriebene Buchungen anwenden"
            icon={<RefreshCw size={14} className={applyRules.isPending ? 'animate-spin' : ''} />}
            short=""
          >
            Regeln anwenden
          </Button>
          <Link
            to="/review"
            search={keepGlobalSearch}
            className="px-3.5 py-2 text-[13px] font-medium text-on-accent bg-accent rounded-lg hover:bg-accent-2 transition-colors inline-flex items-center gap-2"
          >
            <Sparkles size={14} />
            <span>KI-Vorschläge<span className="max-sm:sr-only"> prüfen</span></span>
            {(suggestions?.items.length ?? 0) > 0 ? (
              <span className="bg-on-accent/20 px-1.5 py-0.5 rounded-sm text-[11px]">{suggestions!.items.length}</span>
            ) : sonstigesCount > 0 ? (
              <span className="bg-on-accent/20 px-1.5 py-0.5 rounded-sm text-[11px]">{sonstigesCount}<span className="max-sm:sr-only"> in Sonstiges</span></span>
            ) : null}
          </Link>
        </div>
      </div>

      {rulePreview && (
        <div className="mb-4 bg-surface border border-border rounded-xl px-4 py-3 text-[13px]">
          {rulePreview.changed === 0 && rulePreview.unlocked === 0 ? (
            <div className="flex items-center justify-between gap-3">
              <span className="text-text-2">{rulePreview.rebuild ? 'Die Zuordnung entspricht schon deinen Regeln.' : 'Alle Buchungen passen bereits zu deinen Regeln.'}</span>
              <button onClick={() => setRulePreview(null)} className="text-[12px] text-text-3 hover:text-text">Schließen</button>
            </div>
          ) : (
            <>
              <div className="font-medium text-text mb-1.5">
                {rulePreview.rebuild
                  ? rulePreview.changed === 0
                    ? 'Keine Buchung bekäme eine andere Kategorie.'
                    : `${rulePreview.changed} Buchungen würden neu zugeordnet, ${rulePreview.reopened} davon wären wieder offen:`
                  : `${rulePreview.changed} Buchungen würden eine andere Kategorie bekommen:`}
              </div>
              <ul className="text-[12px] text-text-2 space-y-0.5 mb-3 max-h-40 overflow-y-auto">
                {rulePreview.summary.map(s => <li key={s.change}>{s.count}× {s.change}</li>)}
              </ul>
              <div className="text-[11px] text-text-3 mb-3">
                {rulePreview.rebuild
                  ? `Was du selbst festgelegt hast, bleibt. Angenommene KI-Vorschläge gelten nicht mehr als festgeschrieben${rulePreview.unlocked ? ` (${rulePreview.unlocked} weitere behalten ihre Kategorie)` : ''}; offene Buchungen kannst du danach neu vorschlagen lassen.`
                  : 'Festgeschriebene Buchungen bleiben unverändert.'}
              </div>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  busy={applyRules.isPending}
                  onClick={() => applyRules.mutate({ dryRun: false, rebuild: rulePreview.rebuild }, { onSuccess: (r) => { toast(`${r.changed} Buchungen aktualisiert`); setRulePreview(null); }, onError: (e) => toastError(e) })}
                >
                  Übernehmen
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setRulePreview(null)}>Abbrechen</Button>
              </div>
            </>
          )}
          {!rulePreview.rebuild && (
            <div className="mt-3 pt-3 border-t border-border flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 text-[12px] text-text-3">
              <span>Stimmt die automatische Zuordnung grundsätzlich nicht mehr?</span>
              <button
                onClick={() => applyRules.mutate({ dryRun: true, rebuild: true }, { onSuccess: (r) => setRulePreview(r), onError: (e) => toastError(e) })}
                disabled={applyRules.isPending}
                title="Alles neu bewerten, was du nicht selbst festgelegt hast – auch angenommene KI-Vorschläge"
                className="text-accent hover:underline disabled:opacity-40 cursor-pointer"
              >
                Zuordnung neu aufbauen …
              </button>
            </div>
          )}
        </div>
      )}

      {showCreate && (
        <div className="mb-4 flex items-center gap-2 bg-surface border border-accent/30 rounded-xl px-4 py-3">
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') handleCreate(); if (e.key === 'Escape') { setShowCreate(false); setNewName(''); } }}
            placeholder="Kategoriename…"
            autoFocus
            className="flex-1 text-[13px] bg-transparent border-none outline-hidden text-text placeholder:text-text-3"
          />
          <Button size="sm" onClick={handleCreate} disabled={!newName.trim()} busy={createCategory.isPending}>Erstellen</Button>
          <Button size="sm" variant="ghost" onClick={() => { setShowCreate(false); setNewName(''); }}>Abbrechen</Button>
        </div>
      )}

      <CategoryOverviewTable filters={filters} />
    </div>
  );
}
