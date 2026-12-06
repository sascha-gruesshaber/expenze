import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';
import { toNodeHandler } from 'better-auth/node';
import { auth } from './auth.js';
import routes from './routes.js';
import { prisma } from './prisma.js';
import { seedDefaultCategoriesForUser } from './seedCategories.js';
import { startImportWorker } from './importManager.js';
import { resetBusyParsers } from './pdfLearning.js';
import { detectTransfers, migrateTransferCategories, releaseRecategorizedTransfers } from './flows.js';
import { cleanFurnitureTexts, cleanPageBreakTexts } from './cleanup.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const isDev = process.env.NODE_ENV !== 'production';
const PORT = isDev ? 3001 : (process.env.PORT || 3000);

// CORS mit Cookies: in Produktion liefert derselbe Server Oberfläche und API, fremde Seiten brauchen keinen
// Zugriff. Erlaubt sind nur die eigene Adresse und ausdrücklich eingetragene Ursprünge.
const allowedOrigins = [process.env.BETTER_AUTH_URL, ...(process.env.BETTER_AUTH_TRUSTED_ORIGINS || '').split(',')]
  .map(s => (s || '').trim().replace(/\/+$/, ''))
  .filter(Boolean);
app.use(cors({
  origin: isDev ? 'http://localhost:5173' : allowedOrigins,
  credentials: true,
}));

// Better Auth handler — must come BEFORE express.json()
app.all('/api/auth/{*splat}', toNodeHandler(auth));

// Dateien kommen als multipart; JSON braucht nur Platz für Chat-Verläufe und CSV-Proben der Vorlagen
app.use(express.json({ limit: '5mb' }));
app.use('/api', routes);

if (!isDev) {
  const clientDist = path.join(__dirname, '..', '..', 'dist', 'client');
  app.use(express.static(clientDist));
  app.get('/{*path}', (_req, res) => {
    // root statt absolutem Pfad: sonst 404, wenn der Installationspfad einen
    // Punkt-Ordner enthält (send ignoriert dotfiles in jedem Pfadsegment)
    res.sendFile('index.html', { root: clientDist });
  });
}

/** Namen der abgeschafften Umbuchungs- und Sparkategorien (Standard und übliche eigene). */
const RETIRED_CATEGORIES = ['Sparen & Anlage', 'Umbuchung & Übertrag', 'Umbuchung', 'Sparen'];

// ── Data migration: assign orphaned records + seed new users ────────
async function migrateOrphanedData() {
  try {
    // Standardregel „ETF“ traf auch NETFLIX: Wortgrenzen ergänzen (nur unveränderte Standardregeln)
    await prisma.categoryRule.updateMany({
      where: { is_default: true, pattern: 'Aufrundkonto|Aufrundung|Sparrate|Sparen\\s|Depot|ETF' },
      data: { pattern: 'Aufrundkonto|Aufrundung|Sparrate|Sparen\\s|\\bDepot\\b|\\bETF\\b' },
    });

    // Gemini 3.1 Flash Lite: Preview-ID gibt es ohne ZDR-Anbieter, die stabile ID mit – gleiches Modell
    await prisma.setting.updateMany({
      where: { key: 'ai_model', value: 'google/gemini-3.1-flash-lite-preview' },
      data: { value: 'google/gemini-3.1-flash-lite' },
    });

    const cleaned = await cleanPageBreakTexts();
    if (cleaned) console.log(`  Seitenwechsel-Text aus ${cleaned} Buchungen entfernt`);

    const users = await prisma.user.findMany();
    if (users.length === 0) return;

    // If exactly one user exists and orphaned records found, assign to that user
    if (users.length === 1) {
      const userId = users[0].id;
      const orphanedAccounts = await prisma.bankAccount.count({ where: { userId: null } });
      if (orphanedAccounts > 0) {
        console.log(`  Migrating orphaned data to user ${users[0].email}...`);
        await prisma.bankAccount.updateMany({ where: { userId: null }, data: { userId } });
        await prisma.category.updateMany({ where: { userId: null }, data: { userId } });
        await prisma.categoryRule.updateMany({ where: { userId: null }, data: { userId } });
        await prisma.bankTemplate.updateMany({ where: { userId: null, is_builtin: false }, data: { userId } });
        await prisma.setting.updateMany({ where: { userId: null }, data: { userId } });
        await prisma.importLog.updateMany({ where: { userId: null }, data: { userId } });
        console.log(`  Migration complete.`);
      }
    }

    // Seed/backfill default categories + rules for all users
    for (const user of users) {
      await seedDefaultCategoriesForUser(user.id, user.email);
      const furniture = await cleanFurnitureTexts(user.id).catch(e => { console.error('Seitenköpfe bereinigen:', e); return 0; });
      if (furniture) console.log(`  Seitenkopf-Text aus ${furniture} Buchungen entfernt`);
      // Bestand einmalig bereinigen. Nicht bei jedem Start: Nach dem Löschen eines Kontos sind dessen Umbuchungen
      // offen, auch die mit eigener Kategorie – sie sollen offen bleiben und nicht zur Ausgabe werden.
      if (!(await prisma.setting.findFirst({ where: { userId: user.id, key: 'transfers_released_once' } }))) {
        await releaseRecategorizedTransfers(user.id).catch(e => console.error('Umbuchungen freigeben:', e));
        await prisma.setting.create({ data: { userId: user.id, key: 'transfers_released_once', value: new Date().toISOString() } });
      }
      const migrated = await migrateTransferCategories(user.id).catch(e => { console.error('Umstellung Kategorien:', e); return null; });
      // Offene KI-Vorschläge auf die abgeschafften Kategorien würden sie beim Annehmen wieder anlegen.
      // Erst nach der Umstellung, die diese Kategorien entfernt.
      const stillThere = new Set((await prisma.category.findMany({ where: { userId: user.id, name: { in: RETIRED_CATEGORIES } }, select: { name: true } })).map(c => c.name));
      await prisma.categorySuggestion.deleteMany({
        where: { userId: user.id, status: 'pending', suggested_category: { in: [...RETIRED_CATEGORIES.filter(n => !stillThere.has(n)), ...(migrated?.categories ?? [])] } },
      });
      if (migrated) console.log(`  Kategorien ${migrated.categories.join(', ')} aufgelöst: ${migrated.transactions} Buchungen, davon ${migrated.marked} neu als Umbuchung markiert, ${migrated.rules} Regeln entfernt`);
      await detectTransfers(user.id).catch(e => console.error('Transfer-Erkennung:', e));
    }
  } catch (e) {
    console.error('Migration error:', e);
  }
}

app.listen(PORT, () => {
  console.log(`\n  expenze running at http://localhost:${PORT}\n`);
  resetBusyParsers().catch(e => console.error('PDF-Skripte:', e));
  // Erst die Datenumstellungen, dann der Import: Ein fortgesetzter Import soll die neuen Regeln sehen
  migrateOrphanedData().finally(() => startImportWorker().catch(e => console.error('Import-Worker:', e)));
});
