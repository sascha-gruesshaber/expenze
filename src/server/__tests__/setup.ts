// Set DATABASE_URL before anything else imports prisma
process.env.DATABASE_URL = 'file:./prisma/test.db';
// Archivdateien der Tests nicht ins Repo, sondern ins Temp-Verzeichnis
process.env.ARCHIVE_DIR = join(tmpdir(), `expenze-test-archive-${process.pid}`);

import { tmpdir } from 'os';
import { join } from 'path';
import { rmSync } from 'fs';
import { afterAll, vi } from 'vitest';

afterAll(() => rmSync(process.env.ARCHIVE_DIR!, { recursive: true, force: true }));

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
