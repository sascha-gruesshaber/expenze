import { Router } from 'express';
import { prisma } from '../prisma.js';
import { invalidateTemplateCache } from '../parsers/registry.js';
import { removeArchiveFiles } from '../archive.js';

const router = Router();

/**
 * Alles, was an den Buchungen hängt, geht in einem Schritt mit: Importe zuerst (ein laufender Import findet
 * seinen Job nicht mehr und verwirft sich selbst), dann Buchungen, KI-Vorschläge und gespeicherte Rückblicke,
 * die sich auf diese Buchungen beziehen.
 */
function transactionResetOps(userId: string) {
  return [
    prisma.importLog.deleteMany({ where: { userId } }),
    // Das Archiv gehört zu den Importen; die Dateien dazu löscht removeArchiveFiles danach
    prisma.document.deleteMany({ where: { userId } }),
    prisma.transaction.deleteMany({ where: { account: { userId } } }),
    prisma.categorySuggestion.deleteMany({ where: { userId } }),
    prisma.setting.deleteMany({ where: { userId, key: { startsWith: 'monthly_review_' } } }),
    prisma.pdfSample.updateMany({ where: { userId, import_id: { not: null } }, data: { import_id: null } }),
  ];
}

function accountResetOps(userId: string) {
  return [
    ...transactionResetOps(userId),
    prisma.bankAccount.deleteMany({ where: { userId } }),
    prisma.accountGroup.deleteMany({ where: { userId } }),
  ];
}

router.post('/reset/transactions', async (req, res) => {
  await prisma.$transaction(transactionResetOps(req.userId));
  await removeArchiveFiles(req.userId);
  res.json({ ok: true });
});

router.post('/reset/accounts', async (req, res) => {
  await prisma.$transaction(accountResetOps(req.userId));
  await removeArchiveFiles(req.userId);
  res.json({ ok: true });
});

router.post('/reset/templates', async (req, res) => {
  await prisma.bankTemplate.deleteMany({ where: { userId: req.userId, is_builtin: false } });
  invalidateTemplateCache();
  res.json({ ok: true });
});

/** Nutzerkonto mit allen Daten löschen; Sitzungen und Passkeys hängen per Cascade am Nutzer. */
router.delete('/account', async (req, res) => {
  const userId = req.userId;
  await prisma.$transaction([
    ...accountResetOps(userId),
    prisma.categoryRule.deleteMany({ where: { userId } }),
    prisma.category.deleteMany({ where: { userId } }),
    prisma.bankTemplate.deleteMany({ where: { userId, is_builtin: false } }),
    prisma.setting.deleteMany({ where: { userId } }),
  ]);
  invalidateTemplateCache();
  await removeArchiveFiles(userId);
  await prisma.user.delete({ where: { id: userId } });
  res.json({ ok: true });
});

export default router;
