import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { createTestApp, api, cleanDatabase, seedAccount, seedTransaction, seedCategory, seedRule, USER } from './helpers.js';
import { prisma } from '../prisma.js';

beforeAll(async () => { await createTestApp(); });
beforeEach(async () => { await cleanDatabase(); });

describe('DELETE /api/account', () => {
  it('deletes all user data and the user account', async () => {
    // Seed some data
    const account = await seedAccount();
    await seedTransaction(account.id);
    await seedCategory('Custom Category');
    await seedRule({ category: 'Custom Category', pattern: 'TEST' });

    // Delete account
    const res = await api().delete('/api/account');
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);

    // Verify user is gone
    const user = await prisma.user.findUnique({ where: { id: USER } });
    expect(user).toBeNull();

    // Verify all user data is gone
    const accounts = await prisma.bankAccount.findMany({ where: { userId: USER } });
    expect(accounts).toHaveLength(0);

    const transactions = await prisma.transaction.count();
    expect(transactions).toBe(0);

    const categories = await prisma.category.findMany({ where: { userId: USER } });
    expect(categories).toHaveLength(0);

    const rules = await prisma.categoryRule.findMany({ where: { userId: USER } });
    expect(rules).toHaveLength(0);

    const settings = await prisma.setting.findMany({ where: { userId: USER } });
    expect(settings).toHaveLength(0);

    // Re-create user for other tests
    await prisma.user.create({
      data: {
        id: USER,
        name: 'Test User',
        email: 'test@example.com',
        emailVerified: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
  });
});

describe('POST /api/reset/transactions', () => {
  it('nimmt gespeicherte Rückblicke und KI-Vorschläge mit, andere Einstellungen bleiben', async () => {
    const acc = await seedAccount();
    await seedTransaction(acc.id, {});
    await prisma.setting.createMany({ data: [
      { userId: USER, key: 'monthly_review_2025-01', value: '{}' },
      { userId: USER, key: 'ai_model', value: 'x' },
    ] });
    const res = await api().post('/api/reset/transactions');
    expect(res.status).toBe(200);
    expect(await prisma.transaction.count()).toBe(0);
    const keys = (await prisma.setting.findMany({ where: { userId: USER } })).map(s => s.key);
    expect(keys).toContain('ai_model');
    expect(keys).not.toContain('monthly_review_2025-01');
  });
});
