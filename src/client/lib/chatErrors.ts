/** Technische Fehler (HTTP-Status, Netzwerk) in verständliche Hinweise übersetzen. */
export function chatErrorText(error: Error): string {
  const m = error.message || '';
  if (/401|403|api.?key|unauthori/i.test(m)) return 'Der KI-Anbieter hat den API-Key abgelehnt. Bitte in den Einstellungen prüfen.';
  if (/402|credit|insufficient/i.test(m)) return 'Beim KI-Anbieter ist kein Guthaben mehr vorhanden.';
  if (/429|rate/i.test(m)) return 'Zu viele Anfragen in kurzer Zeit. Bitte gleich noch einmal versuchen.';
  if (/failed to fetch|network|load failed/i.test(m)) return 'Keine Verbindung zum Server. Bitte Verbindung prüfen und noch einmal senden.';
  if (/HTTP error|status/i.test(m)) return 'Der Assistent hat nicht geantwortet. Bitte noch einmal versuchen.';
  return m || 'Das hat nicht geklappt. Bitte noch einmal senden.';
}
