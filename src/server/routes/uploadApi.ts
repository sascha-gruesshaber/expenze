/**
 * Schnittstelle für den automatischen Upload (`/api/upload/…`), Anmeldung per Upload-Token.
 * Mehr als diese beiden Routen kann ein Token nicht: fragen, ob eine Datei bekannt ist, und Dateien einreichen.
 */
import { Router } from 'express';
import { prisma } from '../prisma.js';
import { enqueueImport, findImportByHash } from '../importManager.js';
import { IMPORT_EXTENSIONS, extOf, sha256 } from '../archive.js';
import { requireUploadToken } from '../uploadTokens.js';
import { HttpError } from '../util.js';
import { errorHandler, upload } from './http.js';

const router = Router();
router.use(requireUploadToken);

// Kennt expenze die Datei mit diesem SHA-256 schon? 200 = ja, 404 = nein (ohne Antworttext auszuwerten)
router.get('/known/:hash', async (req, res) => {
  const hash = String(req.params.hash).toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(hash)) throw new HttpError(400, 'Kein SHA-256-Hash');
  const known = await findImportByHash(req.userId, hash);
  res.status(known ? 200 : 404).json({ known: !!known });
});

// Dateien einreichen → je Datei ein Import; schon bekannte Dateien werden nicht noch einmal eingereiht
router.post('/', upload.array('files'), async (req, res) => {
  const files = (req.files as Express.Multer.File[]) || [];
  if (files.length === 0) throw new HttpError(400, 'Keine Datei hochgeladen');
  const unknown = files.find(f => !IMPORT_EXTENSIONS.includes(extOf(f.originalname)));
  if (unknown) throw new HttpError(400, `Dieses Dateiformat kennt expenze nicht: ${unknown.originalname}`);
  const results = [];
  let queued = 0;
  for (const f of files) {
    const hash = sha256(f.buffer);
    const known = await findImportByHash(req.userId, hash);
    if (known) { results.push({ filename: f.originalname, status: 'known', import_id: known.id }); continue; }
    const job = await enqueueImport(req.userId, { buffer: f.buffer, originalname: f.originalname, size: f.size }, { hash, source: req.uploadToken?.name });
    results.push({ filename: f.originalname, status: 'queued', import_id: job.id });
    queued++;
  }
  if (queued && req.uploadToken) {
    await prisma.uploadToken.updateMany({ where: { id: req.uploadToken.id }, data: { uploads: { increment: queued } } });
  }
  res.json({ results });
});

// Hier ist Schluss: Nichts unter /api/upload erreicht die Routen hinter der Anmeldung
router.use(() => { throw new HttpError(404, 'Diese Adresse gibt es nicht.'); });

router.use(errorHandler);

export default router;
