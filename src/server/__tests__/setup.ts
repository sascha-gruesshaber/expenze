// Set DATABASE_URL before anything else imports prisma
process.env.DATABASE_URL = 'file:./prisma/test.db';

import { vi } from 'vitest';

// Anmeldung: immer der Testnutzer
vi.mock('../authMiddleware.js', () => ({
  requireAuth: (_req: any, _res: any, next: any) => {
    _req.userId = 'test-user-id';
    next();
  },
}));

// Chat-Route ohne KI
vi.mock('../routes/chat.js', async () => {
  const { Router } = await import('express');
  return { default: Router() };
});
