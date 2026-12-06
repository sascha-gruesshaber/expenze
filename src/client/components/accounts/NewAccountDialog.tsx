import { useState } from 'react';
import { useCreateAccount, type Account } from '../../api/hooks';
import { TYPE_OPTIONS, ZONE_MEANING, zoneOf, parseAmount } from '../../lib/zones';
import { useToast } from '../layout/Toast';
import { Modal, ModalBody, ModalFooter, ModalHeader } from '../ui/Modal';
import { Field, FieldHint, FieldInput, FieldSelect, splitList } from '../ui/Field';
import { SectionLabel } from '../ui/Card';
import { Button } from '../ui/Button';
import { Notice } from '../ui/Notice';
import { BalanceHint } from './cardParts';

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
    <Modal onClose={onClose} size="lg">
      <ModalHeader title="Konto ohne Auszüge anlegen" onClose={onClose}>
        <p className="text-[12px] text-text-3 mt-0.5 leading-snug">
          Für Konten ohne Auszüge, z. B. Tagesgeld oder Depot. Überweisungen dorthin zählen dann als Sparen, nicht als Ausgabe.
        </p>
      </ModalHeader>
      <ModalBody className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Kontoname"><FieldInput value={name} onChange={setName} placeholder="z. B. Tagesgeld" autoFocus /></Field>
          <Field label="Bank (optional)"><FieldInput value={bank} onChange={setBank} placeholder="z. B. ING" /></Field>
        </div>
        <Field label="Kontotyp" hint={ZONE_MEANING[zoneOf(accountType)]}>
          <FieldSelect value={accountType} onChange={setAccountType} options={TYPE_OPTIONS} />
        </Field>

        <div className="pt-3 border-t border-border space-y-3">
          <SectionLabel>Woran erkenne ich das Konto in deinen Buchungen?</SectionLabel>
          <Field label="IBAN"><FieldInput value={iban} onChange={setIban} placeholder="DE00 0000 0000 0000 0000 00" /></Field>
          <Field label="Name des Empfängers (wenn die IBAN fehlt)" hint="Genau so, wie er in den Buchungen steht. Mehrere Namen mit Komma trennen.">
            <FieldInput value={names} onChange={setNames} placeholder="z. B. Trade Republic Bank GmbH" />
          </Field>
        </div>

        <div className="pt-3 border-t border-border">
          <SectionLabel>Kontostand (optional)</SectionLabel>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Stand in €"><FieldInput value={balance} onChange={setBalance} placeholder="z. B. 12.500,00" /></Field>
            <Field label="am (Tagesende)"><FieldInput value={date} onChange={setDate} type="date" /></Field>
          </div>
          <FieldHint><BalanceHint accountType={accountType} /></FieldHint>
          {!anchorOk && <div className="text-[12px] text-exp-red mt-1">Bitte Stand und Datum zusammen angeben.</div>}
        </div>

        {error && <Notice tone="error">{error}</Notice>}
      </ModalBody>
      <ModalFooter>
        <Button variant="ghost" onClick={onClose}>Abbrechen</Button>
        <Button onClick={submit} disabled={!name.trim() || !anchorOk} busy={create.isPending}>Konto anlegen</Button>
      </ModalFooter>
    </Modal>
  );
}
