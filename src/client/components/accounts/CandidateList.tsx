import { useState } from 'react';
import { ChevronDown, EyeOff } from 'lucide-react';
import { useIgnoreCandidate, type AccountCandidate } from '../../api/hooks';
import { fmtDate, formatEUR } from '../../lib/format';
import { useToast } from '../layout/Toast';
import type { NewAccountPreset } from './NewAccountDialog';

const SHOWN = 8;

/**
 * Vorschläge für eigene Konten: Empfänger, an die Spar- oder Umbuchungen gehen. Jede Zeile lässt sich
 * aufklappen (letzte Buchungen) und ausblenden, wenn es kein eigenes Konto ist.
 */
export function CandidateList({ items, ignored, onCreate }: {
  items: AccountCandidate[];
  ignored: { key: string; name: string }[];
  onCreate: (preset: NewAccountPreset) => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const [showIgnored, setShowIgnored] = useState(false);
  const ignore = useIgnoreCandidate();
  const { toast } = useToast();

  if (items.length === 0 && ignored.length === 0) return null;

  const hide = (c: AccountCandidate) =>
    ignore.mutate({ key: c.key, name: c.name, ignored: true }, { onSuccess: () => toast(`„${c.name}“ ausgeblendet`) });

  return (
    <div className="bg-surface rounded-2xl shadow-card border border-border p-5">
      <div className="font-heading font-semibold text-[15px] text-text">Sind das eigene Konten?</div>
      <div className="text-[12px] text-text-3 mt-0.5 mb-3">
        Diese Buchungen sind als Umbuchung markiert, haben aber noch kein Gegenkonto und zählen deshalb nirgends mit.
        Als eigenes Konto angelegt, zählen sie als Geldfluss dorthin: Du siehst, wie viel hinein- und wieder
        herausgeflossen ist. Ist es keine Umbuchung, öffne die Buchungen und entferne das Häkchen. Ein Klick auf die
        Zeile zeigt die letzten Buchungen.
      </div>

      {items.length === 0 ? (
        <div className="text-[12px] text-text-3 py-2">Keine offenen Vorschläge.</div>
      ) : (
        <div className="divide-y divide-border">
          {items.slice(0, SHOWN).map(c => {
            const isOpen = open === c.key;
            return (
              <div key={c.key} className="py-2.5">
                {/* Schmal: Name, Beträge und Angaben untereinander, Knöpfe in eigener Zeile. Ab sm: eine Zeile. */}
                <div className="flex flex-col sm:flex-row sm:items-center gap-x-3 gap-y-2">
                  <button
                    onClick={() => setOpen(isOpen ? null : c.key)}
                    aria-expanded={isOpen}
                    className="min-w-0 flex-1 flex items-start sm:items-center gap-2 text-left cursor-pointer group"
                  >
                    <ChevronDown size={16} className={`shrink-0 mt-0.5 sm:mt-0 text-text-3 group-hover:text-text transition-transform ${isOpen ? '' : '-rotate-90'}`} />
                    <div className="min-w-0 flex-1">
                      <div className="text-[13px] font-semibold text-text break-words sm:truncate">{c.name}</div>
                      <div className="sm:hidden text-[12px] text-text-2 tabular-nums mt-0.5">
                        {formatEUR(c.out, { decimals: 0 })} hin{c.in > 0 && ` · ${formatEUR(c.in, { decimals: 0 })} zurück`}
                      </div>
                      <div className="text-[11px] text-text-3 mt-0.5 sm:mt-0 sm:truncate">
                        {c.iban && <><span className="font-mono break-all">{c.iban}</span> · </>}
                        {c.count} {c.count === 1 ? 'Buchung' : 'Buchungen'}
                        {c.first_date && ` · ${fmtDate(c.first_date)} bis ${fmtDate(c.last_date)}`}
                      </div>
                    </div>
                    <div className="hidden sm:block text-right text-[12px] tabular-nums shrink-0">
                      <div className="text-text-2">{formatEUR(c.out, { decimals: 0 })} hin</div>
                      {c.in > 0 && <div className="text-text-3">{formatEUR(c.in, { decimals: 0 })} zurück</div>}
                    </div>
                  </button>
                  <div className="flex items-center justify-end gap-2 shrink-0">
                    <button
                      onClick={() => hide(c)}
                      disabled={ignore.isPending}
                      title="Kein eigenes Konto: Vorschlag ausblenden"
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium text-text-3 hover:text-text hover:bg-surface-2 disabled:opacity-40 transition-colors"
                    >
                      <EyeOff size={14} />
                      Ausblenden
                    </button>
                    <button
                      onClick={() => onCreate({ name: c.name, iban: c.iban, matchName: c.iban ? '' : c.name })}
                      className="px-3 py-1.5 rounded-lg text-[12px] font-medium border border-border text-text-2 hover:border-accent hover:text-accent transition-colors"
                    >
                      Als Konto anlegen
                    </button>
                  </div>
                </div>

                {isOpen && (
                  <div className="mt-2.5 sm:ml-6 rounded-xl bg-surface-2 border border-border overflow-hidden">
                    <div className="divide-y divide-border">
                      {c.recent.map(t => (
                        <div key={t.id} className="px-3 py-2 flex items-start gap-3 text-[12px]">
                          <div className="hidden sm:block w-[68px] shrink-0 text-text-3 tabular-nums">{t.date ? fmtDate(t.date) : '–'}</div>
                          <div className="min-w-0 flex-1">
                            <div className="sm:hidden text-[11px] text-text-3 tabular-nums">{t.date ? fmtDate(t.date) : '–'}</div>
                            <div className="text-text break-words">{t.purpose || t.counterparty || '–'}</div>
                            <div className="text-[11px] text-text-3 break-words">
                              {[t.account, t.category].filter(Boolean).join(' · ')}
                            </div>
                          </div>
                          <div className={`shrink-0 tabular-nums font-medium ${t.direction === 'credit' ? 'text-accent' : 'text-text'}`}>
                            {formatEUR(t.direction === 'credit' ? t.amount : -t.amount, { sign: true })}
                          </div>
                        </div>
                      ))}
                    </div>
                    {c.count > c.recent.length && (
                      <div className="px-3 py-2 text-[11px] text-text-3 border-t border-border">
                        Die letzten {c.recent.length} von {c.count} Buchungen
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      {items.length > SHOWN && (
        <div className="pt-2 text-[11px] text-text-3">
          {items.length - SHOWN} weitere {items.length - SHOWN === 1 ? 'Vorschlag rückt' : 'Vorschläge rücken'} nach, sobald du oben welche anlegst oder ausblendest.
        </div>
      )}

      {ignored.length > 0 && (
        <div className="mt-3 pt-3 border-t border-border">
          <button
            onClick={() => setShowIgnored(v => !v)}
            aria-expanded={showIgnored}
            className="flex items-center gap-1.5 text-[12px] text-text-3 hover:text-text transition-colors cursor-pointer"
          >
            <ChevronDown size={14} className={`transition-transform ${showIgnored ? '' : '-rotate-90'}`} />
            {ignored.length} ausgeblendet
          </button>
          {showIgnored && (
            <div className="mt-2 space-y-1">
              {ignored.map(c => (
                <div key={c.key} className="flex items-center gap-3 text-[12px]">
                  <div className="min-w-0 flex-1 truncate text-text-2">{c.name}</div>
                  <button
                    onClick={() => ignore.mutate({ key: c.key, ignored: false })}
                    disabled={ignore.isPending}
                    className="shrink-0 px-2.5 py-1 rounded-lg text-[12px] font-medium text-text-3 hover:text-accent hover:bg-surface-2 disabled:opacity-40 transition-colors"
                  >
                    Wieder anzeigen
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
