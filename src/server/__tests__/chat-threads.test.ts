import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { createTestApp, api, cleanDatabase, USER } from './helpers.js';
import { prisma } from '../prisma.js';

beforeAll(async () => { await createTestApp(); });
beforeEach(async () => { await cleanDatabase(); });

describe('Chat-Verläufe', () => {
  it('lädt einen Verlauf trotz einer unlesbaren Nachricht', async () => {
    const now = new Date().toISOString();
    await prisma.chatThread.create({ data: { id: 't1', userId: USER, title: 'Test', created_at: now, updated_at: now } });
    await prisma.chatMessage.createMany({
      data: [
        { id: 't1:0', thread_id: 't1', position: 0, data: JSON.stringify({ id: 'a', role: 'user' }), created_at: now },
        { id: 't1:1', thread_id: 't1', position: 1, data: '{kaputt', created_at: now },
      ],
    });
    const res = await api().get('/api/chat/threads/t1');
    expect(res.status).toBe(200);
    expect(res.body.messages).toEqual([{ id: 'a', role: 'user' }]);
    await prisma.chatThread.deleteMany({ where: { id: 't1' } });
  });

  it('antwortet bei ungültigem Verlauf mit JSON statt Fehlerseite', async () => {
    const res = await api().put('/api/chat/threads/t2').send({ messages: 'kaputt' });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Ungültige Eingabe' });
  });

  it('überschreibt keinen Verlauf eines anderen Nutzers', async () => {
    const now = new Date().toISOString();
    await prisma.user.upsert({ where: { id: 'anderer' }, update: {}, create: { id: 'anderer', name: 'A', email: 'a@example.com', emailVerified: false, createdAt: new Date(), updatedAt: new Date() } });
    await prisma.chatThread.create({ data: { id: 't3', userId: 'anderer', title: 'Fremd', created_at: now, updated_at: now } });
    const res = await api().put('/api/chat/threads/t3').send({ messages: [] });
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'Unterhaltung nicht gefunden' });
    await prisma.chatThread.deleteMany({ where: { id: 't3' } });
    await prisma.user.delete({ where: { id: 'anderer' } });
  });
});
