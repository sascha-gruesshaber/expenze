/**
 * Legt einen Demo-Nutzer mit erfundenen Konten und 14 Monaten Buchungen an.
 * Gedacht für die lokale Entwicklung und für Screenshots, nie für echte Daten.
 *
 *   npm run demo                      # Nutzer demo@example.com
 *   DEMO_EMAIL=ich@example.com npm run demo
 *
 * Danach mit dieser Adresse anmelden; der Login-Link steht in der Server-Konsole.
 * Ein erneuter Lauf ersetzt die Demo-Konten des Nutzers.
 */
import 'dotenv/config';
import { randomUUID } from 'crypto';
import { prisma } from '../src/server/prisma.js';
import { seedDefaultCategoriesForUser } from '../src/server/seedCategories.js';
import { detectTransfers, unlinkAccount } from '../src/server/flows.js';
import { categorizeWithRulesDetailed, type DbCategoryRule } from '../src/server/parsers/types.js';
import { computeDedupKey } from '../src/server/importManager.js';

const EMAIL = process.env.DEMO_EMAIL || 'demo@example.com';
const MONTHS = 14;

// Fester Startwert: jeder Lauf erzeugt dieselben Buchungen
let seed = 42;
const rand = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
const between = (min: number, max: number) => Math.round((min + rand() * (max - min)) * 100) / 100;
const pick = <T>(xs: T[]) => xs[Math.floor(rand() * xs.length)];

interface Tx { date: string; amount: number; counterparty: string; description: string; iban?: string }

const pad = (n: number) => String(n).padStart(2, '0');
const day = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(Math.min(d, 28))}`;

function generate(): { checking: Tx[]; savings: Tx[] } {
  const checking: Tx[] = [];
  const savings: Tx[] = [];
  const now = new Date();
  for (let i = MONTHS - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const y = d.getFullYear();
    const m = d.getMonth() + 1;
    const current = i === 0;
    const today = current ? now.getDate() : 28;
    const add = (dd: number, tx: Omit<Tx, 'date'>) => { if (dd <= today) checking.push({ date: day(y, m, dd), ...tx }); };

    add(1, { amount: 3480, counterparty: 'Muster Software GmbH', description: `Gehalt ${pad(m)}/${y}` });
    add(1, { amount: -1150, counterparty: 'Hausverwaltung Beispiel', description: 'Miete inkl. Nebenkosten' });
    add(3, { amount: -89, counterparty: 'Stadtwerke Musterstadt', description: 'Abschlag Strom' });
    add(5, { amount: -34.99, counterparty: 'Telekom Deutschland GmbH', description: 'Mobilfunk Rechnung' });
    add(6, { amount: -13.99, counterparty: 'NETFLIX.COM', description: 'Netflix Abo' });
    add(8, { amount: -11.99, counterparty: 'Spotify AB', description: 'Spotify Premium' });
    add(10, { amount: -54.3, counterparty: 'HUK-COBURG', description: 'Kfz-Versicherung' });
    add(15, { amount: -400, counterparty: 'Demo Nutzer', description: 'Sparrate Tagesgeld', iban: 'DE79000000000000000002' });
    if (m === 12) add(18, { amount: 900, counterparty: 'Muster Software GmbH', description: 'Weihnachtsgeld' });
    if (m === 7) add(12, { amount: -1280, counterparty: 'Ferienhaus Ostsee', description: 'Urlaub Anzahlung' });
    if (m % 3 === 0) add(20, { amount: -between(60, 140), counterparty: 'Apotheke am Markt', description: 'Apotheke' });

    const shops = ['REWE Markt', 'EDEKA Center', 'ALDI SUED', 'LIDL', 'dm-drogerie markt'];
    for (let k = 0; k < 9; k++) {
      add(1 + Math.floor(rand() * 28), { amount: -between(12, 95), counterparty: pick(shops), description: 'Kartenzahlung' });
    }
    for (let k = 0; k < 2; k++) {
      add(1 + Math.floor(rand() * 28), { amount: -between(45, 80), counterparty: pick(['ARAL Tankstelle', 'Shell Station']), description: 'Tanken' });
    }
    for (let k = 0; k < 3; k++) {
      add(1 + Math.floor(rand() * 28), { amount: -between(9, 48), counterparty: pick(['Pizzeria Da Mario', 'Lieferando', 'Café Central']), description: 'Restaurant' });
    }
    if (rand() > 0.4) add(1 + Math.floor(rand() * 28), { amount: -between(20, 160), counterparty: 'Amazon EU S.a.r.l.', description: 'Online-Bestellung' });

    if (15 <= today) savings.push({ date: day(y, m, 15), amount: 400, counterparty: 'Demo Nutzer', description: 'Sparrate Tagesgeld', iban: 'DE09000000000000000001' });
    if (m % 3 === 0 && 28 <= today) savings.push({ date: day(y, m, 28), amount: between(25, 40), counterparty: 'Beispielbank', description: 'Zinsen' });
  }
  const byDate = (a: Tx, b: Tx) => a.date.localeCompare(b.date);
  return { checking: checking.sort(byDate), savings: savings.sort(byDate) };
}

async function main() {
  let user = await prisma.user.findUnique({ where: { email: EMAIL } });
  if (!user) {
    user = await prisma.user.create({
      data: { id: randomUUID(), name: 'Demo', email: EMAIL, emailVerified: true, createdAt: new Date(), updatedAt: new Date() },
    });
  }
  const userId = user.id;
  await seedDefaultCategoriesForUser(userId);

  const old = await prisma.bankAccount.findMany({ where: { userId, bank: 'Beispielbank' }, select: { id: true } });
  for (const a of old) await unlinkAccount(a.id, true);
  await prisma.transaction.deleteMany({ where: { account_id: { in: old.map(a => a.id) } } });
  await prisma.bankAccount.deleteMany({ where: { id: { in: old.map(a => a.id) } } });

  const now = new Date().toISOString();
  const checking = await prisma.bankAccount.create({
    data: { name: 'Girokonto', iban: 'DE09000000000000000001', bank: 'Beispielbank', account_type: 'checking', userId, created_at: now },
  });
  const savings = await prisma.bankAccount.create({
    data: { name: 'Tagesgeld', iban: 'DE79000000000000000002', bank: 'Beispielbank', account_type: 'savings', userId, created_at: now },
  });

  const rules = await prisma.categoryRule.findMany({ where: { userId } }) as unknown as DbCategoryRule[];
  const { checking: girTx, savings: savTx } = generate();
  let balance = 2400;
  let n = 0;
  for (const [account, txs, start] of [[checking, girTx, 2400], [savings, savTx, 8000]] as const) {
    balance = start;
    for (const tx of txs) {
      balance = Math.round((balance + tx.amount) * 100) / 100;
      const direction = tx.amount < 0 ? 'debit' : 'credit';
      const { category, matched } = categorizeWithRulesDetailed(tx.description, tx.counterparty, rules, { counterparty_iban: tx.iban, direction });
      await prisma.transaction.create({
        data: {
          account_id: account.id,
          account_number: account.iban,
          bu_date: tx.date,
          value_date: tx.date,
          description: tx.description,
          counterparty: tx.counterparty,
          counterparty_iban: tx.iban,
          // Wie bei den Parsern: Betrag immer positiv, das Vorzeichen steckt in direction
          amount: Math.abs(tx.amount),
          direction,
          currency: 'EUR',
          balance_after: balance,
          category,
          category_source: matched ? 'rule' : null,
          hash: `demo-${account.id}-${n++}`,
          dedup_key: computeDedupKey({ iban: account.iban, account_number: account.iban!, bu_date: tx.date, amount: Math.abs(tx.amount), direction }),
          source_file: 'demo',
        },
      });
    }
  }
  const transfers = await detectTransfers(userId);
  console.log(`Demo-Daten für ${EMAIL}: ${n} Buchungen, ${transfers} Umbuchungen erkannt.`);
}

main()
  .catch(e => { console.error(e); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
