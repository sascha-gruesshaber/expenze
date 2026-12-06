import { Router } from 'express';
import { chat, chatParamsFromRequestBody, toServerSentEventsResponse } from '@tanstack/ai';
import { assertZdrModel } from '../openrouter.js';
import { requireAiConfig, chatAdapter } from '../aiProvider.js';
import { buildTools, buildSystemPrompt } from '../chat.js';
import { HttpError } from '../util.js';

const router = Router();

router.post('/chat', async (req, res) => {
  const userId = req.userId;
  const cfg = await requireAiConfig(userId);

  let params: Awaited<ReturnType<typeof chatParamsFromRequestBody>>;
  try {
    params = await chatParamsFromRequestBody(req.body);
  } catch (err: any) {
    console.warn('[Chat] Ungültige Anfrage:', err.message || err);
    throw new HttpError(400, 'Die Nachricht konnte nicht gesendet werden.');
  }
  // Gespeicherte Verläufe werden jedes Mal komplett gesendet: Tool-Ergebnisse vor der
  // letzten Nutzerfrage kürzen, die Antworttexte enthalten das Wesentliche ohnehin.
  const lastUser = params.messages.map(m => m.role).lastIndexOf('user');
  const messages = params.messages.map((m, i) =>
    i < lastUser && m.role === 'tool' && typeof m.content === 'string' && m.content.length > 600
      ? { ...m, content: JSON.stringify({ truncated: true, note: 'Älteres Tool-Ergebnis gekürzt; bei Bedarf Tool erneut aufrufen', preview: m.content.slice(0, 600) }) }
      : m);
  // Wie bei den übrigen KI-Aufrufen: Bankdaten gehen bei OpenRouter nur an Anbieter ohne Datenspeicherung. Die Vorgabe geht
  // immer mit, auch wenn die ZDR-Liste gerade nicht abrufbar ist; ein Modell ohne ZDR wird abgelehnt.
  if (cfg.zdr) await assertZdrModel(cfg.model);
  console.log('[Chat] Anbieter:', cfg.provider, '| Modell:', cfg.model, '| Nachrichten:', messages.length);

  try {
    const { adapter, modelOptions, reasoning } = chatAdapter(cfg);
    const abortController = new AbortController();
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    // Verbindung weg, bevor die Antwort fertig ist (Stopp, Tab zu): Modell-Aufruf und Tools abbrechen.
    // „close“ der Anfrage käme dafür zu früh bzw. gar nicht, der Body ist längst gelesen.
    res.on('close', () => {
      if (res.writableEnded) return;
      abortController.abort();
      reader?.cancel().catch(() => undefined);
    });

    const stream = chat({
      adapter,
      messages,
      threadId: params.threadId,
      tools: buildTools(userId),
      systemPrompts: [await buildSystemPrompt(userId)],
      abortController,
      ...(modelOptions ? { modelOptions: modelOptions as any } : {}),
      ...(reasoning ? { reasoning: reasoning as any } : {}),
    });

    const sseResponse = toServerSentEventsResponse(stream, { abortController });
    sseResponse.headers.forEach((v: string, k: string) => res.setHeader(k, v));
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    reader = sseResponse.body?.getReader();
    if (!reader) { res.end(); return; }
    const pump = reader;
    const decoder = new TextDecoder();
    (async () => {
      try {
        while (true) {
          const { done, value } = await pump.read();
          if (done || abortController.signal.aborted) break;
          res.write(decoder.decode(value, { stream: true }));
        }
      } catch (err: any) {
        console.error('[Chat] Stream-Fehler:', err.message || err);
      }
      res.end();
    })();
  } catch (err: any) {
    console.error('[Chat] Fehler:', err.message || err);
    if (!res.headersSent) throw new HttpError(500, 'Der Assistent hat nicht geantwortet. Bitte noch einmal versuchen.');
  }
});

export default router;
