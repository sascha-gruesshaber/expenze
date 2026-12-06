import { Router } from 'express';
import { prisma } from '../prisma.js';
import type { BankTemplateConfig } from '../parsers/types.js';
import { invalidateTemplateCache } from '../parsers/registry.js';
import { parseWithTemplate } from '../parsers/templateParser.js';
import { HttpError, nowIso } from '../util.js';

const router = Router();
const NOT_FOUND = 'Vorlage nicht gefunden';

router.get('/bank-templates', async (req, res) => {
  const userId = req.userId;
  const templates = await prisma.bankTemplate.findMany({ where: { OR: [{ userId }, { is_builtin: true }] } });
  const accounts = await prisma.bankAccount.findMany({
    where: { userId },
    select: { id: true, bank: true, name: true, _count: { select: { transactions: true } } },
  });
  res.json(templates.map(t => {
    // Konten über den Banknamen zuordnen (KI-Vorlagen heißen „Bankname (KI-generiert)“)
    const bankName = t.name.replace(/\s*\(KI-generiert\)$/, '').trim();
    const matchedAccounts = accounts
      .filter(a => a.bank === bankName || a.bank === t.name || a.name.includes(bankName))
      .map(a => ({ name: a.name, bank: a.bank, txCount: a._count.transactions }));
    const txCount = matchedAccounts.reduce((sum, a) => sum + a.txCount, 0);
    return { ...t, config: JSON.parse(t.config), matchedAccounts, txCount };
  }));
});

router.get('/bank-templates/:id', async (req, res) => {
  const template = await prisma.bankTemplate.findFirst({ where: { id: req.params.id as string, OR: [{ userId: req.userId }, { is_builtin: true }] } });
  if (!template) throw new HttpError(404, NOT_FOUND);
  res.json({ ...template, config: JSON.parse(template.config) });
});

router.post('/bank-templates', async (req, res) => {
  const { name, config, is_ai_generated } = req.body || {};
  let id = String(req.body?.id || '').trim();
  if (!id || !String(name || '').trim() || !config || typeof config !== 'object') throw new HttpError(400, 'Name, Kennung oder Einstellungen fehlen');
  if (!/^[\w.-]{1,80}$/.test(id) || String(name).length > 120) throw new HttpError(400, 'Ungültige Kennung oder zu langer Name');
  // Kennungen gelten über alle Nutzer: Eine vergebene bekommt einen eigenen Zusatz, statt zu scheitern
  if (await prisma.bankTemplate.findUnique({ where: { id }, select: { id: true } })) id = `${id.slice(0, 70)}-${Date.now().toString(36)}`;
  const template = await prisma.bankTemplate.create({
    data: {
      id,
      name: String(name).trim(),
      config: JSON.stringify(config),
      is_builtin: false,
      is_ai_generated: is_ai_generated || false,
      enabled: true,
      created_at: nowIso(),
      updated_at: nowIso(),
      userId: req.userId,
    },
  });
  invalidateTemplateCache();
  res.json({ ...template, config: JSON.parse(template.config) });
});

router.patch('/bank-templates/:id', async (req, res) => {
  const id = req.params.id as string;
  // Eingebaute Vorlagen gelten für alle Nutzer und sind nicht änderbar
  const existing = await prisma.bankTemplate.findFirst({ where: { id, userId: req.userId, is_builtin: false } });
  if (!existing) throw new HttpError(404, NOT_FOUND);
  const { name, config } = req.body || {};
  const data: any = { updated_at: nowIso() };
  if (name !== undefined) {
    if (!String(name).trim() || String(name).length > 120) throw new HttpError(400, 'Name fehlt oder ist zu lang');
    data.name = String(name).trim();
  }
  if (config !== undefined) {
    if (!config || typeof config !== 'object') throw new HttpError(400, 'Ungültige Einstellungen');
    data.config = JSON.stringify(config);
  }
  const template = await prisma.bankTemplate.update({ where: { id }, data });
  invalidateTemplateCache();
  res.json({ ...template, config: JSON.parse(template.config) });
});

router.delete('/bank-templates/:id', async (req, res) => {
  const id = req.params.id as string;
  const template = await prisma.bankTemplate.findFirst({ where: { id, userId: req.userId } });
  if (!template) throw new HttpError(404, NOT_FOUND);
  if (template.is_builtin) throw new HttpError(400, 'Eingebaute Formate lassen sich nicht löschen');
  await prisma.bankTemplate.delete({ where: { id } });
  invalidateTemplateCache();
  res.json({ success: true });
});

/** Vorlage an eingefügten CSV-Zeilen ausprobieren. */
router.post('/bank-templates/test', async (req, res) => {
  const { config, csvText, bankName } = req.body || {};
  if (!config) throw new HttpError(400, 'Einstellungen fehlen');
  if (!csvText) throw new HttpError(400, 'Füg zuerst ein paar CSV-Zeilen ein');
  let transactions;
  try {
    transactions = parseWithTemplate(config as BankTemplateConfig, bankName || 'Test', csvText, 'test.csv');
  } catch (e: any) {
    throw new HttpError(400, e.message);
  }
  res.json({ transactions: transactions.slice(0, 20), total: transactions.length });
});

export default router;
