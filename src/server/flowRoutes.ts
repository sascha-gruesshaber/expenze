import { Router, Request, Response } from 'express';
import { accountCandidates, assignCandidate, flowSummary, rangeFromQuery, releaseCandidate, setCandidateIgnored } from './flows.js';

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
    res.json(await accountCandidates(getUserId(req)));
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Vorschlag ausblenden („kein eigenes Konto“) oder wieder anzeigen
router.post('/flows/candidates/ignore', async (req: Request, res: Response) => {
  try {
    const key = typeof req.body?.key === 'string' ? req.body.key.trim() : '';
    if (!/^(iban|name):.+/.test(key)) return res.status(400).json({ error: 'Ungültiger Vorschlag' });
    const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 200) : '';
    const ignored = await setCandidateIgnored(getUserId(req), key, name, req.body?.ignored !== false);
    res.json({ ignored });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// „Keine Umbuchung“: Die Buchungen hinter dem Vorschlag sind wieder normale Buchungen
router.post('/flows/candidates/release', async (req: Request, res: Response) => {
  try {
    const key = typeof req.body?.key === 'string' ? req.body.key.trim() : '';
    if (!/^(iban|name):.+/.test(key)) return res.status(400).json({ error: 'Ungültiger Vorschlag' });
    res.json({ released: await releaseCandidate(getUserId(req), key) });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// „Gehört zu Konto X“: Buchungen des Vorschlags einem vorhandenen Konto zuordnen
router.post('/flows/candidates/assign', async (req: Request, res: Response) => {
  try {
    const key = typeof req.body?.key === 'string' ? req.body.key.trim() : '';
    if (!/^(iban|name):.+/.test(key)) return res.status(400).json({ error: 'Ungültiger Vorschlag' });
    const accountId = Number(req.body?.account_id);
    if (!Number.isInteger(accountId)) return res.status(400).json({ error: 'Kein Konto angegeben' });
    const linked = await assignCandidate(getUserId(req), key, accountId);
    if (linked === null) return res.status(404).json({ error: 'Konto nicht gefunden' });
    res.json({ linked });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

export { router as flowRouter };
