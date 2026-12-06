import { Router } from 'express';
import { prisma } from '../prisma.js';
import { Decision, decideSuggestion, listSuggestions, refreshSuggestions, suggestionTransactions } from '../categorySuggestions.js';
import { idParam } from './http.js';

const router = Router();

router.post('/suggestions/refresh', async (req, res) => {
  refreshSuggestions(req.userId); // bewusst nicht abwarten
  res.json({ started: true });
});

router.get('/suggestions', async (req, res) => {
  res.json(await listSuggestions(req.userId));
});

router.get('/suggestions/:id/transactions', async (req, res) => {
  res.json(await suggestionTransactions(req.userId, idParam(req)));
});

router.post('/suggestions/:id/decide', async (req, res) => {
  res.json(await decideSuggestion(req.userId, idParam(req), Decision.parse(req.body)));
});

// Abgelehnte Gruppen wieder vorschlagen lassen
router.post('/suggestions/reset', async (req, res) => {
  const r = await prisma.categorySuggestion.deleteMany({ where: { userId: req.userId, status: { in: ['rejected'] } } });
  res.json({ reset: r.count });
});

export default router;
