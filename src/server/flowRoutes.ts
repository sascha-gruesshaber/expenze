import { Router, Request, Response } from 'express';
import { accountCandidates, flowSummary, rangeFromQuery } from './flows.js';

const router = Router();
const getUserId = (req: Request) => (req as any).userId as string;

// Geldflüsse im Zeitraum: Einnahmen, Ausgaben, Sparen je Konto, Vermietung, Monatsverlauf
router.get('/flows', async (req: Request, res: Response) => {
  try {
    res.json(await flowSummary(getUserId(req), rangeFromQuery(req.query as Record<string, string>)));
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Gegenkonten, die eigene Konten sein könnten (für „Konto aus Buchungen anlegen“)
router.get('/flows/candidates', async (req: Request, res: Response) => {
  try {
    res.json({ items: await accountCandidates(getUserId(req)) });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

export { router as flowRouter };
