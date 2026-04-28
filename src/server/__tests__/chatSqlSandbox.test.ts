import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../prisma.js';
import { executeSandboxSql, validateSandboxSql } from '../chatSqlSandbox.js';
import { cleanDatabase, createTestApp, seedAccount, seedTransaction } from './helpers.js';

beforeAll(async () => {
  await createTestApp();
});

beforeEach(async () => {
  await cleanDatabase();
});

describe('chat SQL sandbox validation', () => {
  it('accepts a read-only query against finance_transactions', () => {
    const sql = validateSandboxSql(
      "SELECT SUM(amount) AS total FROM finance_transactions WHERE direction = 'debit'",
    );

    expect(sql).toContain('finance_transactions');
  });

  it('rejects write operations', () => {
    expect(() => validateSandboxSql("UPDATE finance_transactions SET category = 'Test'")).toThrow(/SELECT/);
  });

  it('rejects multiple statements', () => {
    expect(() => validateSandboxSql('SELECT * FROM finance_transactions; SELECT * FROM finance_transactions')).toThrow(/Statements/);
  });

  it('rejects direct table access', () => {
    expect(() => validateSandboxSql('SELECT amount FROM transactions')).toThrow(/finance_transactions|Tabellenzugriff/);
  });

  it('rejects sensitive fields even on the safe view', () => {
    expect(() => validateSandboxSql('SELECT iban FROM finance_transactions')).toThrow(/nicht erlaubt/);
  });

  it('rejects joins', () => {
    expect(() => validateSandboxSql('SELECT * FROM finance_transactions JOIN categories ON 1=1')).toThrow(/JOIN/);
  });
});

describe('chat SQL sandbox execution', () => {
  it('executes only against the active current user scope', async () => {
    const activeAccount = await seedAccount({ name: 'Aktives Konto' });
    const inactiveAccount = await seedAccount({ name: 'Inaktiv', is_active: false });

    await seedTransaction(activeAccount.id, {
      amount: 50,
      counterparty: 'Amazon',
      description: 'AMAZON MKTPLACE',
      category: 'Shopping',
      direction: 'debit',
    });
    await seedTransaction(activeAccount.id, {
      amount: 10,
      counterparty: 'REWE',
      description: 'REWE MARKT',
      category: 'Lebensmittel',
      direction: 'debit',
    });
    await seedTransaction(inactiveAccount.id, {
      amount: 999,
      counterparty: 'Amazon',
      description: 'Inactive Amazon',
      category: 'Shopping',
      direction: 'debit',
    });

    await prisma.user.upsert({
      where: { id: 'other-user-id' },
      update: {},
      create: {
        id: 'other-user-id',
        name: 'Other User',
        email: 'other@example.com',
        emailVerified: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    const otherAccount = await prisma.bankAccount.create({
      data: {
        name: 'Other Konto',
        bank: 'Other Bank',
        account_type: 'checking',
        is_active: true,
        userId: 'other-user-id',
      },
    });
    await prisma.transaction.create({
      data: {
        account_id: otherAccount.id,
        bu_date: '2025-01-15',
        value_date: '2025-01-15',
        amount: 777,
        direction: 'debit',
        category: 'Shopping',
        description: 'Other Amazon',
        counterparty: 'Amazon',
        hash: `other-${Date.now()}`,
        dedup_key: `other-dedup-${Date.now()}`,
      },
    });

    const result = await executeSandboxSql(
      'test-user-id',
      "SELECT counterparty, SUM(amount) AS total, COUNT(*) AS count FROM finance_transactions WHERE direction = 'debit' GROUP BY counterparty ORDER BY total DESC",
    );

    expect(result.rows).toEqual([
      { counterparty: 'Amazon', total: 50, count: 1 },
      { counterparty: 'REWE', total: 10, count: 1 },
    ]);
  });

  it('exposes only safe columns through SELECT *', async () => {
    const account = await seedAccount({ name: 'Privates Konto', bank: 'Hausbank' });
    await seedTransaction(account.id, {
      amount: 29.99,
      counterparty: 'Mobilfunk GmbH',
      description: 'Handyrechnung April',
      category: 'Telefon',
      counterparty_iban: 'DE11111111111111111111',
    });

    const result = await executeSandboxSql('test-user-id', 'SELECT * FROM finance_transactions LIMIT 1');
    const keys = Object.keys(result.rows[0]);

    expect(keys).toContain('account_name');
    expect(keys).toContain('bank_name');
    expect(keys).not.toContain('iban');
    expect(keys).not.toContain('account_number');
    expect(keys).not.toContain('counterparty_iban');
    expect(keys).not.toContain('source_file');
  });
});
