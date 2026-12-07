import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from 'vitest';
import express from 'express';
import request from 'supertest';
import { execFileSync, spawn, spawnSync } from 'child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'fs';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import { tmpdir } from 'os';
import { join } from 'path';
import { createTestApp, api, cleanDatabase, USER } from './helpers.js';
import { prisma } from '../prisma.js';
import { invalidateTemplateCache } from '../parsers/registry.js';
import { sha256 } from '../archive.js';
import { SCRIPT_FILES, cleanBaseUrl, cleanFolder, cleanScriptKind, renderUploadScript, type ScriptKind } from '../uploadScript.js';

const HEADER = 'IBAN Auftragskonto;Bankname Auftragskonto;Buchungstag;Name Zahlungsbeteiligter;Buchungstext;Verwendungszweck;Betrag';
const csv = (day: string) => [HEADER, `DE57000000000532013000;Testbank;${day}.11.2026;REWE;Lastschrift;Einkauf;-42,50`].join('\n');

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

async function createToken(name = 'NAS', extra: Record<string, unknown> = {}) {
  const res = await api().post('/api/upload-tokens').send({ name, base_url: 'http://192.168.1.50:3000', ...extra });
  expect(res.status).toBe(200);
  return res.body as { token: { id: number; name: string; prefix: string }; secret: string; kind: string; script: string; script_name: string };
}

async function drain() {
  const { drainWorker } = await import('../importManager.js');
  await drainWorker();
}

beforeAll(async () => {
  await createTestApp();
});

beforeEach(async () => {
  await cleanDatabase();
  await prisma.bankTemplate.upsert({
    where: { id: 'test-upload' },
    update: {},
    create: {
      id: 'test-upload', name: 'Test Upload', is_builtin: false, enabled: true, userId: USER,
      created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
      config: JSON.stringify({
        detection: { headerStartsWith: HEADER },
        csv: { delimiter: ';', minColumnsPerRow: 5 },
        columns: {
          iban: { column: 'IBAN Auftragskonto' }, bank_name: { column: 'Bankname Auftragskonto' }, bu_date: { column: 'Buchungstag' },
          type: { column: 'Buchungstext' }, counterparty: { column: 'Name Zahlungsbeteiligter' }, purpose: { column: 'Verwendungszweck' },
          amount: { column: 'Betrag' },
        },
        descriptionTemplate: '{type} {purpose}',
        hashFields: ['iban', 'bu_date', 'amount', 'direction', 'counterparty'],
      }),
    },
  });
  invalidateTemplateCache();
});

describe('Upload-Token verwalten', () => {
  it('zeigt das Token nur beim Anlegen und speichert nur dessen Hash', async () => {
    const created = await createToken('NAS im Keller');
    expect(created.secret).toMatch(/^expz_[A-Za-z0-9_-]{43}$/);
    expect(created.token).toMatchObject({ name: 'NAS im Keller', prefix: created.secret.slice(0, 9) });
    expect(created.script_name).toBe('expenze-upload.sh');

    const row = await prisma.uploadToken.findFirstOrThrow();
    expect(JSON.stringify(row)).not.toContain(created.secret);
    expect(row.token_hash).toMatch(/^[0-9a-f]{64}$/);

    const list = await api().get('/api/upload-tokens');
    expect(list.body.tokens).toHaveLength(1);
    expect(list.body.tokens[0]).toEqual({ id: created.token.id, name: 'NAS im Keller', prefix: created.token.prefix, uploads: 0, created_at: expect.any(String), last_used_at: null });
  });

  it('verlangt Namen und eine gültige Adresse', async () => {
    expect((await api().post('/api/upload-tokens').send({ name: '  ', base_url: 'http://localhost:3000' })).status).toBe(400);
    expect((await api().post('/api/upload-tokens').send({ name: 'x'.repeat(41), base_url: 'http://localhost:3000' })).status).toBe(400);
    for (const base_url of ['', 'ftp://nas', 'javascript:alert(1)', "http://a'b", 'http://a$(id)']) {
      const res = await api().post('/api/upload-tokens').send({ name: 'NAS', base_url });
      expect(res.status, base_url).toBe(400);
    }
    expect(await prisma.uploadToken.count()).toBe(0);
  });

  it('erlaubt höchstens 20 Token je Nutzer', async () => {
    await prisma.uploadToken.createMany({
      data: Array.from({ length: 20 }, (_, i) => ({ userId: USER, name: `T${i}`, token_hash: String(i).padStart(64, '0'), prefix: 'expz_0000', created_at: new Date().toISOString() })),
    });
    const res = await api().post('/api/upload-tokens').send({ name: 'eins zu viel', base_url: 'http://nas:3000' });
    expect(res.status).toBe(409);
    expect(await prisma.uploadToken.count()).toBe(20);
  });

  it('widerruft ein Token; fremde Token lassen sich nicht löschen', async () => {
    const { token, secret } = await createToken();
    await prisma.user.upsert({ where: { id: 'other' }, update: {}, create: { id: 'other', name: 'Other', email: 'other@example.com' } });
    const foreign = await prisma.uploadToken.create({ data: { userId: 'other', name: 'fremd', token_hash: 'x'.repeat(64), prefix: 'expz_xxxx', created_at: new Date().toISOString() } });
    expect((await api().delete(`/api/upload-tokens/${foreign.id}`)).status).toBe(404);

    expect((await api().get(`/api/upload/known/${'a'.repeat(64)}`).set(bearer(secret))).status).toBe(404);
    expect((await api().delete(`/api/upload-tokens/${token.id}`)).status).toBe(200);
    expect((await api().get(`/api/upload/known/${'a'.repeat(64)}`).set(bearer(secret))).status).toBe(401);
    await prisma.uploadToken.delete({ where: { id: foreign.id } });
  });
});

describe('Upload per Token', () => {
  it('lehnt Anfragen ohne gültiges Token ab', async () => {
    const hash = 'a'.repeat(64);
    expect((await api().get(`/api/upload/known/${hash}`)).status).toBe(401);
    expect((await api().get(`/api/upload/known/${hash}`).set(bearer('expz_falsch'))).status).toBe(401);
    expect((await api().get(`/api/upload/known/${hash}`).set({ Authorization: 'Basic abc' })).status).toBe(401);
    const res = await api().post('/api/upload').set(bearer('expz_falsch')).attach('files', Buffer.from(csv('03')), 'a.csv');
    expect(res.status).toBe(401);
    expect(await prisma.importLog.count()).toBe(0);
  });

  it('reiht neue Dateien ein und erkennt bekannte am Hash', async () => {
    const { token, secret } = await createToken('NAS');
    const file = Buffer.from(csv('03'));
    const hash = sha256(file);
    expect((await api().get(`/api/upload/known/${hash}`).set(bearer(secret))).status).toBe(404);
    expect((await api().get('/api/upload/known/kein-hash').set(bearer(secret))).status).toBe(400);

    const up = await api().post('/api/upload').set(bearer(secret)).attach('files', file, 'Kontoauszug März.csv');
    expect(up.status).toBe(200);
    expect(up.body.results).toEqual([{ filename: 'Kontoauszug März.csv', status: 'queued', import_id: expect.any(Number) }]);
    const job = await prisma.importLog.findFirstOrThrow();
    expect(job).toMatchObject({ filename: 'Kontoauszug März.csv', file_hash: hash, source: 'NAS', userId: USER });
    expect((await api().get('/api/imports')).body.jobs[0].source).toBe('NAS');

    // Dieselbe Datei noch einmal, auch unter anderem Namen: kein zweiter Import
    expect((await api().get(`/api/upload/known/${hash.toUpperCase()}`).set(bearer(secret))).status).toBe(200);
    const again = await api().post('/api/upload').set(bearer(secret)).attach('files', file, 'kopie.csv').attach('files', Buffer.from(csv('04')), 'neu.csv');
    expect(again.body.results.map((r: any) => r.status)).toEqual(['known', 'queued']);
    expect(again.body.results[0].import_id).toBe(job.id);
    expect(await prisma.importLog.count()).toBe(2);

    const row = await prisma.uploadToken.findUniqueOrThrow({ where: { id: token.id } });
    expect(row.uploads).toBe(2);
    expect(row.last_used_at).not.toBeNull();
  });

  it('verrät nicht, welche Dateien ein anderer Nutzer hochgeladen hat', async () => {
    const { secret } = await createToken();
    const file = Buffer.from(csv('09'));
    const hash = sha256(file);
    await prisma.user.upsert({ where: { id: 'other' }, update: {}, create: { id: 'other', name: 'Other', email: 'other@example.com' } });
    const foreign = await prisma.importLog.create({ data: { userId: 'other', filename: 'fremd.csv', status: 'done', file_hash: hash, created_at: new Date().toISOString(), updated_at: new Date().toISOString() } });
    expect((await api().get(`/api/upload/known/${hash}`).set(bearer(secret))).status).toBe(404);
    const up = await api().post('/api/upload').set(bearer(secret)).attach('files', file, 'a.csv');
    expect(up.body.results[0].status).toBe('queued');
    expect(up.body.results[0].import_id).not.toBe(foreign.id);
    await prisma.importLog.deleteMany({ where: { userId: 'other' } });
  });

  it('reicht weder Verworfenes noch Rückgängiggemachtes noch einmal ein', async () => {
    const { secret } = await createToken();
    const file = Buffer.from(csv('03'));
    const hash = sha256(file);
    const send = () => api().post('/api/upload').set(bearer(secret)).attach('files', file, 'a.csv');

    const id = (await send()).body.results[0].import_id as number;
    await drain();
    expect((await prisma.importLog.findUniqueOrThrow({ where: { id } })).status).toBe('needs_review');
    // Verworfen: Die Datei liegt weiter im Ordner, soll aber nicht jede Woche wiederkommen
    await api().delete(`/api/imports/${id}`);
    expect((await api().get(`/api/upload/known/${hash}`).set(bearer(secret))).status).toBe(200);
    expect((await send()).body.results[0].status).toBe('known');

    // Im Browser geht es weiterhin. Auch nach „rückgängig“ bleibt die Datei für das Skript bekannt:
    // Sonst käme sie beim nächsten Lauf von selbst wieder
    const web = await api().post('/api/imports').attach('files', file, 'a.csv');
    const webId = web.body.jobs[0].id as number;
    await drain();
    await api().post(`/api/imports/${webId}/confirm`).send({});
    await drain();
    expect(await prisma.transaction.count()).toBe(1);
    expect((await api().delete(`/api/imports/${webId}`)).status).toBe(200);
    expect(await prisma.transaction.count()).toBe(0);
    expect((await api().get('/api/imports')).body.jobs).toEqual([]);
    expect((await api().get(`/api/upload/known/${hash}`).set(bearer(secret))).status).toBe(200);
    expect((await send()).body.results[0].status).toBe('known');
  });

  it('nimmt nur Dateiformate an, die der Import lesen kann', async () => {
    const { secret } = await createToken();
    const res = await api().post('/api/upload').set(bearer(secret)).attach('files', Buffer.from('hallo'), 'notiz.txt');
    expect(res.status).toBe(400);
    expect(res.body.error).toContain('notiz.txt');
    expect((await api().post('/api/upload').set(bearer(secret))).status).toBe(400);
    expect(await prisma.importLog.count()).toBe(0);
  });

  it('lässt unter /api/upload nichts zu den Routen hinter der Anmeldung durch', async () => {
    const { secret } = await createToken();
    for (const path of ['/api/upload/known/', '/api/upload/transactions', '/api/upload/known/abc/def']) {
      expect((await api().get(path).set(bearer(secret))).status, path).toBe(404);
      expect((await api().get(path)).status, path).toBe(401);
    }
  });

  it('öffnet mit einem Upload-Token keine Route hinter der Anmeldung', async () => {
    const { secret } = await createToken();
    // Die echte Anmeldung (im Test sonst ersetzt): Ein Upload-Token ist keine Sitzung
    const { requireAuth } = await vi.importActual<typeof import('../authMiddleware.js')>('../authMiddleware.js');
    const app = express();
    app.use(requireAuth, (_req, res) => { res.json({ ok: true }); });
    const res = await request(app).get('/api/transactions').set(bearer(secret));
    expect(res.status).toBe(401);
  });
});

describe('Upload-Skript', () => {
  it('setzt Adresse, Token und Ordner sicher für die Shell ein', () => {
    expect(cleanBaseUrl(' https://expenze.example.com/import?x=1 ')).toBe('https://expenze.example.com');
    expect(cleanBaseUrl('http://[fd00::1]:3000')).toBe('http://[fd00::1]:3000');
    expect(cleanFolder('  ')).toBe('');
    expect(() => cleanFolder('a\nb')).toThrow();
    expect(cleanScriptKind(undefined)).toBe('bash');
    expect(() => cleanScriptKind('cmd')).toThrow();

    const script = (folder: string) => renderUploadScript({ baseUrl: 'http://nas:3000', token: 'expz_abc', tokenName: 'NAS\nrm -rf /', folder });
    const s = script("/volume1/Bank/O'Brien $(id)");
    expect(s).toContain("EXPENZE_URL='http://nas:3000'");
    expect(s).toContain("EXPENZE_TOKEN='expz_abc'");
    expect(s).toContain(`ORDNER='/volume1/Bank/O'\\''Brien $(id)'`);
    // Der Name steht in einem Kommentar: kein Zeilenumbruch, der daraus einen Befehl macht
    expect(s).toContain('# Upload-Token „NAS rm -rf /“');
    expect(script('~/Bank Auszüge')).toContain(`ORDNER="$HOME"'/Bank Auszüge'`);
    expect(script('$HOME')).toContain('ORDNER="$HOME"\n');
    expect(script('')).toContain(`ORDNER="$HOME"'/Kontoauszuege'`);
    expect(s).not.toContain('@@');
  });

  it('setzt Adresse, Token und Ordner sicher für PowerShell ein', () => {
    const script = (folder: string) => renderUploadScript({ kind: 'powershell', baseUrl: 'http://nas:3000', token: 'expz_abc', tokenName: 'PC\nRemove-Item C:\\', folder });
    const s = script('D:\\Bank\\O\'Brien ’$(whoami)’ Auszüge');
    // Mit BOM und Windows-Zeilenenden, damit auch Windows PowerShell 5.1 die Umlaute richtig liest
    expect(s.startsWith('\ufeff# expenze')).toBe(true);
    expect(s.replace(/\r\n/g, '')).not.toContain('\n');
    expect(s).toContain("$ExpenzeUrl = 'http://nas:3000'\r\n");
    expect(s).toContain("$ExpenzeToken = 'expz_abc'\r\n");
    // In einfachen Anführungszeichen wertet PowerShell nichts aus; auch die typografischen beenden den Text und sind verdoppelt
    expect(s).toContain(`param([string]$Ordner = 'D:\\Bank\\O''Brien ’’$(whoami)’’ Auszüge')`);
    expect(s).toContain('# Upload-Token „PC Remove-Item C:\\“');
    expect(script('~\\Bank Auszüge')).toContain("$Ordner = (Join-Path $HOME 'Bank Auszüge'))");
    expect(script('$HOME')).toContain('param([string]$Ordner = $HOME)');
    expect(script('')).toContain("$Ordner = (Join-Path $HOME 'Kontoauszuege'))");
    expect(s).not.toContain('@@');
  });

  it('liefert je nach Art das passende Skript', async () => {
    const ps = await createToken('PC', { kind: 'powershell' });
    expect(ps.script_name).toBe('expenze-upload.ps1');
    expect(ps.kind).toBe('powershell');
    expect(ps.script).toContain(`$ExpenzeToken = '${ps.secret}'`);
    const sh = await createToken('NAS', { kind: 'bash' });
    expect(sh.script).toContain(`EXPENZE_TOKEN='${sh.secret}'`);
    const res = await api().post('/api/upload-tokens').send({ name: 'x', base_url: 'http://nas:3000', kind: 'cmd' });
    expect(res.status).toBe(400);
    expect(await prisma.uploadToken.count()).toBe(2);
  });

  const has = (tool: string) => spawnSync('sh', ['-c', `command -v ${tool}`]).status === 0;
  const SHELLS = [
    { kind: 'bash', usable: has('bash') && has('curl'), command: (file: string, folder?: string) => ['bash', file, ...(folder ? [folder] : [])] },
    { kind: 'powershell', usable: has('pwsh'), command: (file: string, folder?: string) => ['pwsh', '-NoProfile', '-File', file, ...(folder ? ['-Ordner', folder] : [])] },
  ];

  // Großzügige Frist: PowerShell braucht auf einem kalten Rechner mehrere Sekunden je Start
  describe.each(SHELLS.filter(s => s.usable))('läuft als $kind gegen den Server', { timeout: 60_000 }, (shell) => {
    let server: Server;
    let baseUrl = '';
    let dir = '';
    const createScript = (name: string, folder: string) => createToken(name, { base_url: baseUrl, folder, kind: shell.kind });

    beforeAll(async () => {
      const app = await createTestApp();
      server = app.listen(0, '127.0.0.1');
      await new Promise<void>(resolve => server.once('listening', () => resolve()));
      baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });
    afterAll(() => { server?.close(); });
    beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'expenze-upload-')); });

    // Asynchron starten: Der Server läuft im selben Prozess und muss dem Skript antworten können
    const run = (script: string, folder?: string) => {
      const file = join(dir, SCRIPT_FILES[shell.kind as ScriptKind]);
      writeFileSync(file, script);
      chmodSync(file, 0o700);
      const [cmd, ...args] = shell.command(file, folder);
      return new Promise<{ status: number | null; out: string; err: string }>(resolve => {
        const child = spawn(cmd, args);
        let out = '', err = '';
        child.stdout.on('data', d => { out += d; });
        child.stderr.on('data', d => { err += d; });
        child.on('close', status => resolve({ status, out, err }));
      });
    };

    it.skipIf(shell.kind !== 'bash')('ist gültiges Bash', async () => {
      const { script } = await createScript('Syntax', dir);
      const file = join(dir, 'check.sh');
      writeFileSync(file, script);
      expect(() => execFileSync('bash', ['-n', file])).not.toThrow();
      rmSync(dir, { recursive: true, force: true });
    });

    it('lädt nur Neues hoch, auch bei schwierigen Dateinamen, und lässt Fremdes liegen', async () => {
      const folder = join(dir, 'Bank Auszüge');
      mkdirSync(join(folder, '2026', '@eaDir'), { recursive: true });
      writeFileSync(join(folder, 'Kontoauszug März, Nr. 3; "final".csv'), csv('03'));
      writeFileSync(join(folder, '2026', 'november.CSV'), csv('04'));
      writeFileSync(join(folder, '.versteckt.csv'), csv('05'));
      writeFileSync(join(folder, '2026', '@eaDir', 'vorschau.csv'), csv('06'));
      writeFileSync(join(folder, 'notiz.txt'), 'kein Auszug');
      const { script, token } = await createScript('NAS', folder);

      const first = await run(script);
      expect(first.err).toBe('');
      expect(first.out).toContain('expenze: 2 neu hochgeladen, 0 schon bekannt, 0 Fehler');
      expect(first.status).toBe(0);
      const jobs = await prisma.importLog.findMany({ orderBy: { filename: 'asc' } });
      expect(jobs.map(j => j.filename)).toEqual(['Kontoauszug März, Nr. 3; "final".csv', 'november.CSV']);
      expect(jobs.every(j => j.source === 'NAS' && j.userId === USER)).toBe(true);
      expect(jobs[0].file_hash).toBe(sha256(Buffer.from(csv('03'))));

      // Zweiter Lauf: nichts Neues; eine neue Datei kommt dazu, der Ordner als Argument geht auch
      const second = await run(script);
      expect(second.out).toContain('expenze: 0 neu hochgeladen, 2 schon bekannt, 0 Fehler');
      writeFileSync(join(folder, 'dezember.csv'), csv('07'));
      const third = await run(script, folder);
      expect(third.out).toContain('expenze: 1 neu hochgeladen, 2 schon bekannt, 0 Fehler');
      expect(await prisma.importLog.count()).toBe(3);
      expect((await prisma.uploadToken.findUniqueOrThrow({ where: { id: token.id } })).uploads).toBe(3);
      rmSync(dir, { recursive: true, force: true });
    });

    it.skipIf(shell.kind !== 'bash' || process.getuid?.() === 0)('überspringt eine unlesbare Datei, lädt den Rest und folgt einem Ordner, der nur ein Verweis ist', async () => {
      const folder = join(dir, 'auszuege');
      mkdirSync(folder);
      writeFileSync(join(folder, 'a.csv'), csv('03'));
      writeFileSync(join(folder, 'gesperrt.csv'), csv('04'));
      chmodSync(join(folder, 'gesperrt.csv'), 0o000);
      writeFileSync(join(folder, 'mit\\backslash.csv'), csv('05'));
      writeFileSync(join(folder, 'riesig.csv'), Buffer.alloc(21 * 1024 * 1024, 65));
      symlinkSync(folder, join(dir, 'verweis'));
      const { script } = await createScript('NAS', join(dir, 'verweis'));

      const res = await run(script);
      expect(res.out).toContain('expenze: 2 neu hochgeladen, 0 schon bekannt, 1 Fehler');
      expect(res.err).toContain('nicht lesbar');
      expect(res.err).toContain('gesperrt.csv');
      expect(res.err).toContain('übersprungen (größer als 20 MB)');
      expect(res.status).toBe(1);
      expect(await prisma.importLog.count()).toBe(2);
      chmodSync(join(folder, 'gesperrt.csv'), 0o600);
      rmSync(dir, { recursive: true, force: true });
    });

    it('meldet ein widerrufenes Token, einen fehlenden Ordner und einen nicht erreichbaren Server', async () => {
      const folder = join(dir, 'auszuege');
      mkdirSync(folder);
      writeFileSync(join(folder, 'a.csv'), csv('03'));
      const { script, token } = await createScript('NAS', folder);

      const missing = await run(script, join(dir, 'gibt-es-nicht'));
      expect(missing.status).toBe(2);
      expect(missing.err).toContain('Ordner nicht gefunden');

      await api().delete(`/api/upload-tokens/${token.id}`);
      const revoked = await run(script);
      expect(revoked.status).toBe(3);
      expect(revoked.err).toContain('widerrufen');

      const offline = await run(script.replace(baseUrl, 'http://127.0.0.1:9'));
      expect(offline.status).toBe(4);
      expect(offline.err).toContain('nicht erreichbar');
      expect(await prisma.importLog.count()).toBe(0);
      rmSync(dir, { recursive: true, force: true });
    });
  });
});
