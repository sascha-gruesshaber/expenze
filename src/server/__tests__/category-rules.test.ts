import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { createTestApp, api, cleanDatabase, seedRule, seedCategory, seedAccount, seedTransaction } from './helpers.js';

beforeAll(async () => { await createTestApp(); });
beforeEach(async () => { await cleanDatabase(); });

describe('GET /api/category-rules', () => {
  it('returns rules with tx_count', async () => {
    await seedCategory('Lebensmittel');
    const account = await seedAccount();
    await seedTransaction(account.id, { category: 'Lebensmittel' });
    await seedRule({ category: 'Lebensmittel', pattern: 'REWE' });

    const res = await api().get('/api/category-rules');
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0].pattern).toBe('REWE');
    expect(res.body[0].tx_count).toBe(1);
  });
});

describe('POST /api/category-rules', () => {
  it('creates a keyword rule', async () => {
    const res = await api()
      .post('/api/category-rules')
      .send({ category: 'Lebensmittel', pattern: 'ALDI', match_type: 'keyword' });

    expect(res.status).toBe(200);
    expect(res.body.pattern).toBe('ALDI');
    expect(res.body.match_type).toBe('keyword');
  });

  it('creates a regex rule', async () => {
    const res = await api()
      .post('/api/category-rules')
      .send({ category: 'Lebensmittel', pattern: 'REWE|LIDL', match_type: 'regex' });

    expect(res.status).toBe(200);
    expect(res.body.match_type).toBe('regex');
  });

  it('rejects invalid regex', async () => {
    const res = await api()
      .post('/api/category-rules')
      .send({ category: 'Test', pattern: '[invalid', match_type: 'regex' });
    expect(res.status).toBe(400);
  });
});

describe('PATCH /api/category-rules/:id', () => {
  it('updates rule pattern', async () => {
    await seedCategory('Lebensmittel');
    const rule = await seedRule({ category: 'Lebensmittel', pattern: 'REWE' });

    const res = await api()
      .patch(`/api/category-rules/${rule.id}`)
      .send({ pattern: 'REWE|EDEKA' });

    expect(res.status).toBe(200);
    expect(res.body.pattern).toBe('REWE|EDEKA');
  });

  it('returns 404 for non-existent rule', async () => {
    const res = await api()
      .patch('/api/category-rules/99999')
      .send({ pattern: 'X' });
    expect(res.status).toBe(404);
  });
});

describe('DELETE /api/category-rules/:id', () => {
  it('deletes a rule', async () => {
    await seedCategory('Lebensmittel');
    const rule = await seedRule({ category: 'Lebensmittel' });

    const res = await api().delete(`/api/category-rules/${rule.id}`);
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    const listRes = await api().get('/api/category-rules');
    expect(listRes.body).toHaveLength(0);
  });
});

describe('Regeln: Prüfung und Standardregeln', () => {
  it('prüft die Regex auch ohne Typangabe und bei geändertem Muster', async () => {
    expect((await api().post('/api/category-rules').send({ category: 'Test', pattern: '(' })).status).toBe(400);
    expect((await api().post('/api/category-rules').send({ category: '', pattern: 'x' })).status).toBe(400);
    // Die Kategorie einer abgelehnten Regel wird nicht angelegt
    expect((await api().get('/api/categories')).body).not.toContain('Test');

    const rule = await seedRule({ category: 'Test', pattern: 'REWE', match_type: 'regex' });
    expect((await api().patch(`/api/category-rules/${rule.id}`).send({ pattern: '(' })).status).toBe(400);
    const keyword = await seedRule({ category: 'Test', pattern: 'A+(', match_type: 'keyword' });
    expect((await api().patch(`/api/category-rules/${keyword.id}`).send({ match_type: 'regex' })).status).toBe(400);
  });

  it('prüft Muster, Typ, Feld und Priorität auch beim Ändern', async () => {
    const rule = await seedRule({ category: 'Test', pattern: 'REWE', match_type: 'keyword' });
    const patch = (body: any) => api().patch(`/api/category-rules/${rule.id}`).send(body);
    expect((await patch({ pattern: '   ' })).status).toBe(400);
    expect((await patch({ category: '' })).status).toBe(400);
    expect((await patch({ match_type: 'quatsch' })).status).toBe(400);
    expect((await patch({ match_field: 'quatsch' })).status).toBe(400);
    expect((await patch({ priority: 'hoch' })).status).toBe(400);
    expect((await patch({ pattern: 'x'.repeat(501) })).status).toBe(400);
    expect((await api().post('/api/category-rules').send({ category: 'Test', pattern: 'x', match_type: 'quatsch' })).status).toBe(400);

    const ok = await patch({ pattern: '  LIDL ', priority: 0, match_type: 'exact' });
    expect(ok.body).toMatchObject({ pattern: 'LIDL', priority: 0, match_type: 'exact', category: 'Test' });
  });

  it('vergleicht „exact“ wörtlich statt als Regex', async () => {
    const { ruleMatches } = await import('../parsers/types.js');
    const rule = { pattern: 'PayPal (Europe)', match_field: 'counterparty', match_type: 'exact' };
    expect(ruleMatches(rule, { description: '', counterparty: 'paypal (europe)' })).toBe(true);
    expect(ruleMatches(rule, { description: '', counterparty: 'PayPal (Europe) S.a.r.l.' })).toBe(false);
  });

  it('legt Standardregeln hinter eigene Regeln, prüft auch den Empfänger und holt Gelöschtes nicht zurück', async () => {
    const { prisma } = await import('../prisma.js');
    const { seedDefaultCategoriesForUser } = await import('../seedCategories.js');
    const { categorizeWithRulesDetailed } = await import('../parsers/types.js');
    await seedDefaultCategoriesForUser('test-user-id');
    await seedRule({ category: 'Reisen', pattern: 'REWE Reisen', match_field: 'both', match_type: 'keyword', priority: 100 });
    const rules = await prisma.categoryRule.findMany({ where: { userId: 'test-user-id' } }) as any[];
    expect(Math.min(...rules.filter(r => r.is_default).map(r => r.priority))).toBeGreaterThan(1000);
    // eigene Regel gewinnt gegen die pauschale Standardregel; Standardregel greift auch nur über den Empfänger
    expect(categorizeWithRulesDetailed('Buchung', 'REWE Reisen GmbH', rules).category).toBe('Reisen');
    expect(categorizeWithRulesDetailed('Kartenzahlung', 'REWE Markt', rules).category).toBe('Lebensmittel');

    // Gelöschte Standardkategorie und -regel bleiben nach einem Neustart weg
    const gone = await prisma.category.findFirstOrThrow({ where: { userId: 'test-user-id', is_default: true, name: { not: 'Sonstiges' } } });
    await prisma.category.delete({ where: { id: gone.id } });
    await prisma.categoryRule.deleteMany({ where: { userId: 'test-user-id', category: gone.name } });
    await seedDefaultCategoriesForUser('test-user-id');
    expect(await prisma.category.count({ where: { userId: 'test-user-id', name: gone.name } })).toBe(0);
    expect(await prisma.categoryRule.count({ where: { userId: 'test-user-id', category: gone.name } })).toBe(0);
  });

  it('schiebt alte Standardregeln einmalig hinter die eigenen', async () => {
    const { prisma } = await import('../prisma.js');
    const { seedDefaultCategoriesForUser } = await import('../seedCategories.js');
    await seedCategory('Lebensmittel');
    const old = await prisma.categoryRule.create({ data: { category: 'Lebensmittel', pattern: 'REWE|LIDL', match_field: 'description', match_type: 'regex', priority: 10, is_default: true, userId: 'test-user-id', created_at: new Date().toISOString() } });
    await seedDefaultCategoriesForUser('test-user-id');
    await seedDefaultCategoriesForUser('test-user-id');
    expect(await prisma.categoryRule.findUniqueOrThrow({ where: { id: old.id } })).toMatchObject({ priority: 1010, match_field: 'both' });
  });
});
