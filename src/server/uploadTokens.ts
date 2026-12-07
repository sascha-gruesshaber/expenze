/**
 * Upload-Token: Anmeldung für das Skript, das einen Ordner mit Kontoauszügen abgleicht. Ein Token darf nur
 * Dateien einreichen und fragen, ob eine Datei schon bekannt ist – Buchungen, Konten und das Archiv bleiben
 * der Anmeldung im Browser vorbehalten. In der Datenbank steht nur der SHA-256 des Tokens.
 */
import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { prisma } from './prisma.js';
import { nowIso } from './util.js';

declare global {
  namespace Express {
    interface Request {
      /** Von requireUploadToken gesetzt: das Token, mit dem die Anfrage kam */
      uploadToken?: { id: number; name: string };
    }
  }
}

const PREFIX = 'expz_';
export const MAX_TOKENS_PER_USER = 20;

export const hashToken = (token: string) => crypto.createHash('sha256').update(token).digest('hex');

export function newToken(): { token: string; token_hash: string; prefix: string } {
  const token = PREFIX + crypto.randomBytes(32).toString('base64url');
  return { token, token_hash: hashToken(token), prefix: token.slice(0, PREFIX.length + 4) };
}

const REJECTED = { error: 'Upload-Token ungültig oder widerrufen.' };

/** Anmeldung per `Authorization: Bearer <Token>`; setzt `req.userId` wie requireAuth. */
export async function requireUploadToken(req: Request, res: Response, next: NextFunction) {
  const token = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization || '')?.[1];
  if (!token || !token.startsWith(PREFIX)) { res.status(401).json(REJECTED); return; }
  const row = await prisma.uploadToken.findUnique({ where: { token_hash: hashToken(token) } });
  if (!row) { res.status(401).json(REJECTED); return; }
  // Nicht bei jeder Anfrage schreiben: Ein Lauf fragt für jede Datei im Ordner einmal nach
  if (!row.last_used_at || Date.now() - Date.parse(row.last_used_at) > 60_000) {
    await prisma.uploadToken.updateMany({ where: { id: row.id }, data: { last_used_at: nowIso() } });
  }
  req.userId = row.userId;
  req.uploadToken = { id: row.id, name: row.name };
  next();
}
