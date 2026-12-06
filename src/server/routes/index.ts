import { Router } from 'express';
import { requireAuth } from '../authMiddleware.js';
import { errorHandler } from './http.js';
import accounts from './accounts.js';
import aiSettings from './aiSettings.js';
import analysis from './analysis.js';
import archive from './archive.js';
import categories from './categories.js';
import chat from './chat.js';
import chatThreads from './chatThreads.js';
import flows from './flows.js';
import imports from './imports.js';
import insights from './insights.js';
import pdf from './pdf.js';
import reset from './reset.js';
import suggestions from './suggestions.js';
import templates from './templates.js';
import transactions from './transactions.js';
import uploadApi from './uploadApi.js';
import uploadTokens from './uploadTokens.js';

const router = Router();

// Der automatische Upload meldet sich mit einem Upload-Token an, nicht mit der Sitzung: vor requireAuth
router.use('/upload', uploadApi);

router.use(requireAuth);
for (const r of [chat, imports, transactions, suggestions, insights, chatThreads, pdf, flows, analysis, categories, accounts, aiSettings, templates, reset, archive, uploadTokens]) router.use(r);
router.use(errorHandler);

export default router;
