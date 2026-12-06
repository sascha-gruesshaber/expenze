/**
 * Die Skripte für den automatischen Upload: gleichen einen Ordner mit expenze ab und laden hoch, was der Server
 * noch nicht kennt. Bash mit curl für Linux, macOS und NAS (z. B. Synology-Aufgabenplaner), PowerShell für Windows.
 */
import { HttpError } from './util.js';

export type ScriptKind = 'bash' | 'powershell';

export const SCRIPT_FILES: Record<ScriptKind, string> = { bash: 'expenze-upload.sh', powershell: 'expenze-upload.ps1' };

export function cleanScriptKind(raw: unknown): ScriptKind {
  if (raw === undefined || raw === null || raw === '') return 'bash';
  if (raw === 'bash' || raw === 'powershell') return raw;
  throw new HttpError(400, 'Unbekannte Skript-Art.');
}

/** Steuerzeichen und alles, was irgendwo als Zeilenende gilt: darf weder in einen Kommentar noch in einen Pfad. */
export const LINE_BREAKS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;

/** Text in einfachen Anführungszeichen für die Shell: darin wird nichts ausgewertet. */
const shq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/**
 * Text in einfachen Anführungszeichen für PowerShell. Dort beenden auch die typografischen Anführungszeichen
 * (‘ ’ ‚ ‛) einen solchen Text; jedes wird verdoppelt.
 */
const psq = (s: string) => `'${s.replace(/['\u2018\u2019\u201a\u201b]/g, '$&$&')}'`;

/** Adresse von expenze, wie sie im Browser steht; nur Schema, Host und Port. */
export function cleanBaseUrl(raw: unknown): string {
  let origin = '';
  try { origin = new URL(String(raw ?? '').trim()).origin; } catch { /* unten abgelehnt */ }
  if (!/^https?:\/\/([A-Za-z0-9.-]+|\[[0-9A-Fa-f:.]+\])(:\d{1,5})?$/.test(origin)) throw new HttpError(400, 'Die Adresse von expenze ist ungültig.');
  return origin;
}

/** Ordner aus der Eingabe; leer = Vorgabe des Skripts („Kontoauszuege“ im Heimatverzeichnis). */
export function cleanFolder(raw: unknown): string {
  const folder = String(raw ?? '').trim();
  if (folder.length > 300 || new RegExp(LINE_BREAKS.source).test(folder)) throw new HttpError(400, 'Der Ordner ist ungültig.');
  return folder;
}

/** „~/…“ und „$HOME/…“ zeigen ins Heimatverzeichnis; alles andere steht wörtlich da. */
function folderForBash(folder: string): string {
  const home = /^(~|\$HOME|\$\{HOME\})(\/.*)?$/.exec(folder || '~/Kontoauszuege');
  return home ? `"$HOME"${home[2] ? shq(home[2]) : ''}` : shq(folder);
}

function folderForPowerShell(folder: string): string {
  const home = /^(~|\$HOME)(?:[\\/]+(.*))?$/.exec(folder || '~\\Kontoauszuege');
  if (!home) return psq(folder);
  return home[2] ? `(Join-Path $HOME ${psq(home[2])})` : '$HOME';
}

// String.raw, damit die Backslashes der Shell stehen bleiben; ersetzt werden nur die Platzhalter @@…@@.
// In den Skripten darf deshalb weder „${“ (Platzhalter von JavaScript) noch ein Backtick vorkommen.
const BASH_TEMPLATE = String.raw`#!/usr/bin/env bash
# expenze: lädt neue Kontoauszüge aus einem Ordner hoch (PDF, CSV, MT940, CAMT.052).
# Upload-Token „@@NAME@@“, erzeugt am @@DATE@@.
#
# Was der Server schon kennt, wird übersprungen; die Dateien im Ordner bleiben, wie sie sind.
# Das Token steht in dieser Datei. Es kann nur Dateien einreichen, nichts lesen – leg die Datei
# trotzdem so ab, dass nur du sie lesen kannst:   chmod 700 expenze-upload.sh
#
# Aufruf:    ./expenze-upload.sh [ORDNER]
# Zeitplan:  crontab -e   und dort z. B. (montags um 7 Uhr):
#            0 7 * * 1 /pfad/zu/expenze-upload.sh
#            Synology: Systemsteuerung › Aufgabenplaner › Erstellen › Geplante Aufgabe › Benutzerdefiniertes Skript
set -u

EXPENZE_URL=@@URL@@
EXPENZE_TOKEN=@@TOKEN@@
ORDNER=@@FOLDER@@
[ $# -ge 1 ] && ORDNER=$1

MAX_BYTES=$((20 * 1024 * 1024))

command -v curl >/dev/null 2>&1 || { echo "expenze: curl fehlt" >&2; exit 2; }
if command -v sha256sum >/dev/null 2>&1; then hash_of() { sha256sum < "$1" | cut -d' ' -f1; }
elif command -v shasum >/dev/null 2>&1; then hash_of() { shasum -a 256 < "$1" | cut -d' ' -f1; }
elif command -v openssl >/dev/null 2>&1; then hash_of() { openssl dgst -sha256 -r < "$1" | cut -d' ' -f1; }
else echo "expenze: sha256sum, shasum oder openssl fehlt" >&2; exit 2
fi
[ -d "$ORDNER" ] || { echo "expenze: Ordner nicht gefunden: $ORDNER" >&2; exit 2; }

# Der Schrägstrich hinter dem Ordner (ganz unten bei find) lässt auch einen Ordner zu, der nur ein Verweis ist.
# Anfrage an expenze. Ausgabe: Antworttext, in der letzten Zeile der HTTP-Status (000 = nicht erreichbar)
anfrage() { curl -sS --max-time 300 -w '\n%{http_code}' -H "Authorization: Bearer $EXPENZE_TOKEN" "$@" || printf '\n000'; }

neu=0; bekannt=0; fehler=0
while IFS= read -r -d '' datei; do
  # Der Hash kommt aus einer Pipe, deren Fehler nicht ankäme: Es zählt, ob am Ende ein SHA-256 dasteht
  groesse=$( { wc -c < "$datei"; } 2>/dev/null ) || groesse=0
  if [ "$groesse" -gt "$MAX_BYTES" ]; then
    echo "übersprungen (größer als 20 MB): $datei" >&2
    continue
  fi
  hash=$( { hash_of "$datei"; } 2>/dev/null )
  if ! [[ $hash =~ ^[0-9a-f]{64}$ ]]; then
    echo "nicht lesbar: $datei" >&2; fehler=$((fehler + 1))
    continue
  fi

  antwort=$(anfrage "$EXPENZE_URL/api/upload/known/$hash")
  status=$(printf '%s' "$antwort" | tail -n 1)
  case "$status" in
    200) bekannt=$((bekannt + 1)); continue ;;
    404) ;;
    401) echo "expenze: Das Upload-Token ist ungültig oder wurde widerrufen." >&2; exit 3 ;;
    000) echo "expenze: $EXPENZE_URL ist nicht erreichbar." >&2; exit 4 ;;
    *) echo "expenze: unerwartete Antwort ($status): $(printf '%s' "$antwort" | sed '$d')" >&2; exit 4 ;;
  esac

  # curl wertet in -F auch Komma, Semikolon und Anführungszeichen aus: Pfad in Anführungszeichen, darin maskiert
  pfad=$(printf '%s' "$datei" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g')
  antwort=$(anfrage -F "files=@\"$pfad\"" "$EXPENZE_URL/api/upload")
  status=$(printf '%s' "$antwort" | tail -n 1)
  if [ "$status" = 200 ]; then
    neu=$((neu + 1)); echo "hochgeladen: $datei"
  else
    fehler=$((fehler + 1)); echo "Fehler ($status) bei $datei: $(printf '%s' "$antwort" | sed '$d')" >&2
  fi
done < <(find "$ORDNER/" -type f \( -iname '*.pdf' -o -iname '*.csv' -o -iname '*.sta' -o -iname '*.mta' -o -iname '*.xml' \) \
  ! -name '.*' ! -path '*/@eaDir/*' ! -path '*/#recycle/*' -print0)

echo "expenze: $neu neu hochgeladen, $bekannt schon bekannt, $fehler Fehler"
[ "$fehler" -eq 0 ]
`;

// Für Windows PowerShell 5.1 und PowerShell 7: kein „??“, kein „? :“, kein „&&“; Upload über HttpClient,
// weil Invoke-WebRequest multipart erst ab Version 6 kann.
const POWERSHELL_TEMPLATE = String.raw`# expenze: lädt neue Kontoauszüge aus einem Ordner hoch (PDF, CSV, MT940, CAMT.052).
# Upload-Token „@@NAME@@“, erzeugt am @@DATE@@.
#
# Was der Server schon kennt, wird übersprungen; die Dateien im Ordner bleiben, wie sie sind.
# Das Token steht in dieser Datei. Es kann nur Dateien einreichen, nichts lesen – leg die Datei
# trotzdem dort ab, wo nur du sie lesen kannst.
#
# Aufruf:    powershell -ExecutionPolicy Bypass -File .\expenze-upload.ps1 [-Ordner C:\Pfad]
# Zeitplan:  einmalig in der Eingabeaufforderung, z. B. für montags um 7 Uhr:
#            schtasks /Create /SC WEEKLY /D MON /ST 07:00 /TN "expenze Upload" /TR "powershell -NoProfile -ExecutionPolicy Bypass -File C:\Pfad\expenze-upload.ps1"
param([string]$Ordner = @@FOLDER@@)

$ErrorActionPreference = 'Stop'
$ExpenzeUrl = @@URL@@
$ExpenzeToken = @@TOKEN@@
$MaxBytes = 20MB

if (-not (Test-Path -LiteralPath $Ordner -PathType Container)) {
  [Console]::Error.WriteLine("expenze: Ordner nicht gefunden: $Ordner")
  exit 2
}

# 0 = Vorgabe des Systems, die TLS 1.2 und neuer schon kann. Nur eine ältere, feste Vorgabe wird um TLS 1.2 ergänzt
if ([int][Net.ServicePointManager]::SecurityProtocol -ne 0) {
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
}
Add-Type -AssemblyName System.Net.Http
$client = New-Object System.Net.Http.HttpClient
$client.Timeout = [TimeSpan]::FromMinutes(5)
$client.DefaultRequestHeaders.Authorization = New-Object System.Net.Http.Headers.AuthenticationHeaderValue -ArgumentList 'Bearer', $ExpenzeToken

$endungen = '.pdf', '.csv', '.sta', '.mta', '.xml'
# Unterordner ohne Zugriff (z. B. „System Volume Information“) werden ausgelassen, statt den Lauf zu beenden
$dateien = @(Get-ChildItem -LiteralPath $Ordner -Recurse -File -ErrorAction SilentlyContinue | Where-Object {
  ($endungen -contains $_.Extension.ToLower()) -and (-not $_.Name.StartsWith('.')) -and ($_.FullName -notmatch '[\\/](@eaDir|#recycle)[\\/]')
})

$neu = 0; $bekannt = 0; $fehler = 0
foreach ($datei in $dateien) {
  if ($datei.Length -gt $MaxBytes) {
    Write-Warning "übersprungen (größer als 20 MB): $($datei.FullName)"
    continue
  }
  try {
    $hash = (Get-FileHash -LiteralPath $datei.FullName -Algorithm SHA256).Hash.ToLower()
  } catch {
    Write-Warning "nicht lesbar: $($datei.FullName)"
    $fehler++
    continue
  }

  try {
    $antwort = $client.GetAsync("$ExpenzeUrl/api/upload/known/$hash").GetAwaiter().GetResult()
  } catch {
    [Console]::Error.WriteLine("expenze: $ExpenzeUrl ist nicht erreichbar.")
    exit 4
  }
  $status = [int]$antwort.StatusCode
  if ($status -eq 200) { $bekannt++; continue }
  if ($status -eq 401) {
    [Console]::Error.WriteLine('expenze: Das Upload-Token ist ungültig oder wurde widerrufen.')
    exit 3
  }
  if ($status -ne 404) {
    [Console]::Error.WriteLine("expenze: unerwartete Antwort ($status)")
    exit 4
  }

  # Erst jetzt in den Speicher lesen: Bekannte Dateien werden nur für den Hash gelesen
  try {
    $bytes = [IO.File]::ReadAllBytes($datei.FullName)
  } catch {
    Write-Warning "nicht lesbar: $($datei.FullName)"
    $fehler++
    continue
  }
  # Dateiname als filename*=utf-8''…: so kommen auch Umlaute richtig an
  $teil = New-Object System.Net.Http.ByteArrayContent -ArgumentList @(, $bytes)
  $kopf = New-Object System.Net.Http.Headers.ContentDispositionHeaderValue -ArgumentList 'form-data'
  $kopf.Name = '"files"'
  $kopf.FileNameStar = $datei.Name
  $teil.Headers.ContentDisposition = $kopf
  $inhalt = New-Object System.Net.Http.MultipartFormDataContent
  $inhalt.Add($teil)
  try {
    $antwort = $client.PostAsync("$ExpenzeUrl/api/upload", $inhalt).GetAwaiter().GetResult()
    $status = [int]$antwort.StatusCode
    $text = $antwort.Content.ReadAsStringAsync().GetAwaiter().GetResult()
  } catch {
    $status = 0
    $text = $_.Exception.Message
  }
  if ($status -eq 200) {
    $neu++
    Write-Output "hochgeladen: $($datei.FullName)"
  } else {
    $fehler++
    Write-Warning "Fehler ($status) bei $($datei.FullName): $text"
  }
}

Write-Output "expenze: $neu neu hochgeladen, $bekannt schon bekannt, $fehler Fehler"
if ($fehler -gt 0) { exit 1 }
`;

export function renderUploadScript(o: { kind?: ScriptKind; baseUrl: string; token: string; tokenName: string; folder: string }): string {
  const powershell = o.kind === 'powershell';
  const quote = powershell ? psq : shq;
  const values: Record<string, string> = {
    NAME: o.tokenName.replace(LINE_BREAKS, ' '),
    DATE: new Date().toISOString().slice(0, 10),
    URL: quote(o.baseUrl),
    TOKEN: quote(o.token),
    FOLDER: powershell ? folderForPowerShell(o.folder) : folderForBash(o.folder),
  };
  const script = (powershell ? POWERSHELL_TEMPLATE : BASH_TEMPLATE).replace(/@@([A-Z]+)@@/g, (_m, key: string) => values[key] ?? '');
  // Windows PowerShell 5.1 liest Skripte ohne BOM in der ANSI-Codepage: Umlaute im Ordnernamen gingen sonst kaputt
  return powershell ? `\ufeff${script.replace(/\n/g, '\r\n')}` : script;
}
