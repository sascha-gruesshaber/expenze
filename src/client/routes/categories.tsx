import { useState } from 'react';
import { createFileRoute, Link } from '@tanstack/react-router';
import { Plus, Sparkles, RefreshCw } from 'lucide-react';
import { CategoryOverviewTable } from '../components/categories/CategoryOverviewTable';
import { useCategoryOverview, useCreateCategory, useSuggestions, useApplyRules } from '../api/hooks';
import { useToast } from '../components/layout/Toast';
import { useFilters } from '../lib/filterContext';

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
  const [rulePreview, setRulePreview] = useState<{ changed: number; summary: { change: string; count: number }[] } | null>(null);
  const { toast } = useToast();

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
      onError: (err) => toast('Fehler: ' + err.message, 'error'),
    });
  };

  return (
    <div>
      <div className="mb-5 flex items-center justify-between gap-3 flex-wrap">
        <button
          onClick={() => setShowCreate(true)}
          className="px-4 py-2 text-[13px] font-medium text-text bg-surface border border-border rounded-xl hover:bg-surface-2/50 transition-colors inline-flex items-center gap-2"
        >
          <Plus size={14} />
          Neue Kategorie
        </button>
        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={() => applyRules.mutate(true, { onSuccess: (r) => setRulePreview(r) })}
            disabled={applyRules.isPending}
            className="px-4 py-2 text-[13px] font-medium text-text bg-surface border border-border rounded-xl hover:bg-surface-2/50 transition-colors inline-flex items-center gap-2"
            title="Alle Regeln erneut auf nicht festgeschriebene Buchungen anwenden"
          >
            <RefreshCw size={14} className={applyRules.isPending ? 'animate-spin' : ''} />
            Regeln anwenden
          </button>
          <Link
            to="/review"
            search={(prev: any) => prev}
            className="px-4 py-2 text-[13px] font-medium text-white bg-accent rounded-xl hover:bg-accent/90 transition-colors inline-flex items-center gap-2"
          >
            <Sparkles size={14} />
            KI-Vorschläge prüfen
            {(suggestions?.items.length ?? 0) > 0 ? (
              <span className="bg-white/20 px-1.5 py-0.5 rounded-sm text-[11px]">{suggestions!.items.length}</span>
            ) : sonstigesCount > 0 ? (
              <span className="bg-white/20 px-1.5 py-0.5 rounded-sm text-[11px]">{sonstigesCount} in Sonstiges</span>
            ) : null}
          </Link>
        </div>
      </div>

      {rulePreview && (
        <div className="mb-4 bg-surface border border-border rounded-xl px-4 py-3 text-[13px]">
          {rulePreview.changed === 0 ? (
            <div className="flex items-center justify-between gap-3">
              <span className="text-text-2">Alle Buchungen passen bereits zu deinen Regeln.</span>
              <button onClick={() => setRulePreview(null)} className="text-[12px] text-text-3 hover:text-text">Schließen</button>
            </div>
          ) : (
            <>
              <div className="font-medium text-text mb-1.5">{rulePreview.changed} Buchungen würden eine andere Kategorie bekommen:</div>
              <ul className="text-[12px] text-text-2 space-y-0.5 mb-3 max-h-40 overflow-y-auto">
                {rulePreview.summary.map(s => <li key={s.change}>{s.count}× {s.change}</li>)}
              </ul>
              <div className="text-[11px] text-text-3 mb-3">Von dir festgelegte Kategorien bleiben unverändert.</div>
              <div className="flex gap-2">
                <button
                  onClick={() => applyRules.mutate(false, { onSuccess: (r) => { toast(`${r.changed} Buchungen aktualisiert`); setRulePreview(null); } })}
                  className="px-3 py-1.5 text-[12px] font-medium text-white bg-accent rounded-lg hover:bg-accent/90"
                >
                  Übernehmen
                </button>
                <button onClick={() => setRulePreview(null)} className="px-3 py-1.5 text-[12px] text-text-3 hover:text-text">Abbrechen</button>
              </div>
            </>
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
            placeholder="Kategoriename..."
            autoFocus
            className="flex-1 text-[13px] bg-transparent border-none outline-hidden text-text placeholder:text-text-3"
          />
          <button
            onClick={handleCreate}
            disabled={!newName.trim() || createCategory.isPending}
            className="px-3 py-1.5 text-[12px] font-medium text-white bg-accent rounded-lg hover:bg-accent/90 disabled:opacity-40 transition-colors"
          >
            Erstellen
          </button>
          <button
            onClick={() => { setShowCreate(false); setNewName(''); }}
            className="px-3 py-1.5 text-[12px] text-text-3 hover:text-text transition-colors"
          >
            Abbrechen
          </button>
        </div>
      )}

      <CategoryOverviewTable filters={filters} />
    </div>
  );
}
