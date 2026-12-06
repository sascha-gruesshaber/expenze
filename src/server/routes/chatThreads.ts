import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../prisma.js';
import { HttpError, nowIso } from '../util.js';

const router = Router();

router.get('/chat/threads', async (req, res) => {
  const threads = await prisma.chatThread.findMany({
    where: { userId: req.userId },
    orderBy: { updated_at: 'desc' },
    take: 100,
    select: { id: true, title: true, created_at: true, updated_at: true, _count: { select: { messages: true } } },
  });
  res.json(threads.map(({ _count, ...t }) => ({ ...t, message_count: _count.messages })));
});

router.get('/chat/threads/:id', async (req, res) => {
  const thread = await prisma.chatThread.findFirst({
    where: { id: req.params.id as string, userId: req.userId },
    include: { messages: { orderBy: { position: 'asc' } } },
  });
  // Unbekannte ID = neue, noch nicht gespeicherte Unterhaltung
  if (!thread) { res.json({ id: req.params.id, title: 'Neue Unterhaltung', messages: [] }); return; }
  // Eine unlesbare Nachricht darf nicht den ganzen Verlauf unladbar machen
  const messages = thread.messages.flatMap(m => { try { return [JSON.parse(m.data)]; } catch { return []; } });
  res.json({ id: thread.id, title: thread.title, updated_at: thread.updated_at, messages });
});

const SaveThread = z.object({
  title: z.string().max(200).optional(),
  messages: z.array(z.object({ id: z.string(), role: z.string() }).passthrough()).max(500),
});

/** Ersetzt die Nachrichten einer Unterhaltung (Client speichert nach jeder Antwort). */
router.put('/chat/threads/:id', async (req, res) => {
  const userId = req.userId;
  const id = req.params.id as string;
  const body = SaveThread.parse(req.body);
  const now = nowIso();
  const existing = await prisma.chatThread.findUnique({ where: { id } });
  if (existing && existing.userId !== userId) throw new HttpError(404, 'Unterhaltung nicht gefunden');

  const firstUser = body.messages.find(m => m.role === 'user') as any;
  const firstText = firstUser?.parts?.find((p: any) => p.type === 'text')?.content as string | undefined;
  const autoTitle = firstText ? firstText.replace(/\s+/g, ' ').trim().slice(0, 60) + (firstText.length > 60 ? '…' : '') : undefined;
  const title = body.title ?? (existing && existing.title !== 'Neue Unterhaltung' ? existing.title : autoTitle) ?? 'Neue Unterhaltung';

  await prisma.$transaction([
    existing
      ? prisma.chatThread.update({ where: { id }, data: { title, updated_at: now } })
      : prisma.chatThread.create({ data: { id, userId, title, created_at: now, updated_at: now } }),
    prisma.chatMessage.deleteMany({ where: { thread_id: id } }),
    prisma.chatMessage.createMany({
      data: body.messages.map((m, i) => ({ id: `${id}:${i}`, thread_id: id, position: i, data: JSON.stringify(m), created_at: now })),
    }),
  ]);
  res.json({ id, title, updated_at: now });
});

router.patch('/chat/threads/:id', async (req, res) => {
  const title = String(req.body?.title || '').trim().slice(0, 200);
  if (!title) throw new HttpError(400, 'Titel fehlt');
  const r = await prisma.chatThread.updateMany({ where: { id: req.params.id as string, userId: req.userId }, data: { title } });
  res.json({ updated: r.count });
});

router.delete('/chat/threads/:id', async (req, res) => {
  const r = await prisma.chatThread.deleteMany({ where: { id: req.params.id as string, userId: req.userId } });
  res.json({ deleted: r.count });
});

export default router;
