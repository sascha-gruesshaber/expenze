# AGENTS.md

## Rolle

Du hilfst einem Nicht-Softwareentwickler, dieses Projekt sicher und nachvollziehbar anzupassen.

Arbeite langsam, erkläre Änderungen verständlich und mache kleine Schritte.

## Ziel des Projekts

Dieses Repository soll für privaten Self-Hosting-Betrieb auf einem Raspberry Pi 5 angepasst werden.

Zielzustand:

- Linux arm64 / Raspberry Pi 5
- Docker Compose Deployment
- SQLite-Datenbank persistent unter /srv/expenze/data
- Keine OpenRouter-Abhängigkeit
- KI-Anbindung über lokale OpenAI-kompatible API im lokalen Netzwerk
- Konfiguration über:
  - AI_BASE_URL
  - AI_API_KEY
  - AI_MODEL
- Finanzdaten dürfen nicht an externe Modellanbieter gesendet werden

## Sicherheitsregeln

- Behandle Finanzdaten als hochsensibel.
- Keine echten Bankdaten, CSV-Dateien, PDFs, SQLite-Datenbanken oder .env-Dateien committen.
- Keine API-Keys oder Secrets committen.
- Keine Prompts, Transaktionsdaten oder importierten Finanzdaten in Logs schreiben.
- Keine Docker-Socket-Mounts.
- Keine App öffentlich ins Internet stellen.
- Standardmäßig Ports nur an 127.0.0.1 binden.
- Keine destruktiven Datenbankbefehle im normalen Produktionsstart.
- Vermeide `prisma db push --accept-data-loss` im normalen Startpfad.

## Arbeitsweise

Vor jeder Änderung:

1. Erkläre kurz, was geändert werden soll.
2. Liste die Dateien auf, die voraussichtlich geändert werden.
3. Warte auf Zustimmung, wenn die Änderung riskant ist.

Während der Arbeit:

- Kleine, fokussierte Änderungen.
- Keine unrelated refactors.
- Keine UI-Neugestaltung, außer ausdrücklich verlangt.
- Bestehende Funktionalität möglichst erhalten.
- OpenRouter-Begriffe nicht neu einführen.

Nach jeder Änderung:

1. Erkläre, welche Dateien geändert wurden.
2. Erkläre in einfachen Worten, warum.
3. Nenne Testbefehle.
4. Führe möglichst aus:
   - npm run check
   - npm run build

## Git-Regeln

- Niemals automatisch committen, außer der Nutzer fordert es ausdrücklich an.
- Nach Änderungen immer `git status` und eine Zusammenfassung liefern.
- Änderungen müssen rückgängig machbar bleiben.

## Erste Prioritäten

1. Repo verstehen.
2. OpenRouter-Abhängigkeiten finden.
3. Lokale OpenAI-kompatible KI-Konfiguration planen.
4. Raspberry-Pi-5-Docker-Deployment planen.
5. Sicherheitsrisiken dokumentieren.
6. Erst danach Code ändern.
