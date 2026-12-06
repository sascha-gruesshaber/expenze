import { useState } from 'react';
import { Landmark } from 'lucide-react';
import { useCreateAccount, type Account } from '../../api/hooks';
import { TYPE_OPTIONS, ZONE_MEANING, zoneOf, parseAmount } from '../../lib/zones';
import { useToast } from '../layout/Toast';
import { DialogBackdrop, FieldLabel, FieldInput, FieldSelect, FieldHint, splitList } from './dialogParts';

export interface NewAccountPreset {
  name?: string;
  iban?: string | null;
  /** Name des Gegenkontos in den Buchungen, falls keine IBAN vorliegt */
  matchName?: string | null;
  account_type?: string;
}

/**
 * Konto ohne Auszüge anlegen (Tagesgeld, Depot, Mietkonto, …). Es bekommt keine eigenen Buchungen:
 * Überweisungen anderer Konten an seine IBAN bzw. seinen Namen werden ihm zugeordnet.
 */
export function NewAccountDialog({ preset, onClose, onCreated }: {
  preset?: NewAccountPreset;
  onClose: () => void;
  onCreated?: (account: Account) => void;
}) {
  const create = useCreateAccount();
  const { toast } = useToast();
  const [name, setName] = useState(preset?.name || '');
  const [accountType, setAccountType] = useState(preset?.account_type || 'savings');
  const [bank, setBank] = useState('');
  const [iban, setIban] = useState(preset?.iban || '');
  const [names, setNames] = useState(preset?.matchName || '');
  const [balance, setBalance] = useState('');
  const [date, setDate] = useState('');
  const [error, setError] = useState('');

  const amount = parseAmount(balance);
  const anchorOk = (!balance.trim() && !date) || (!isNaN(amount) && !!date);
  const canSave = !!name.trim() && anchorOk && !create.isPending;

  const submit = () => {
    setError('');
    create.mutate({
      name: name.trim(),
      account_type: accountType,
      bank: bank.trim(),
      iban: iban.trim(),
      match_rules: { names: splitList(names) },
      ...(balance.trim() ? { anchor_balance: amount, anchor_date: date } : {}),
    }, {
      onSuccess: (account) => {
        toast(account.linked > 0
          ? `Konto angelegt, ${account.linked} ${account.linked === 1 ? 'Buchung' : 'Buchungen'} zugeordnet`
          : 'Konto angelegt. Noch keine passenden Buchungen gefunden.');
        onCreated?.(account);
        onClose();
      },
      onError: (e) => setError((e as Error).message),
    });
  };

  return (
    <DialogBackdrop onClose={onClose}>
      <div className="px-6 pt-5 pb-3 flex items-center gap-3 border-b border-border">
        <div className="w-9 h-9 rounded-xl bg-accent/8 flex items-center justify-center">
          <Landmark size={18} className="text-accent" />
        </div>
        <div>
          <div className="text-[11px] font-medium text-text-3 uppercase tracking-wide">Konto ohne Auszüge</div>
          <div className="font-heading font-semibold text-[15px] text-text">Neues Konto anlegen</div>
        </div>
      </div>

      <div className="p-6 space-y-4 max-h-[70dvh] overflow-y-auto">
        <div className="text-[12px] text-text-2 leading-snug">
          Für Konten, deren Auszüge du nicht importierst. Überweisungen deiner anderen Konten an dieses Konto
          werden ihm zugeordnet und zählen dann als Geldfluss statt als Ausgabe.
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <FieldLabel>Kontoname</FieldLabel>
            <FieldInput value={name} onChange={setName} placeholder="z. B. Tagesgeld" autoFocus />
          </div>
          <div>
            <FieldLabel>Bank (optional)</FieldLabel>
            <FieldInput value={bank} onChange={setBank} placeholder="z. B. ING" />
          </div>
        </div>

        <div>
          <FieldLabel>Kontotyp</FieldLabel>
          <FieldSelect value={accountType} onChange={setAccountType} options={TYPE_OPTIONS} />
          <FieldHint>{ZONE_MEANING[zoneOf(accountType)]}</FieldHint>
        </div>

        <div className="pt-3 border-t border-border space-y-3">
          <div className="text-[11px] font-semibold text-text-3 uppercase tracking-wide">Woran erkenne ich das Konto in deinen Buchungen?</div>
          <div>
            <FieldLabel>IBAN</FieldLabel>
            <FieldInput value={iban} onChange={setIban} placeholder="DE89 3704 0044 0532 0130 00" />
          </div>
          <div>
            <FieldLabel>Name des Empfängers (wenn die IBAN fehlt)</FieldLabel>
            <FieldInput value={names} onChange={setNames} placeholder="z. B. Trade Republic Bank GmbH" />
            <FieldHint>Genau so, wie er in den Buchungen steht. Mehrere Namen mit Komma trennen.</FieldHint>
          </div>
        </div>

        <div className="pt-3 border-t border-border space-y-3">
          <div className="text-[11px] font-semibold text-text-3 uppercase tracking-wide">Kontostand (optional)</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <FieldLabel>Stand in €</FieldLabel>
              <FieldInput value={balance} onChange={setBalance} placeholder="z. B. 12.500,00" />
            </div>
            <div>
              <FieldLabel>am (Tagesende)</FieldLabel>
              <FieldInput value={date} onChange={setDate} type="date" />
            </div>
          </div>
          <FieldHint>
            Ein bekannter Stand an einem beliebigen Tag genügt, als Startwert oder als heutiger Wert. Der Stand an allen
            anderen Tagen ergibt sich aus den zugeordneten Buchungen davor und danach.
          </FieldHint>
          {!anchorOk && <div className="text-[12px] text-exp-red">Bitte Stand und Datum zusammen angeben.</div>}
        </div>

        {error && <div className="px-3 py-2 rounded-lg bg-red-500/10 border border-red-500/20 text-[12px] text-red-500">{error}</div>}
      </div>

      <div className="px-6 pb-5 pt-3 flex justify-end gap-2 border-t border-border">
        <button onClick={onClose} className="px-4 py-2 rounded-xl text-[13px] font-medium text-text-2 hover:bg-surface-2 transition-colors">
          Abbrechen
        </button>
        <button
          onClick={submit}
          disabled={!canSave}
          className="px-4 py-2 rounded-xl text-[13px] font-medium bg-accent text-white hover:bg-accent/90 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
        >
          {create.isPending ? 'Lege an…' : 'Konto anlegen'}
        </button>
      </div>
    </DialogBackdrop>
  );
}
