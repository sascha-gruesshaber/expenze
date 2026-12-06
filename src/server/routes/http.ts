import type { ErrorRequestHandler, Request } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { HttpError } from '../util.js';

/** Zahl aus einem Pfadparameter. Unlesbar: -1, trifft also nichts (404 statt Serverfehler). */
export function idParam(req: Request, name = 'id'): number {
  const s = String(req.params[name]);
  return /^\d{1,15}$/.test(s) ? Number(s) : -1;
}

/**
 * Datei-Upload (multipart) für Browser und Skript. Dateinamen kommen als UTF-8; die Vorgabe von multer (latin1)
 * machte aus „März.pdf“ sonst „MÃ¤rz.pdf“.
 */
export const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024, files: 50 }, defParamCharset: 'utf8' });

const UPLOAD_ERRORS: Record<string, string> = {
  LIMIT_FILE_SIZE: 'Die Datei ist zu groß (höchstens 20 MB).',
  LIMIT_FILE_COUNT: 'Zu viele Dateien auf einmal (höchstens 50).',
};

/** Bewusste Fehler (HttpError) gehen so an den Nutzer, alles andere nur ins Log. */
export const errorHandler: ErrorRequestHandler = (err, _req, res, next) => {
  if (res.headersSent) return next(err);
  if (err instanceof HttpError) { res.status(err.status).json({ error: err.message }); return; }
  if (err instanceof z.ZodError) { res.status(400).json({ error: 'Ungültige Eingabe' }); return; }
  if (err instanceof multer.MulterError) { res.status(400).json({ error: UPLOAD_ERRORS[err.code] ?? 'Hochladen fehlgeschlagen' }); return; }
  console.error(err);
  res.status(500).json({ error: 'Das hat nicht geklappt. Bitte noch einmal versuchen.' });
};
