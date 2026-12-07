import { useState } from 'react';
import { useUpdateAccount, useAddAccountsToGroup, useRemoveAccountFromGroup, type Account, type AccountGroup, type AccountInput } from '../../api/hooks';
import { TYPE_OPTIONS, ZONE_MEANING, zoneOf, parseAmount } from '../../lib/zones';
import { formatNum } from '../../lib/format';
import { BankLogo } from '../BankLogo';
import { Modal, ModalBody, ModalFooter, ModalHeader } from '../ui/Modal';
import { Field, FieldHint, FieldInput, FieldSelect, FieldTextarea, splitList } from '../ui/Field';
import { SectionLabel } from '../ui/Card';
import { Button } from '../ui/Button';
import { BalanceHint } from './cardParts';

const CURRENCY_OPTIONS = [
  { value: 'EUR', label: 'EUR – Euro' },
  { value: 'USD', label: 'USD – US-Dollar' },
  { value: 'GBP', label: 'GBP – Britisches Pfund' },
  { value: 'CHF', label: 'CHF – Schweizer Franken' },
  { value: 'PLN', label: 'PLN – Polnischer Złoty' },
  { value: 'CZK', label: 'CZK – Tschechische Krone' },
  { value: 'DKK', label: 'DKK – Dänische Krone' },
  { value: 'SEK', label: 'SEK – Schwedische Krone' },
  { value: 'NOK', label: 'NOK – Norwegische Krone' },
  { value: 'JPY', label: 'JPY – Japanischer Yen' },
];

function initialForm(a: Account) {
  return {
    name: a.name,
    bank: a.bank,
    account_type: a.account_type,
    group: a.group_id ? String(a.group_id) : '',
    iban: a.iban || '',
    account_number: a.account_number || '',
    bic: a.bic || '',
    holder: a.holder || '',
    currency: a.currency || 'EUR',
    notes: a.notes || '',
    match_names: a.match_rules.names.join(', '),
    match_ibans: a.match_rules.ibans.join(', '),
    anchor_balance: a.anchor_balance == null ? '' : formatNum(a.anchor_balance, 2),
    anchor_date: a.anchor_date || '',
  };
}
type Form = ReturnType<typeof initialForm>;

export function AccountEditDialog({ account, groups, onClose }: { account: Account; groups: AccountGroup[]; onClose: () => void }) {
  const updateAccount = useUpdateAccount();
  const addToGroup = useAddAccountsToGroup();
  const removeFromGroup = useRemoveAccountFromGroup();
  const [initial] = useState(() => initialForm(account));
  const [form, setForm] = useState(initial);
  const set = <K extends keyof Form>(k: K) => (v: Form[K]) => setForm(f => ({ ...f, [k]: v }));

  const changed = (Object.keys(form) as (keyof Form)[]).filter(k => form[k] !== initial[k]);
  const has = (...keys: (keyof Form)[]) => keys.some(k => changed.includes(k));
  const anchorAmount = parseAmount(form.anchor_balance);
  const anchorOk = (!form.anchor_balance.trim() && !form.anchor_date) || (!isNaN(anchorAmount) && !!form.anchor_date);

  const [saving, setSaving] = useState(false);

  // Nacheinander speichern und erst nach Erfolg schließen; Fehler meldet die Mutation, der Dialog bleibt offen
  const handleSave = async () => {
    const data: { id: number } & AccountInput = { id: account.id };
    for (const k of ['name', 'bank', 'account_type', 'iban', 'account_number', 'bic', 'holder', 'currency', 'notes'] as const) {
      if (has(k)) data[k] = form[k].trim();
    }
    if (has('match_names', 'match_ibans')) data.match_rules = { names: splitList(form.match_names), ibans: splitList(form.match_ibans) };
    if (has('anchor_balance', 'anchor_date')) {
      const set = !!form.anchor_balance.trim();
      data.anchor_balance = set ? anchorAmount : null;
      data.anchor_date = set ? form.anchor_date : null;
    }
    setSaving(true);
    try {
      if (Object.keys(data).length > 1) await updateAccount.mutateAsync(data);
      if (has('group')) {
        if (form.group) await addToGroup.mutateAsync({ groupId: Number(form.group), accountIds: [account.id] });
        else if (account.group_id) await removeFromGroup.mutateAsync({ groupId: account.group_id, accountId: account.id });
      }
      onClose();
    } catch { /* Fehler meldet die Mutation */ } finally { setSaving(false); }
  };

  return (
    <Modal onClose={onClose}>
      <ModalHeader title={<span className="flex items-center gap-3"><BankLogo bank={form.bank || account.bank} size={28} />{account.name}</span>} onClose={onClose} />
      <ModalBody className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Kontoname"><FieldInput value={form.name} onChange={set('name')} placeholder="z. B. Girokonto" /></Field>
          <Field label="Bank"><FieldInput value={form.bank} onChange={set('bank')} placeholder="z. B. Sparkasse" /></Field>
          <Field label="Kontotyp"><FieldSelect value={form.account_type} onChange={set('account_type')} options={TYPE_OPTIONS} /></Field>
          <Field label="Kontogruppe">
            <FieldSelect
              value={form.group}
              onChange={set('group')}
              options={[{ value: '', label: 'Keine Gruppe' }, ...groups.map(g => ({ value: String(g.id), label: g.name }))]}
            />
          </Field>
        </div>
        <FieldHint>{ZONE_MEANING[zoneOf(form.account_type)]}</FieldHint>

        {/* Nur Konten ohne Auszüge brauchen einen Stand, sonst kommt er aus den Auszügen */}
        {account.is_virtual && (
          <div className="pt-3 border-t border-border">
            <SectionLabel>Kontostand</SectionLabel>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field label="Stand in €"><FieldInput value={form.anchor_balance} onChange={set('anchor_balance')} placeholder="z. B. 12.500,00" /></Field>
              <Field label="am (Tagesende)"><FieldInput value={form.anchor_date} onChange={set('anchor_date')} type="date" /></Field>
            </div>
            <FieldHint><BalanceHint accountType={form.account_type} /></FieldHint>
            {!anchorOk && <div className="text-[12px] text-exp-red mt-1">Bitte Stand und Datum zusammen angeben.</div>}
          </div>
        )}

        <div className="pt-3 border-t border-border space-y-3">
          <SectionLabel>Bankverbindung</SectionLabel>
          <Field label="IBAN"><FieldInput value={form.iban} onChange={set('iban')} placeholder="DE00 0000 0000 0000 0000 00" /></Field>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="BIC"><FieldInput value={form.bic} onChange={set('bic')} placeholder="COBADEFFXXX" /></Field>
            <Field label="Kontonummer"><FieldInput value={form.account_number} onChange={set('account_number')} placeholder="0532013000" /></Field>
          </div>
        </div>

        <div className="pt-3 border-t border-border space-y-3">
          <SectionLabel>Erkennung in Buchungen anderer Konten</SectionLabel>
          <Field label="Weitere IBANs" hint="Mit Komma getrennt. Die IBAN entscheidet: Nennt eine Buchung eine andere, gehört sie nicht zu diesem Konto.">
            <FieldInput value={form.match_ibans} onChange={set('match_ibans')} />
          </Field>
          <Field label="Name des Empfängers (wenn die IBAN fehlt)" hint="Gilt nur für Buchungen ohne IBAN. Mehrere Namen mit Komma trennen.">
            <FieldInput value={form.match_names} onChange={set('match_names')} placeholder="z. B. Trade Republic Bank GmbH" />
          </Field>
        </div>

        <div className="pt-3 border-t border-border space-y-3">
          <SectionLabel>Weitere Angaben</SectionLabel>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Kontoinhaber"><FieldInput value={form.holder} onChange={set('holder')} placeholder="Max Mustermann" /></Field>
            <Field label="Währung"><FieldSelect value={form.currency} onChange={set('currency')} options={CURRENCY_OPTIONS} /></Field>
          </div>
          <Field label="Notizen"><FieldTextarea value={form.notes} onChange={set('notes')} placeholder="Notizen zum Konto…" rows={2} /></Field>
        </div>
      </ModalBody>
      <ModalFooter>
        <Button variant="ghost" onClick={onClose}>Abbrechen</Button>
        <Button onClick={handleSave} busy={saving} disabled={!form.name.trim() || !form.bank.trim() || changed.length === 0 || !anchorOk}>Speichern</Button>
      </ModalFooter>
    </Modal>
  );
}
