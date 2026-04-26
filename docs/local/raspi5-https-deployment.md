# Raspberry Pi 5 HTTPS Deployment

Diese Anleitung beschreibt ein lokales Raspberry-Pi-5-Deployment mit Docker Compose, SQLite unter `/srv/expenze/data` und Caddy als HTTPS-Reverse-Proxy.

Die App wird dabei nicht direkt ins LAN veroeffentlicht. Caddy ist der einzige LAN-Einstieg. In dieser Anleitung wird die App im Browser exakt ueber `https://expenze.home.arpa:8443` geoeffnet.

## Voraussetzungen

- Raspberry Pi 5 mit Linux arm64
- Docker und Docker Compose Plugin
- Repository auf dem Raspberry Pi
- Lokale OpenAI-kompatible KI-API im eigenen LAN, zum Beispiel llama.cpp

Finanzdaten koennen in KI-Prompts enthalten sein. `AI_BASE_URL` darf deshalb nur auf eine vertrauenswuerdige lokale oder LAN-interne API zeigen, nicht auf einen externen Modellanbieter.

## DNS oder hosts-Eintrag

Der Caddyfile verwendet den lokalen Namen:

```text
expenze.home.arpa
```

Richte im lokalen DNS, Router oder Pi-hole einen A-Record auf die IP-Adresse des Raspberry Pi ein.

Beispiel:

```text
expenze.home.arpa -> 192.168.1.50
```

Alternativ kann auf einzelnen Clients ein hosts-Eintrag gesetzt werden.

Linux/macOS:

```text
192.168.1.50 expenze.home.arpa
```

Windows:

```text
192.168.1.50 expenze.home.arpa
```

Wichtig fuer Passkeys: Der hosts- oder DNS-Eintrag muss auf die Raspberry-Pi-IP zeigen. Der Name im Browser muss exakt `expenze.home.arpa` sein; oeffne die App fuer dieses Setup nicht ueber die IP-Adresse.

## .env fuer HTTPS

Lege auf dem Raspberry Pi eine `.env` aus `.env.template` an. Trage keine echten Secrets in Git ein.

Empfohlene Werte fuer dieses HTTPS-Setup:

```env
DATABASE_URL="file:./data/banking.db"
BETTER_AUTH_SECRET="<mindestens-32-zeichen-zufaellig>"
BETTER_AUTH_URL="https://expenze.home.arpa:8443"
BETTER_AUTH_TRUSTED_ORIGINS="https://expenze.home.arpa:8443"
PASSKEY_RP_ID="expenze.home.arpa"
PASSKEY_RP_NAME="expenze"

AI_BASE_URL="http://192.168.1.60:8080/v1"
AI_API_KEY="local"
AI_MODEL="<llama-cpp-model-name>"
```

`BETTER_AUTH_URL` muss exakt die HTTPS-Adresse enthalten, unter der der Browser die App oeffnet: `https://expenze.home.arpa:8443`.

`BETTER_AUTH_TRUSTED_ORIGINS` sollte fuer dieses Setup mindestens exakt `https://expenze.home.arpa:8443` enthalten. Wenn du zusaetzliche lokale Testadressen verwendest, fuege sie kommasepariert hinzu.

`PASSKEY_RP_ID` ist die WebAuthn Relying Party ID. Sie darf kein Protokoll und keinen Port enthalten. Fuer `https://expenze.home.arpa:8443` ist der richtige Wert deshalb `expenze.home.arpa`.

`PASSKEY_RP_NAME` ist nur der Anzeigename, den Betriebssystem und Browser beim Anlegen des Passkeys zeigen.

Passkey-Registrierung ist empfindlich gegen abweichende Origins. Diese Werte muessen zusammenpassen:

- Browser-Adresse: `https://expenze.home.arpa:8443`
- `BETTER_AUTH_URL`: `https://expenze.home.arpa:8443`
- `BETTER_AUTH_TRUSTED_ORIGINS`: enthaelt `https://expenze.home.arpa:8443`
- `PASSKEY_RP_ID`: `expenze.home.arpa`

Erzeuge `BETTER_AUTH_SECRET` lokal, zum Beispiel:

```bash
openssl rand -hex 32
```

## Lokale KI mit llama.cpp

Starte llama.cpp so, dass die OpenAI-kompatible API im LAN erreichbar ist.

Beispiel auf einem separaten lokalen Host:

```bash
llama-server --host 0.0.0.0 --port 8080 --model /pfad/zum/model.gguf
```

Dann in `.env`:

```env
AI_BASE_URL="http://192.168.1.60:8080/v1"
AI_API_KEY="local"
AI_MODEL="<llama-cpp-model-name>"
```

Der Wert von `AI_MODEL` muss zu dem Namen passen, den dein lokaler OpenAI-kompatibler Server erwartet. Manche lokale Server pruefen `AI_API_KEY` nicht; in diesem Fall ist ein Platzhalter wie `local` ausreichend.

## Datenverzeichnis vorbereiten

Erstelle das persistente Datenverzeichnis auf dem Raspberry Pi:

```bash
sudo install -d -m 750 /srv/expenze/data
```

Die Compose-Datei bindet dieses Verzeichnis nach `/app/data` im Container ein.

## Erste Datenbankeinrichtung

Baue zuerst das Image lokal auf dem Raspberry Pi:

```bash
docker compose --env-file .env -f docker-compose.rpi.yml build
```

Beim ersten Start muss das SQLite-Schema angelegt werden. Fuehre das danach mit der Raspberry-Pi-Compose-Datei aus:

```bash
docker compose --env-file .env -f docker-compose.rpi.yml run --rm expenze npm run db:push
```

Dieser Befehl verwendet `prisma db push` ohne `--accept-data-loss`. Fuehre destruktive Datenbankbefehle nur nach Backup und bewusster Pruefung aus.

## Starten und Stoppen

Wenn sich der Code oder der Dockerfile geaendert hat, baue das Image neu:

```bash
docker compose --env-file .env -f docker-compose.rpi.yml build
```

Starten:

```bash
docker compose --env-file .env -f docker-compose.rpi.yml up -d
```

Logs ansehen:

```bash
docker compose --env-file .env -f docker-compose.rpi.yml logs -f
```

Stoppen:

```bash
docker compose --env-file .env -f docker-compose.rpi.yml down
```

Caddy bleibt der einzige LAN-Einstieg. Der `expenze`-Service hat kein `ports:` Mapping und ist nur im internen Compose-Netz fuer Caddy erreichbar.

## Lokales Caddy-Zertifikat vertrauen

`tls internal` erstellt eine lokale Caddy-CA. Browser vertrauen dieser CA erst, wenn ihr Root-Zertifikat auf dem Client installiert wurde.

Nach dem ersten Start kannst du das Root-Zertifikat aus dem Caddy-Container holen:

```bash
docker compose --env-file .env -f docker-compose.rpi.yml cp caddy:/data/caddy/pki/authorities/local/root.crt ./caddy-local-root.crt
```

Installiere `caddy-local-root.crt` danach auf jedem Client, der `https://expenze.home.arpa` ohne Zertifikatswarnung oeffnen soll.

macOS:

```bash
sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain caddy-local-root.crt
```

Debian/Ubuntu:

```bash
sudo cp caddy-local-root.crt /usr/local/share/ca-certificates/expenze-caddy-local-root.crt
sudo update-ca-certificates
```

Windows:

Importiere `caddy-local-root.crt` in "Trusted Root Certification Authorities" fuer den lokalen Computer oder Benutzer.

Firefox kann je nach Einstellung einen eigenen Zertifikatsspeicher verwenden. Importiere das Zertifikat dort separat, falls Firefox dem Systemzertifikat nicht vertraut.

Bewahre das Root-Zertifikat lokal auf und committe es nicht.

## Sicherheitsnotizen

- Keine `.env`, Datenbanken, Uploads oder Backups committen.
- Keine echten API-Keys oder Auth-Secrets in Beispiel- oder Doku-Dateien eintragen.
- Kein Docker-Socket-Mount verwenden.
- Port 3000 der App nicht direkt ins LAN mappen.
- Caddy ist in diesem Setup der einzige Dienst mit Host-Port-Mapping.
