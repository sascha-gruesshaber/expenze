import { Router } from 'express';
import { prisma } from '../prisma.js';
import { MAX_TOKENS_PER_USER, newToken } from '../uploadTokens.js';
import { LINE_BREAKS, SCRIPT_FILES, cleanBaseUrl, cleanFolder, cleanScriptKind, renderUploadScript } from '../uploadScript.js';
import { HttpError, nowIso } from '../util.js';
import { idParam } from './http.js';

const router = Router();

const listSelect = { id: true, name: true, prefix: true, uploads: true, created_at: true, last_used_at: true } as const;

// Upload-Token des Nutzers (ohne das Token selbst: das gibt es nur beim Anlegen)
router.get('/upload-tokens', async (req, res) => {
  res.json({ tokens: await prisma.uploadToken.findMany({ where: { userId: req.userId }, orderBy: { id: 'desc' }, select: listSelect }) });
});

// Token anlegen. Body: name, base_url, folder, kind (bash | powershell).
// Antwort: das Token im Klartext (nur dieses eine Mal) und das fertige Skript dazu
router.post('/upload-tokens', async (req, res) => {
  const name = String(req.body?.name ?? '').replace(LINE_BREAKS, ' ').replace(/\s+/g, ' ').trim();
  if (!name || name.length > 40) throw new HttpError(400, 'Gib dem Token einen Namen (höchstens 40 Zeichen).');
  const baseUrl = cleanBaseUrl(req.body?.base_url);
  const folder = cleanFolder(req.body?.folder);
  const kind = cleanScriptKind(req.body?.kind);
  if (await prisma.uploadToken.count({ where: { userId: req.userId } }) >= MAX_TOKENS_PER_USER) {
    throw new HttpError(409, `Mehr als ${MAX_TOKENS_PER_USER} Upload-Token gehen nicht. Lösche eines, das du nicht mehr brauchst.`);
  }
  const { token, token_hash, prefix } = newToken();
  const row = await prisma.uploadToken.create({ data: { userId: req.userId, name, token_hash, prefix, created_at: nowIso() }, select: listSelect });
  res.json({ token: row, secret: token, kind, script: renderUploadScript({ kind, baseUrl, token, tokenName: name, folder }), script_name: SCRIPT_FILES[kind] });
});

// Token widerrufen: Das Skript damit bekommt ab sofort 401
router.delete('/upload-tokens/:id', async (req, res) => {
  const deleted = await prisma.uploadToken.deleteMany({ where: { id: idParam(req), userId: req.userId } });
  if (!deleted.count) throw new HttpError(404, 'Upload-Token nicht gefunden');
  res.json({ success: true });
});

export default router;
