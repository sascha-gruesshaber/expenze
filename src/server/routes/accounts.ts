import { Router } from 'express';
import { prisma } from '../prisma.js';
import { ZONES, accountStates, detectTransfers, parseMatchRules, serializeMatchRules, unlinkAccount } from '../flows.js';
import { HttpError, isIban, normIban, nowIso } from '../util.js';
import { idParam } from './http.js';

const router = Router();
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function checkZone(account_type: unknown) {
  if (account_type !== undefined && !ZONES.includes(account_type as any)) throw new HttpError(400, 'Unbekannter Kontotyp');
}

/** Stichtagswert aus dem Body: beide Felder zusammen oder beide leer. */
function anchorFromBody(body: any): { anchor_balance: number | null; anchor_date: string | null } | undefined {
  if (body.anchor_balance === undefined && body.anchor_date === undefined) return undefined;
  const empty = (v: unknown) => v === null || v === undefined || v === '';
  if (empty(body.anchor_balance) && empty(body.anchor_date)) return { anchor_balance: null, anchor_date: null };
  const balance = Number(body.anchor_balance);
  if (empty(body.anchor_balance) || !Number.isFinite(balance)) throw new HttpError(400, 'Kontostand zum Stichtag fehlt');
  if (!ISO_DATE.test(String(body.anchor_date || ''))) throw new HttpError(400, 'Stichtag bitte als Datum angeben');
  return { anchor_balance: balance, anchor_date: String(body.anchor_date) };
}

/**
 * IBAN ohne Leerzeichen und groß, und nicht doppelt: Zwei Konten mit derselben IBAN machen die Zuordnung
 * von Umbuchungen und Importen zufällig.
 */
async function uniqueIban(iban: unknown, userId: string, exceptId?: number, previous?: string | null): Promise<string | null> {
  const clean = normIban(String(iban || '')) || null;
  if (!clean) return null;
  // Was schon so gespeichert ist (aus einem Import), bleibt speicherbar; neue Eingaben müssen eine IBAN sein
  if (clean !== normIban(previous || '') && !isIban(clean)) throw new HttpError(400, `„${clean}“ ist keine gültige IBAN. Bitte prüf die Eingabe.`);
  const others = await prisma.bankAccount.findMany({
    where: { userId, iban: { not: null }, ...(exceptId ? { id: { not: exceptId } } : {}) },
    select: { name: true, iban: true },
  });
  const taken = others.find(a => normIban(a.iban!) === clean);
  if (taken) throw new HttpError(409, `Diese IBAN gehört schon zum Konto „${taken.name}“`);
  return clean;
}

/** IBANs der Erkennung: Ein Tippfehler träfe nie eine Buchung, also gleich melden. */
function checkMatchIbans(match_rules: unknown, previous?: string | null) {
  const known = new Set(parseMatchRules(previous).ibans.map(normIban));
  const ibans = (match_rules as { ibans?: unknown } | null)?.ibans;
  for (const raw of Array.isArray(ibans) ? ibans : []) {
    const clean = normIban(String(raw));
    if (clean && !known.has(clean) && !isIban(clean)) throw new HttpError(400, `„${clean}“ ist keine gültige IBAN. Bitte prüf die Eingabe.`);
  }
}

router.get('/accounts', async (req, res) => {
  const accounts = await prisma.bankAccount.findMany({
    where: { userId: req.userId },
    include: { _count: { select: { transactions: true } } },
    orderBy: { created_at: 'desc' },
  });
  const states = await accountStates(req.userId);
  res.json(accounts.map(a => ({
    ...a,
    match_rules: parseMatchRules(a.match_rules),
    transaction_count: a._count.transactions,
    ...states.get(a.id),
    _count: undefined,
  })));
});

// Konto ohne Auszüge anlegen: Bewegungen ergeben sich aus den Gegenbuchungen der anderen Konten
router.post('/accounts', async (req, res) => {
  const userId = req.userId;
  const { name, bank, account_type, iban, match_rules } = req.body || {};
  if (!String(name || '').trim()) throw new HttpError(400, 'Name fehlt');
  checkZone(account_type);
  const anchor = anchorFromBody(req.body || {});
  checkMatchIbans(match_rules);
  const account = await prisma.bankAccount.create({
    data: {
      name: String(name).trim(),
      bank: String(bank || '').trim() || 'Ohne Bank',
      account_type: account_type || 'savings',
      iban: await uniqueIban(iban, userId),
      is_virtual: true,
      match_rules: serializeMatchRules(match_rules),
      ...(anchor || {}),
      created_at: nowIso(),
      userId,
    },
  });
  const linked = await detectTransfers(userId, account.id);
  res.json({ ...account, match_rules: parseMatchRules(account.match_rules), linked });
});

router.patch('/accounts/:id', async (req, res) => {
  const userId = req.userId;
  const id = idParam(req);
  const existing = await prisma.bankAccount.findFirst({ where: { id, userId } });
  if (!existing) throw new HttpError(404, 'Konto nicht gefunden');

  const { name, account_type, bank, is_active, iban, account_number, bic, holder, currency, notes, match_rules } = req.body || {};
  const data: any = {};
  if (name !== undefined) {
    if (!String(name ?? '').trim()) throw new HttpError(400, 'Name fehlt');
    data.name = String(name).trim();
  }
  checkZone(account_type);
  if (account_type !== undefined) data.account_type = account_type;
  if (bank !== undefined) data.bank = bank;
  if (is_active !== undefined) data.is_active = is_active;
  if (iban !== undefined) data.iban = await uniqueIban(iban, userId, id, existing.iban);
  if (account_number !== undefined) data.account_number = account_number || null;
  if (bic !== undefined) data.bic = bic || null;
  if (holder !== undefined) data.holder = holder || null;
  if (currency !== undefined) data.currency = currency;
  if (notes !== undefined) data.notes = notes || null;
  if (match_rules !== undefined) {
    checkMatchIbans(match_rules, existing.match_rules);
    data.match_rules = serializeMatchRules(match_rules);
  }
  Object.assign(data, anchorFromBody(req.body || {}) || {});

  const account = await prisma.bankAccount.update({ where: { id }, data });
  // Geänderte IBAN oder Erkennungsregeln: automatische Verknüpfungen neu bestimmen
  if (account.iban !== existing.iban || account.match_rules !== existing.match_rules) {
    await unlinkAccount(id);
    await detectTransfers(userId, id);
  }
  res.json({ ...account, match_rules: parseMatchRules(account.match_rules) });
});

router.delete('/accounts/:id', async (req, res) => {
  const id = idParam(req);
  const existing = await prisma.bankAccount.findFirst({ where: { id, userId: req.userId } });
  if (!existing) throw new HttpError(404, 'Konto nicht gefunden');
  // Buchungen anderer Konten, die hierher zeigten, bleiben Umbuchungen, aber ohne Gegenkonto
  await unlinkAccount(id, true);
  await prisma.$transaction([
    prisma.transaction.deleteMany({ where: { account_id: id } }),
    prisma.bankAccount.delete({ where: { id } }),
  ]);
  await detectTransfers(req.userId);
  res.json({ success: true });
});

// ── Kontogruppen ────────────────────────────────────────────────────

router.get('/account-groups', async (req, res) => {
  const groups = await prisma.accountGroup.findMany({
    where: { userId: req.userId },
    include: { accounts: true },
    orderBy: { name: 'asc' },
  });
  const allAccountIds = groups.flatMap(g => g.accounts.map(a => a.id));
  const txCounts: Record<number, number> = {};
  if (allAccountIds.length > 0) {
    const rows: any[] = await prisma.$queryRawUnsafe(
      `SELECT account_id, COUNT(*) as count FROM transactions WHERE account_id IN (${allAccountIds.map(() => '?').join(',')}) GROUP BY account_id`,
      ...allAccountIds,
    );
    for (const r of rows) txCounts[Number(r.account_id)] = Number(r.count);
  }
  res.json(groups.map(g => ({
    id: g.id,
    name: g.name,
    account_type: g.account_type,
    is_active: g.is_active,
    accounts: g.accounts.map(a => ({
      id: a.id,
      name: a.name,
      bank: a.bank,
      iban: a.iban,
      account_type: a.account_type,
      transaction_count: txCounts[a.id] || 0,
    })),
    transaction_count: g.accounts.reduce((sum, a) => sum + (txCounts[a.id] || 0), 0),
  })));
});

router.post('/account-groups', async (req, res) => {
  const userId = req.userId;
  const { name, accountIds, account_type } = req.body || {};
  if (!name) throw new HttpError(400, 'Name fehlt');
  if (account_type) checkZone(account_type);
  const group = await prisma.accountGroup.create({ data: { name, userId, ...(account_type ? { account_type } : {}) } });
  if (accountIds?.length) {
    await prisma.bankAccount.updateMany({
      where: { id: { in: accountIds }, userId },
      data: { group_id: group.id, is_active: group.is_active, ...(group.account_type ? { account_type: group.account_type } : {}) },
    });
  }
  res.json(group);
});

router.patch('/account-groups/:id', async (req, res) => {
  const id = idParam(req);
  const { name, account_type, is_active } = req.body || {};
  const group = await prisma.accountGroup.findFirst({ where: { id, userId: req.userId } });
  if (!group) throw new HttpError(404, 'Gruppe nicht gefunden');
  checkZone(account_type);

  const data: any = {};
  if (name !== undefined) data.name = name;
  if (account_type !== undefined) data.account_type = account_type;
  if (is_active !== undefined) data.is_active = is_active;
  const updated = await prisma.accountGroup.update({ where: { id }, data });

  // Typ und „aktiv“ gelten für alle Konten der Gruppe
  if (account_type !== undefined || is_active !== undefined) {
    const memberData: any = {};
    if (account_type !== undefined) memberData.account_type = account_type;
    if (is_active !== undefined) memberData.is_active = is_active;
    await prisma.bankAccount.updateMany({ where: { group_id: id }, data: memberData });
  }
  res.json(updated);
});

router.delete('/account-groups/:id', async (req, res) => {
  const id = idParam(req);
  const group = await prisma.accountGroup.findFirst({ where: { id, userId: req.userId } });
  if (!group) throw new HttpError(404, 'Gruppe nicht gefunden');
  await prisma.bankAccount.updateMany({ where: { group_id: id }, data: { group_id: null } });
  await prisma.accountGroup.delete({ where: { id } });
  res.json({ success: true });
});

router.post('/account-groups/:id/accounts', async (req, res) => {
  const id = idParam(req);
  const { accountIds } = req.body || {};
  if (!accountIds?.length) throw new HttpError(400, 'Keine Konten ausgewählt');
  const group = await prisma.accountGroup.findFirst({ where: { id, userId: req.userId } });
  if (!group) throw new HttpError(404, 'Gruppe nicht gefunden');
  await prisma.bankAccount.updateMany({
    where: { id: { in: accountIds }, userId: req.userId },
    data: { group_id: id, account_type: group.account_type, is_active: group.is_active },
  });
  res.json({ success: true });
});

router.delete('/account-groups/:id/accounts/:accountId', async (req, res) => {
  const groupId = idParam(req);
  const accountId = idParam(req, 'accountId');
  const account = await prisma.bankAccount.findFirst({ where: { id: accountId, group_id: groupId, userId: req.userId } });
  if (!account) throw new HttpError(404, 'Konto nicht in Gruppe gefunden');
  await prisma.bankAccount.update({ where: { id: accountId }, data: { group_id: null } });
  res.json({ success: true });
});

export default router;
