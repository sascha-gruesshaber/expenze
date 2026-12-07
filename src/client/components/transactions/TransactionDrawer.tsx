import { useCallback, useEffect, useRef, useState } from 'react';
import { X, ArrowLeftRight, Filter, Lock, Unlock, Plus } from 'lucide-react';
import { useUpdateTransaction, useAccounts, type Transaction } from '../../api/hooks';
import { NewAccountDialog } from '../accounts/NewAccountDialog';
import { TYPE_LABELS, ZONE_LABELS, zoneOf } from '../../lib/zones';
import { formatEUR, fmtDate } from '../../lib/format';
import { CategoryTag } from './CategoryTag';
import { SourceIcon } from './TransactionTable';
import { useToast } from '../layout/Toast';
import { CATEGORY_SOURCE_LABELS } from '../../lib/labels';
import { inputCls } from '../ui/Field';
import { SectionLabel } from '../ui/Card';


/** Alle Details einer Buchung: am Handy ein Sheet von unten, sonst ein Panel rechts. */
export function TransactionDrawer({ tx, onClose, onFilterCounterparty }: {
  tx: Transaction | null;
  onClose: () => void;
  onFilterCounterparty?: (cp: string) => void;
}) {
  const update = useUpdateTransaction();
  const { toast } = useToast();
  const [note, setNote] = useState('');
  const { data: accounts = [] } = useAccounts();
  const [newAccount, setNewAccount] = useState(false);
  // Solange der Dialog „Konto anlegen“ offen ist, gehören Esc und Tab ihm
  const dialogOpen = useRef(false);
  dialogOpen.current = newAccount;

  const panelRef = useRef<HTMLDivElement>(null);
  const noteRef = useRef({ id: 0, saved: '', value: '' });

  useEffect(() => {
    setNote(tx?.note || '');
    noteRef.current = { id: tx?.id ?? 0, saved: tx?.note || '', value: tx?.note || '' };
  }, [tx?.id, tx?.note]);

  // Notiz beim Schließen (Esc, Klick daneben, X) sichern, nicht nur beim Verlassen des Feldes
  const flushNote = useCallback(() => {
    const n = noteRef.current;
    if (n.id && n.value !== n.saved) {
      const { id, saved: before, value } = n;
      update.mutate({ id, note: value || null }, {
        onSuccess: () => toast('Notiz gespeichert'),
        // Nicht gespeichert: beim nächsten Verlassen erneut versuchen
        onError: (e) => {
          if (noteRef.current.id === id && noteRef.current.saved === value) noteRef.current.saved = before;
          toast((e as Error).message, 'error');
        },
      });
      n.saved = n.value;
    }
  }, [update, toast]);
  // Auch wenn der Dialog ohne close() verschwindet (Seitenwechsel)
  const flushRef = useRef(flushNote);
  flushRef.current = flushNote;
  useEffect(() => () => flushRef.current(), []);
  const close = useCallback(() => { flushNote(); onClose(); }, [flushNote, onClose]);
  // Aktuelle close-Funktion für den Tastatur-Effekt (der nur beim Öffnen/Schließen neu laufen soll)
  const closeRef = useRef(close);
  closeRef.current = close;

  const open = !!tx;
  useEffect(() => {
    if (!open) return;
    // Fokus ins Panel, beim Schließen zurück zur Zeile; Tab bleibt im Panel
    const previous = document.activeElement as HTMLElement | null;
    panelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (dialogOpen.current) return;
      if (e.key === 'Escape') closeRef.current();
      if (e.key === 'Tab' && panelRef.current) {
        const focusables = panelRef.current.querySelectorAll<HTMLElement>('button, input, textarea, select, a[href], [tabindex]:not([tabindex="-1"])');
        if (!focusables.length) return;
        const first = focusables[0], last = focusables[focusables.length - 1];
        if (e.shiftKey && (document.activeElement === first || document.activeElement === panelRef.current)) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
        else if (!panelRef.current.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onKey); previous?.focus?.(); };
  }, [open]);

  if (!tx) return null;
  const isTransfer = !!Number(tx.is_transfer);
  const locked = !!Number(tx.category_locked);
  const outgoing = tx.direction !== 'credit';
  const counter = accounts.find(a => a.id === tx.transfer_account_id);
  const ownZone = zoneOf(accounts.find(a => a.id === tx.account_id)?.account_type);
  /** Was die Umbuchung bedeutet, aus den Zonen beider Konten */
  const meaning = (() => {
    if (!counter) return 'Ohne Gegenkonto zählt die Umbuchung nirgends mit. Keine Umbuchung? Dann Häkchen raus.';
    const other = zoneOf(counter.account_type);
    if (ownZone === other) return `Beide Konten gehören zu „${ZONE_LABELS[other]}“: neutral.`;
    const [from, to] = outgoing ? [ownZone, other] : [other, ownZone];
    if (to === 'rental') return 'Zuschuss zur Vermietung: weder Ausgabe noch Sparen.';
    if (from === 'rental') return 'Geld aus der Vermietung zurück: mindert den Zuschuss.';
    if (from === 'checking') return to === 'investment' ? 'Zählt als Sparen (Anlage).' : 'Zählt als Sparen (Rücklage).';
    if (to === 'checking') return 'Entnahme aus dem Ersparten: mindert das Gesparte im Zeitraum.';
    return 'Umschichtung zwischen Rücklage und Anlage: das Gesparte bleibt gleich.';
  })();

  const rows: [string, React.ReactNode][] = [
    ['Buchungstag', fmtDate(tx.bu_date)],
    ['Wertstellung', fmtDate(tx.value_date)],
    ['Konto', tx.account_name || tx.bank_name],
    ['Buchungsart', tx.type],
    ['IBAN des Empfängers', tx.counterparty_iban && <span className="font-mono text-[12px]">{tx.counterparty_iban}</span>],
    ['Gläubiger-ID', tx.creditor_id],
    ['Mandatsreferenz', tx.mandate_reference],
    ['Saldo danach', tx.balance_after != null ? formatEUR(tx.balance_after) : null],
  ];

  const save = (data: Parameters<typeof update.mutate>[0], msg: string) =>
    update.mutate(data, { onSuccess: () => toast(msg), onError: (e) => toast((e as Error).message, 'error') });

  return (
    <div className="fixed inset-0 z-50 flex justify-end max-sm:items-end" role="dialog" aria-modal="true" aria-label="Buchungsdetails">
      {newAccount && (
        <NewAccountDialog
          preset={{ name: tx.counterparty || '', iban: tx.counterparty_iban, matchName: tx.counterparty_iban ? '' : tx.counterparty }}
          onClose={() => setNewAccount(false)}
        />
      )}
      <div className="absolute inset-0 bg-black/45 animate-fade-in" onClick={close} />
      <div ref={panelRef} tabIndex={-1} className="relative w-full sm:max-w-md sm:h-full max-sm:max-h-[90dvh] max-sm:rounded-t-3xl max-sm:pb-[env(safe-area-inset-bottom)] bg-surface sm:border-l border-border overflow-y-auto max-sm:animate-sheet-up sm:animate-slide-in outline-hidden">
        <div className="sm:hidden w-10 h-1 rounded-full bg-border-2 mx-auto mt-2.5" aria-hidden="true" />
        <div className="px-6 py-5 border-b border-border flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="font-heading font-semibold text-[16px] text-text break-words">{tx.counterparty || '–'}</div>
            <div className={`num text-[26px] font-semibold tracking-tight mt-1 ${tx.direction === 'credit' ? 'text-good' : 'text-text'}`}>
              {formatEUR(tx.direction === 'credit' ? tx.amount : -(tx.amount ?? 0), { sign: true })}
            </div>
          </div>
          <button onClick={close} className="p-1.5 rounded-lg text-text-3 hover:text-text hover:bg-surface-2" aria-label="Schließen"><X size={18} /></button>
        </div>

        <div className="px-6 py-4 space-y-5">
          {!isTransfer && <section>
            <SectionLabel className="mb-2">Kategorie</SectionLabel>
            <div className="flex items-center gap-2">
              <CategoryTag transaction={tx} />
              <SourceIcon tx={tx} />
              <span className="text-[12px] text-text-3">
                {tx.category_source === 'ai' && locked ? 'Von der KI, von dir übernommen' : CATEGORY_SOURCE_LABELS[tx.category_source ?? 'none']}
              </span>
            </div>
            <button
              onClick={() => save({ id: tx.id, category_locked: !locked }, locked ? 'Kategorie wieder freigegeben' : 'Kategorie festgeschrieben')}
              className="mt-2 inline-flex items-center gap-1.5 text-[12px] text-text-3 hover:text-text-2"
            >
              {locked ? <Unlock size={12} /> : <Lock size={12} />}
              {locked ? 'Freigeben: Regeln und KI dürfen wieder ändern' : 'Festschreiben: Regeln und KI ändern nichts mehr'}
            </button>
          </section>}

          {(tx.description || tx.purpose) && (
            <section>
              <SectionLabel className="mb-1">Verwendungszweck</SectionLabel>
              <div className="text-[13px] text-text-2 whitespace-pre-wrap break-words">{tx.purpose || tx.description}</div>
            </section>
          )}

          <section>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[13px]">
              {rows.filter(([, v]) => v).map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="text-text-3">{k}</dt>
                  <dd className="text-text-2 break-words">{v}</dd>
                </div>
              ))}
            </dl>
          </section>

          <section>
            <label className="flex items-center justify-between gap-3 py-2 cursor-pointer">
              <span className="flex items-center gap-2 text-[13px] text-text-2">
                <ArrowLeftRight size={14} className="text-exp-blue" />
                Umbuchung zwischen eigenen Konten
              </span>
              <input
                type="checkbox"
                checked={isTransfer}
                onChange={(e) => save({ id: tx.id, is_transfer: e.target.checked }, e.target.checked ? 'Als Umbuchung markiert' : 'Keine Umbuchung mehr')}
                className="accent-accent"
              />
            </label>
            <div className="mt-1">
              <SectionLabel className="mb-1.5">{outgoing ? 'Geht an eigenes Konto' : 'Kommt von eigenem Konto'}</SectionLabel>
              <select
                value={tx.transfer_account_id ?? ''}
                onChange={(e) => e.target.value
                  ? save({ id: tx.id, transfer_account_id: Number(e.target.value) }, 'Gegenkonto gesetzt')
                  : save({ id: tx.id, transfer_account_id: null }, 'Gegenkonto entfernt')}
                className={`${inputCls} cursor-pointer`}
              >
                <option value="">{isTransfer ? 'Gegenkonto unbekannt' : 'Kein eigenes Konto'}</option>
                {accounts.filter(a => a.id !== tx.account_id).map(a => (
                  <option key={a.id} value={a.id}>{a.name} ({TYPE_LABELS[a.account_type] || a.account_type})</option>
                ))}
              </select>
              {!counter && (
                <button onClick={() => setNewAccount(true)} className="mt-2 inline-flex items-center gap-1.5 text-[12px] text-accent hover:underline">
                  <Plus size={12} /> „{tx.counterparty || 'Empfänger'}“ als eigenes Konto anlegen
                </button>
              )}
            </div>
            <div className="text-[11px] text-text-3 mt-2">
              {isTransfer ? meaning : 'Umbuchungen zählen weder als Einnahme noch als Ausgabe.'}
            </div>
          </section>

          <section>
            <SectionLabel className="mb-1.5">Notiz</SectionLabel>
            <textarea
              value={note}
              onChange={(e) => { setNote(e.target.value); noteRef.current.value = e.target.value; }}
              onBlur={flushNote}
              rows={3}
              placeholder="z. B. „Geschenk für Oma“, „wird erstattet“…"
              className={inputCls}
            />
          </section>

          {tx.counterparty && onFilterCounterparty && (
            <button
              onClick={() => { onFilterCounterparty(tx.counterparty!); close(); }}
              className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-border-2 text-[13px] text-text-2 hover:bg-surface-2"
            >
              <Filter size={14} /> Alle Buchungen von „{tx.counterparty}“
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
