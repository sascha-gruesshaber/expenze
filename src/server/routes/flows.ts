import { Router } from 'express';
import { accountCandidates, assignCandidate, flowSummary, rangeFromQuery, releaseCandidate, setCandidateIgnored } from '../flows.js';
import { HttpError } from '../util.js';

const router = Router();

function candidateKey(body: any): string {
  const key = typeof body?.key === 'string' ? body.key.trim() : '';
  if (!/^(iban|name):.+/.test(key)) throw new HttpError(400, 'Ungültiger Vorschlag');
  return key;
}

// Geldflüsse im Zeitraum: Einnahmen, Ausgaben, Sparen je Konto, Vermietung, Monatsverlauf
router.get('/flows', async (req, res) => {
  res.json(await flowSummary(req.userId, rangeFromQuery(req.query as Record<string, string>)));
});

// Gegenkonten, die eigene Konten sein könnten (für „Konto aus Buchungen anlegen“)
router.get('/flows/candidates', async (req, res) => {
  res.json(await accountCandidates(req.userId));
});

// Vorschlag ausblenden („kein eigenes Konto“) oder wieder anzeigen
router.post('/flows/candidates/ignore', async (req, res) => {
  const key = candidateKey(req.body);
  const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 200) : '';
  const ignored = await setCandidateIgnored(req.userId, key, name, req.body?.ignored !== false);
  res.json({ ignored });
});

// „Keine Umbuchung“: Die Buchungen hinter dem Vorschlag sind wieder normale Buchungen
router.post('/flows/candidates/release', async (req, res) => {
  const key = candidateKey(req.body);
  res.json({ released: await releaseCandidate(req.userId, key) });
});

// „Gehört zu Konto X“: Buchungen des Vorschlags einem vorhandenen Konto zuordnen
router.post('/flows/candidates/assign', async (req, res) => {
  const key = candidateKey(req.body);
  const accountId = Number(req.body?.account_id);
  if (!Number.isInteger(accountId)) throw new HttpError(400, 'Kein Konto angegeben');
  const linked = await assignCandidate(req.userId, key, accountId);
  if (linked === null) throw new HttpError(404, 'Konto nicht gefunden');
  res.json({ linked });
});

export default router;
