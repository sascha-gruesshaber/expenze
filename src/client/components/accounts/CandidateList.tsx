import { useState } from 'react';
import { Link } from '@tanstack/react-router';
import { ChevronDown, EyeOff } from 'lucide-react';
import { useAssignCandidate, useIgnoreCandidate, useReleaseCandidate, type Account, type AccountCandidate } from '../../api/hooks';
import { fmtDate, formatEUR } from '../../lib/format';
import { txSearch } from '../../lib/urlState';
import { useToast } from '../layout/Toast';
import { Card } from '../ui/Card';
import { Button } from '../ui/Button';
import type { NewAccountPreset } from './NewAccountDialog';

const SHOWN = 8;

/**
 * Vorschläge für eigene Konten: Empfänger, an die Umbuchungen ohne Gegenkonto gehen. Je Vorschlag:
 * als neues Konto anlegen, einem vorhandenen Konto zuordnen, „Keine Umbuchung“ (die Buchungen zählen
 * wieder normal) oder ausblenden. Aufgeklappt stehen die letzten Buchungen und der Weg zu allen.
 */
export function CandidateList({ items, ignored, accounts, onCreate }: {
  items: AccountCandidate[];
  ignored: { key: string; name: string }[];
  accounts: Account[];
  onCreate: (preset: NewAccountPreset) => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const [showIgnored, setShowIgnored] = useState(false);
  const ignore = useIgnoreCandidate();
  const { toast, toastError } = useToast();
  // Alle Hooks vor dem frühen return: sonst bricht React ab, sobald die Liste leer wird oder sich füllt
  const release = useReleaseCandidate();
  const assign = useAssignCandidate();

  if (items.length === 0 && ignored.length === 0) return null;

  const busy = ignore.isPending || release.isPending || assign.isPending;
  const onError = (e: unknown) => toastError(e);
  const n = (count: number) => `${count} ${count === 1 ? 'Buchung' : 'Buchungen'}`;

  const hide = (c: AccountCandidate) =>
    ignore.mutate({ key: c.key, name: c.name, ignored: true }, { onSuccess: () => toast(`„${c.name}“ ausgeblendet`), onError });
  const noTransfer = (c: AccountCandidate) =>
    release.mutate(c.key, { onSuccess: (r) => toast(`${n(r.released)} zählen wieder als normale Buchung`), onError });
  const assignTo = (c: AccountCandidate, accountId: number) => {
    const account = accounts.find(a => a.id === accountId);
    assign.mutate({ key: c.key, account_id: accountId }, { onSuccess: (r) => toast(`${n(r.linked)} „${account?.name ?? 'Konto'}“ zugeordnet`), onError });
  };

  return (
    <Card title="Sind das eigene Konten?">
      <div className="text-[12px] text-text-3 -mt-3 mb-3">
        Umbuchungen ohne Gegenkonto zählen nirgends mit. Überweisungen auf deinen eigenen Namen an ein unbekanntes Konto sind vermutlich auch welche.
      </div>

      {items.length === 0 ? (
        <div className="text-[12px] text-text-3 py-2">Keine offenen Vorschläge.</div>
      ) : (
        <div className="divide-y divide-border">
          {items.slice(0, SHOWN).map(c => {
            const isOpen = open === c.key;
            return (
              <div key={c.key} className="py-2.5">
                <div className="flex flex-col sm:flex-row sm:items-center gap-x-3 gap-y-2">
                  <button
                    onClick={() => setOpen(isOpen ? null : c.key)}
                    aria-expanded={isOpen}
                    className="min-w-0 flex-1 flex items-start sm:items-center gap-2 text-left cursor-pointer group"
                  >
                    <ChevronDown size={16} className={`shrink-0 mt-0.5 sm:mt-0 text-text-3 group-hover:text-text transition-transform ${isOpen ? '' : '-rotate-90'}`} />
                    <div className="min-w-0 flex-1">
                      <div className="text-[13px] font-semibold text-text break-words sm:truncate">{c.name}</div>
                      <div className="sm:hidden text-[12px] text-text-2 mt-0.5">
                        {formatEUR(c.out, { decimals: 0 })} hin{c.in > 0 && ` · ${formatEUR(c.in, { decimals: 0 })} zurück`}
                      </div>
                      <div className="text-[11px] text-text-3 mt-0.5 sm:mt-0 sm:truncate">
                        {c.iban && <><span className="font-mono break-all">{c.iban}</span> · </>}
                        {c.count} {c.count === 1 ? 'Buchung' : 'Buchungen'}
                        {c.first_date && ` · ${fmtDate(c.first_date)} bis ${fmtDate(c.last_date)}`}
                      </div>
                      {c.unmarked > 0 && (
                        <div className="text-[11px] text-exp-amber mt-0.5">
                          Läuft auf deinen Namen{c.unmarked < c.count ? ` · ${c.unmarked} davon` : ''} · zählt bisher als Einnahme oder Ausgabe
                        </div>
                      )}
                    </div>
                    <div className="hidden sm:block text-right text-[12px] shrink-0">
                      <div className="text-text-2">{formatEUR(c.out, { decimals: 0 })} hin</div>
                      {c.in > 0 && <div className="text-text-3">{formatEUR(c.in, { decimals: 0 })} zurück</div>}
                    </div>
                  </button>
                  <div className="flex items-center justify-end gap-2 shrink-0">
                    <Button variant="ghost" size="sm" onClick={() => noTransfer(c)} disabled={busy} title="Die Buchungen zählen wieder als normale Einnahme oder Ausgabe">
                      Keine Umbuchung
                    </Button>
                    {/* Der eigene Name taugt nicht als Erkennung: Er steht bei Umbuchungen auf jedes eigene Konto */}
                    <Button variant="secondary" size="sm" onClick={() => onCreate({ name: c.unmarked > 0 ? '' : c.name, iban: c.iban, matchName: c.iban || c.unmarked > 0 ? '' : c.name })}>
                      Als Konto anlegen
                    </Button>
                  </div>
                </div>

                {isOpen && (
                  <div className="mt-2.5 sm:ml-6 rounded-xl bg-surface-2 border border-border overflow-hidden">
                    <div className="divide-y divide-border">
                      {c.recent.map(t => (
                        <div key={t.id} className="px-3 py-2 flex items-start gap-3 text-[12px]">
                          <div className="hidden sm:block w-[68px] shrink-0 text-text-3">{t.date ? fmtDate(t.date) : '–'}</div>
                          <div className="min-w-0 flex-1">
                            <div className="sm:hidden text-[11px] text-text-3">{t.date ? fmtDate(t.date) : '–'}</div>
                            <div className="text-text break-words">{t.purpose || t.counterparty || '–'}</div>
                            <div className="text-[11px] text-text-3 break-words">
                              {t.account}
                            </div>
                          </div>
                          <div className={`shrink-0 font-medium ${t.direction === 'credit' ? 'text-good' : 'text-text'}`}>
                            {formatEUR(t.direction === 'credit' ? t.amount : -t.amount, { sign: true })}
                          </div>
                        </div>
                      ))}
                    </div>
                    <div className="px-3 py-2 border-t border-border flex flex-wrap items-center gap-x-4 gap-y-2 text-[12px]">
                      <Link
                        to="/transactions"
                        search={txSearch({ ...(c.unmarked > 0 ? {} : { transfer: 'open' }), search: c.iban || c.name }, 'all')}
                        className="text-accent hover:underline"
                      >
                        {c.count > c.recent.length ? `Alle ${c.count} Buchungen ansehen` : 'In der Buchungsliste ansehen'}
                      </Link>
                      {accounts.length > 0 && (
                        <select
                          value=""
                          disabled={busy}
                          onChange={(e) => e.target.value && assignTo(c, Number(e.target.value))}
                          aria-label="Vorhandenem Konto zuordnen"
                          className="max-w-full rounded-lg border border-border bg-surface px-2 py-1 text-[12px] text-text-2 disabled:opacity-40"
                        >
                          <option value="">Vorhandenem Konto zuordnen…</option>
                          {accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                        </select>
                      )}
                      <button
                        onClick={() => hide(c)}
                        disabled={busy}
                        title="Ausblenden: An den Buchungen ändert sich nichts"
                        className="flex items-center gap-1.5 text-text-3 hover:text-text disabled:opacity-40 transition-colors sm:ml-auto"
                      >
                        <EyeOff size={14} />
                        Ausblenden
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      {items.length > SHOWN && (
        <div className="pt-2 text-[11px] text-text-3">
          {items.length - SHOWN === 1 ? '1 weiterer Vorschlag folgt.' : `${items.length - SHOWN} weitere Vorschläge folgen.`}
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
    </Card>
  );
}
