import { useMemo, useState, type ReactNode } from 'react';
import { Check, Search, Shield } from 'lucide-react';
import { useAiModel, useModelBrowser, useSetAiModel, type BrowseModel } from '../../api/hooks';
import { formatModelPrice, formatNum } from '../../lib/format';
import { Modal, ModalHeader } from '../ui/Modal';
import { Loading } from '../ui/States';
import { inputCls } from '../ui/Field';
import { useToast } from './Toast';

const PRICE_FILTERS = [
  { label: 'Alle Preise', max: Infinity },
  { label: 'Kostenlos', max: 0 },
  { label: 'unter 1 $/Mio.', max: 1 },
  { label: 'unter 5 $/Mio.', max: 5 },
] as const;

/** Kontextlänge: „128.000 Token“, „1,5 Mio. Token“. */
function formatContext(len: number): string {
  if (len >= 1_000_000) return `${formatNum(len / 1_000_000, 0, 1)} Mio. Token`;
  return `${formatNum(len)} Token`;
}

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      className={`text-[11px] px-2.5 py-1 rounded-full border transition-colors inline-flex items-center gap-1 ${
        active ? 'bg-accent/10 border-accent/30 text-accent font-medium' : 'border-border text-text-3 hover:text-text'
      }`}
    >
      {children}
    </button>
  );
}

/** Alle Modelle von OpenRouter mit Suche und Filtern; ein Klick wählt das Modell. */
export function ModelBrowserDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { data: browserData, isLoading } = useModelBrowser(open);
  const { data: settings } = useAiModel();
  const setModel = useSetAiModel();
  const { toast, toastError } = useToast();

  const [search, setSearch] = useState('');
  const [providerFilter, setProviderFilter] = useState<string | null>(null);
  const [priceFilter, setPriceFilter] = useState<number>(Infinity);
  const [zdrOnly, setZdrOnly] = useState(false);

  const hasKey = settings?.hasApiKey ?? false;
  const current = settings?.current ?? '';

  const topProviders = useMemo(() => {
    if (!browserData) return [];
    const counts = new Map<string, number>();
    for (const m of browserData.models) counts.set(m.provider, (counts.get(m.provider) || 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([p]) => p);
  }, [browserData]);

  const filtered = useMemo(() => {
    if (!browserData) return [];
    const q = search.toLowerCase();
    return browserData.models.filter(m => {
      if (q && !m.name.toLowerCase().includes(q) && !m.id.toLowerCase().includes(q)) return false;
      if (providerFilter && m.provider !== providerFilter) return false;
      if (priceFilter === 0 && !m.isFree) return false;
      if (priceFilter !== Infinity && priceFilter > 0 && m.promptPrice > priceFilter) return false;
      if (zdrOnly && !m.supportsZdr) return false;
      return true;
    });
  }, [browserData, search, providerFilter, priceFilter, zdrOnly]);

  const select = (model: BrowseModel) => {
    if (!model.isFree && !hasKey) { toast('Erst einen KI-Anbieter einrichten', 'error'); return; }
    setModel.mutate(model.id, {
      onSuccess: () => { toast(`Modell gewechselt: ${model.name}`); onClose(); },
      onError: (err) => toastError(err),
    });
  };

  if (!open) return null;

  return (
    <Modal onClose={onClose} size="lg" className="max-h-[min(80dvh,640px)]">
      <ModalHeader title="Modelle durchsuchen" onClose={onClose} />

      <div className="px-5 py-3 border-b border-border space-y-2.5 shrink-0">
        <div className="relative">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-3" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Modell suchen…"
            aria-label="Modell suchen"
            autoFocus
            className={`${inputCls} pl-9`}
          />
        </div>

        <div className="flex flex-wrap gap-1.5">
          <Chip active={!providerFilter} onClick={() => setProviderFilter(null)}>Alle Anbieter</Chip>
          {topProviders.map(p => (
            <Chip key={p} active={providerFilter === p} onClick={() => setProviderFilter(providerFilter === p ? null : p)}>{p}</Chip>
          ))}
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {PRICE_FILTERS.map(pf => (
            <Chip key={pf.label} active={priceFilter === pf.max} onClick={() => setPriceFilter(priceFilter === pf.max ? Infinity : pf.max)}>{pf.label}</Chip>
          ))}
          <Chip active={zdrOnly} onClick={() => setZdrOnly(!zdrOnly)}><Shield size={10} /> Zero Data Retention</Chip>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto min-h-0">
        {isLoading ? (
          <Loading label="Lade Modelle…" />
        ) : filtered.length === 0 ? (
          <div className="py-12 text-center text-[13px] text-text-3">Kein Modell passt zur Suche.</div>
        ) : (
          filtered.map(m => {
            const disabled = !m.isFree && !hasKey;
            const isActive = current === m.id;
            return (
              <button
                key={m.id}
                onClick={() => select(m)}
                className={`flex items-center gap-3 w-full px-5 py-2.5 text-left transition-colors ${
                  disabled ? 'opacity-40 cursor-not-allowed' : isActive ? 'bg-accent/5' : 'hover:bg-surface-2'
                }`}
              >
                <div className="w-4 shrink-0">{isActive && <Check size={13} className="text-accent" />}</div>
                <div className="min-w-0 flex-1">
                  <div className="text-[12px] text-text truncate flex items-center gap-1.5">
                    {m.name}
                    {m.supportsZdr && <span title="Zero Data Retention" className="inline-flex shrink-0"><Shield size={10} className="text-accent/60" /></span>}
                  </div>
                  <div className="text-[10px] text-text-3 truncate">{m.id}</div>
                </div>
                <span className="text-[10px] text-text-3 shrink-0 hidden sm:block tabular-nums">{formatContext(m.contextLength)}</span>
                <span className={`text-[10px] px-1.5 py-0.5 rounded-sm shrink-0 tabular-nums ${m.isFree ? 'text-accent bg-accent/10 font-medium' : 'text-text-3 bg-surface-2'}`}>
                  {m.isFree ? formatModelPrice(0) : `${formatModelPrice(m.promptPrice)}/Mio.`}
                </span>
                {disabled && <span className="text-[10px] text-exp-amber shrink-0">KI-Anbieter fehlt</span>}
              </button>
            );
          })
        )}
      </div>

      <div className="px-5 py-2.5 border-t border-border shrink-0 text-[11px] text-text-3">
        {filtered.length === 1 ? '1 Modell' : `${formatNum(filtered.length)} Modelle`}
      </div>
    </Modal>
  );
}
