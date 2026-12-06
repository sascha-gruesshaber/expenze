import { Request, Response, NextFunction } from 'express';
import { fromNodeHeaders } from 'better-auth/node';
import { auth } from './auth.js';

declare global {
  namespace Express {
    interface Request {
      /** Von requireAuth gesetzt; alle API-Routen laufen dahinter. */
      userId: string;
    }
  }
}

const SIGNED_OUT = { error: 'Bitte melde dich neu an.' };

export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  try {
    const session = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
    if (!session) {
      res.status(401).json(SIGNED_OUT);
      return;
    }
    req.userId = session.user.id;
    next();
  } catch {
    res.status(401).json(SIGNED_OUT);
  }
}
