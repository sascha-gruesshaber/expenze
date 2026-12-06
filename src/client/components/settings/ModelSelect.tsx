import { useMemo, useRef, useState } from 'react';
import { Bot, Check, ChevronDown, Plus, Search, Shield, X } from 'lucide-react';
import { useAddCustomModel, useAiModel, useRemoveCustomModel, useSetAiModel } from '../../api/hooks';
import { useClickOutside } from '../../lib/useClickOutside';
import { useToast } from '../layout/Toast';
import { inputCls } from '../ui/Field';

/** Auswahl des KI-Modells mit eigenen Modellen; bei OpenRouter mit Link zum Modell-Browser. */
export function ModelSelect({ isOpenRouter, onBrowse }: { isOpenRouter: boolean; onBrowse: () => void }) {
  const { toast, toastError } = useToast();
  const { data: modelData } = useAiModel();
  const setModel = useSetAiModel();
  const addCustom = useAddCustomModel();
  const removeCustom = useRemoveCustomModel();
  const [open, setOpen] = useState(false);
  const [addingCustom, setAddingCustom] = useState(false);
  const [customInput, setCustomInput] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  useClickOutside(ref, () => setOpen(false), open);

  const zdrSet = useMemo(() => new Set(modelData?.zdrModelIds), [modelData?.zdrModelIds]);
  const availableSet = useMemo(() => new Set(modelData?.availableModelIds), [modelData?.availableModelIds]);

  const allModels = modelData ? [
    ...(modelData.hasApiKey ? modelData.presets.map(p => ({ id: p.id, label: p.label, removable: false })) : []),
    ...modelData.custom.filter(m => !modelData.presets.some(p => p.id === m)).map(m => ({ id: m, label: m, removable: true })),
  ] : [];

  const currentLabel = modelData
    ? (allModels.find(m => m.id === modelData.current)?.label || modelData.current.split('/').pop() || (modelData.presets[0] ? `Automatisch: ${modelData.presets[0].label}` : 'Kein Modell gewählt'))
    : '…';

  function select(modelId: string) {
    if (modelId === modelData?.current) return;
    setModel.mutate(modelId, {
      onSuccess: () => toast(`Modell gewechselt: ${modelId.split('/').pop()}`),
      onError: (err) => toastError(err),
    });
  }

  function cancelCustom() { setAddingCustom(false); setCustomInput(''); }

  function addCustomModel() {
    const trimmed = customInput.trim();
    if (!trimmed || (isOpenRouter && !trimmed.includes('/'))) { toast(isOpenRouter ? 'Bitte als anbieter/modell angeben' : 'Modellname fehlt', 'error'); return; }
    addCustom.mutate(trimmed, {
      onSuccess: () => { select(trimmed); cancelCustom(); },
      onError: (err) => toastError(err),
    });
  }

  function removeCustomModel(modelId: string) {
    removeCustom.mutate(modelId);
    const fallback = modelData?.presets[0]?.id;
    if (modelData?.current === modelId && fallback) select(fallback);
  }

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen(!open)}
        className="flex items-center gap-2 w-full px-3 py-2.5 bg-surface-2 border border-border rounded-lg text-[13px] text-text hover:border-accent/50 transition-colors"
      >
        <Bot size={15} strokeWidth={1.5} className="shrink-0 text-accent" />
        <span className="truncate flex-1 text-left font-medium">{currentLabel}</span>
        {modelData && zdrSet.has(modelData.current) && <Shield size={12} className="text-accent shrink-0" />}
        <ChevronDown size={13} className={`shrink-0 text-text-3 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div className="absolute left-0 right-0 top-[calc(100%+4px)] bg-surface border border-border rounded-xl shadow-xl z-50 overflow-hidden animate-dropdown">
          <div className="max-h-[320px] overflow-y-auto py-1">
            {allModels.map(m => {
              const unavailable = isOpenRouter && availableSet.size > 0 && !availableSet.has(m.id);
              return (
                <div
                  key={m.id}
                  role="option"
                  aria-selected={modelData?.current === m.id}
                  tabIndex={0}
                  onClick={() => {
                    if (unavailable) { toast('Modell nicht verfügbar. Prüf die Datenschutz-Einstellungen bei OpenRouter.', 'error'); return; }
                    select(m.id); setOpen(false);
                  }}
                  onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.click(); }}
                  className={`flex items-center gap-2 w-full px-3 py-2 text-left transition-colors group cursor-pointer ${unavailable ? 'opacity-40 cursor-not-allowed' : 'hover:bg-surface-2'}`}
                >
                  <div className="w-4 shrink-0">{modelData?.current === m.id && <Check size={13} className="text-accent" />}</div>
                  <div className="min-w-0 flex-1">
                    <div className={`text-[12px] text-text truncate ${unavailable ? 'line-through' : ''}`}>{m.label}</div>
                    {m.id !== m.label && <div className="text-[10px] text-text-3 truncate">{m.id}</div>}
                  </div>
                  {zdrSet.has(m.id) && <span title="Zero Data Retention" className="shrink-0 inline-flex"><Shield size={11} className="text-accent/60" /></span>}
                  {m.removable && (
                    <button
                      onClick={(e) => { e.stopPropagation(); removeCustomModel(m.id); }}
                      aria-label="Eigenes Modell entfernen"
                      title="Eigenes Modell entfernen"
                      className="p-1.5 md:p-0.5 md:opacity-0 md:group-hover:opacity-100 text-text-3 hover:text-exp-red transition-all"
                    ><X size={12} /></button>
                  )}
                </div>
              );
            })}
          </div>
          <div className="border-t border-border px-3 py-2 space-y-2">
            {isOpenRouter && (
              <button onClick={() => { onBrowse(); setOpen(false); }} className="flex items-center gap-1.5 text-[12px] text-accent hover:text-accent-2 transition-colors">
                <Search size={13} /> Alle Modelle durchsuchen
              </button>
            )}
            {addingCustom ? (
              <div className="flex items-center gap-1.5">
                <input
                  type="text" value={customInput} onChange={(e) => setCustomInput(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') addCustomModel(); if (e.key === 'Escape') cancelCustom(); }}
                  placeholder={isOpenRouter ? 'anbieter/modell' : 'Modellname'} autoFocus
                  className={`${inputCls} py-1.5 text-[12px]`}
                />
                <button onClick={addCustomModel} aria-label="Hinzufügen" className="p-1.5 text-accent hover:text-accent-2 transition-colors"><Check size={14} /></button>
                <button onClick={cancelCustom} aria-label="Abbrechen" className="p-1.5 text-text-3 hover:text-text transition-colors"><X size={14} /></button>
              </div>
            ) : (
              <button onClick={() => setAddingCustom(true)} className="flex items-center gap-1.5 text-[12px] text-text-3 hover:text-text transition-colors">
                <Plus size={13} /> Eigenes Modell hinzufügen
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
