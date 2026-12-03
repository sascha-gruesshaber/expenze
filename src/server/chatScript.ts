/**
 * Analyse-Skripte für den Chat: Das Modell schreibt ein kurzes JavaScript, das lesende Funktionen
 * (aggregate, transactions, …) aufruft und das fertige Ergebnis zurückgibt. So rechnet die Sandbox,
 * nicht das Modell, und mehrere Abfragen brauchen nur einen Modell-Aufruf.
 *
 * Ausführung in QuickJS (WebAssembly, Asyncify-Variante): kein Datei-, Netz- oder Prozesszugriff,
 * Zeit- und Speicherlimit, begrenzte Anzahl Funktionsaufrufe.
 */
import { newQuickJSAsyncWASMModule, shouldInterruptAfterDeadline } from 'quickjs-emscripten';

export interface ScriptRunResult {
  result?: unknown;
  error?: string;
  logs: string[];
  calls: number;
  ms: number;
}

type HostFn = (args: any) => Promise<unknown>;

const PRELUDE = `
function __call(fn, args) {
  const r = JSON.parse(fn(args === undefined ? {} : args));
  if (r && typeof r === 'object' && r.__error) throw new Error(r.__error);
  return r;
}
const round = (n, d = 2) => Math.round(Number(n) * 10 ** d) / 10 ** d;
const sum = (arr, f = (x) => x) => round(arr.reduce((s, x) => s + Number(f(x) || 0), 0));
const avg = (arr, f = (x) => x) => (arr.length ? round(sum(arr, f) / arr.length) : 0);
const groupBy = (arr, f) => arr.reduce((m, x) => { const k = f(x); (m[k] = m[k] || []).push(x); return m; }, {});
const console = { log: (...a) => __log(a.map(x => typeof x === 'string' ? x : JSON.stringify(x)).join(' ')) };
`;

// Asyncify erlaubt nur eine laufende Async-Aktion pro WASM-Modul: Läufe nacheinander abarbeiten
let queue: Promise<unknown> = Promise.resolve();
let modPromise: ReturnType<typeof newQuickJSAsyncWASMModule> | null = null;

export function runAnalysisScript(
  script: string,
  fns: Record<string, HostFn>,
  opts: { timeMs?: number; maxCalls?: number; maxResultChars?: number } = {},
): Promise<ScriptRunResult> {
  const run = queue.then(() => runNow(script, fns, opts));
  queue = run.catch(() => undefined);
  return run;
}

async function runNow(script: string, fns: Record<string, HostFn>, opts: { timeMs?: number; maxCalls?: number; maxResultChars?: number }): Promise<ScriptRunResult> {
  const timeMs = opts.timeMs ?? 15_000;
  const maxCalls = opts.maxCalls ?? 40;
  const maxChars = opts.maxResultChars ?? 8000;
  const t0 = Date.now();
  const logs: string[] = [];
  let calls = 0;

  const mod = await (modPromise ??= newQuickJSAsyncWASMModule());
  const rt = mod.newRuntime();
  rt.setMemoryLimit(64 * 1024 * 1024);
  rt.setMaxStackSize(1024 * 1024);
  rt.setInterruptHandler(shouldInterruptAfterDeadline(t0 + timeMs));
  const ctx = rt.newContext();
  try {
    const logFn = ctx.newFunction('__log', (h) => {
      if (logs.length < 50) logs.push(String(ctx.getString(h)).slice(0, 500));
    });
    ctx.setProp(ctx.global, '__log', logFn);
    logFn.dispose();

    const wrappers: string[] = [];
    for (const [name, fn] of Object.entries(fns)) {
      const h = ctx.newAsyncifiedFunction(`__${name}`, async (argHandle) => {
        calls++;
        let out: unknown;
        if (calls > maxCalls) out = { __error: `Zu viele Funktionsaufrufe (max. ${maxCalls})` };
        else {
          try {
            const args = argHandle ? ctx.dump(argHandle) : {};
            const r: any = await fn(args && typeof args === 'object' ? args : {});
            out = r && typeof r === 'object' && 'error' in r && Object.keys(r).length === 1 ? { __error: String(r.error) } : r;
          } catch (err: any) {
            out = { __error: err?.message || String(err) };
          }
        }
        return ctx.newString(JSON.stringify(out ?? null));
      });
      ctx.setProp(ctx.global, `__${name}`, h);
      h.dispose();
      wrappers.push(`const ${name} = (args) => __call(__${name}, args);`);
    }

    // Die Funktionen sind synchron; „await“/„async“ aus Gewohnheit entfernen statt scheitern
    const body = script.replace(/\bawait\s+/g, '').replace(/\basync\s+(?=function\b|\()/g, '');
    const code = `${PRELUDE}\n${wrappers.join('\n')}\nconst __result = (function () {\n${body}\n})();\nJSON.stringify(__result === undefined ? null : __result);`;
    const res = await ctx.evalCodeAsync(code, 'analyse.js');
    if (res.error) {
      const e: any = ctx.dump(res.error);
      res.error.dispose();
      const msg = typeof e === 'object' && e ? `${e.name || 'Error'}: ${e.message}` : String(e);
      return { error: /interrupted/i.test(msg) ? `Zeitlimit (${timeMs / 1000} s) überschritten` : msg, logs, calls, ms: Date.now() - t0 };
    }
    const raw = ctx.dump(res.value);
    res.value.dispose();
    const text = typeof raw === 'string' ? raw : JSON.stringify(raw);
    if (text.length > maxChars) {
      return { error: `Ergebnis zu groß (${text.length} Zeichen). Gib nur die benötigten, verdichteten Werte zurück (max. ${maxChars}).`, logs, calls, ms: Date.now() - t0 };
    }
    return { result: JSON.parse(text), logs, calls, ms: Date.now() - t0 };
  } catch (err: any) {
    return { error: err?.message || String(err), logs, calls, ms: Date.now() - t0 };
  } finally {
    // Aufräumen darf das Ergebnis nie überdecken
    try { ctx.dispose(); } catch { /* ignorieren */ }
    try { rt.dispose(); } catch { /* ignorieren */ }
  }
}
