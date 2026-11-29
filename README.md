# Taxi Licenses: backend e database

API NestJS/Fastify con PostgreSQL e Drizzle. Il portale consente consultazione pubblica, creazione e modifica dei propri annunci e gestione di fino a 10 veicoli per licenza. Targa, chilometraggio e foto sono tutti facoltativi, anche singolarmente.

L'autenticazione usa il pattern BFF: Keycloak comunica i token soltanto al backend, che li conserva cifrati in PostgreSQL. Il browser riceve un identificatore di sessione casuale in un cookie HttpOnly; il database conserva soltanto l'hash di quell'identificatore. Il frontend mantiene in memoria il profilo pubblico e il token CSRF, senza access token o refresh token nel browser.

## Avvio locale

Servono Node.js 22.13 o successivo e PostgreSQL. Docker Compose può avviare PostgreSQL e Keycloak locali con volumi persistenti; il backend e il frontend si avviano nei rispettivi terminali.

Dalla cartella principale:

```powershell
docker compose up -d postgres keycloak
```

Dalla cartella `taxi_licenses_be`:

```powershell
npm ci
if (!(Test-Path .env)) { Copy-Item .env.example .env }
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
```

Copiare il valore generato in `AUTH_SESSION_ENCRYPTION_KEY` del proprio `.env`. Compilare `KEYCLOAK_CLIENT_SECRET` dopo la configurazione del client descritta sotto. Non sovrascrivere un `.env` esistente: confrontare le variabili con `.env.example`.

```powershell
npm run db:migrate
npm run db:seed
npm run start:dev
```

`db:seed` inserisce le regioni e città greche mancanti e può essere ripetuto senza duplicarle o sostituire i record esistenti. Il backend ascolta su `http://localhost:3000`.

## Docker

Il `Dockerfile` contiene target distinti per sviluppo (`dev`), migrazioni (`migration`) e produzione (`prod`). Dalla cartella principale del repository:

```sh
docker compose up --build
```

Compose avvia PostgreSQL e Keycloak, applica le migrazioni e il seed con un container temporaneo, quindi avvia backend e frontend. Il sito è disponibile su `http://localhost:5173`, il backend su `http://localhost:3000` e Keycloak su `http://localhost:8080`. Il backend di sviluppo usa hot reload tramite il volume del sorgente.

### Stack applicativo di produzione

Il file `../docker-compose.prod.yml` usa i target Docker `prod` per backend e frontend, non monta il codice sorgente e non avvia processi di sviluppo. PostgreSQL è esterno e ospita due database con utenti distinti: uno per l'applicazione e uno per Keycloak. Keycloak viene costruito come immagine ottimizzata con tema e configurazione iniziale del realm inclusi.

Creare `../.env.production` partendo da `../.env.production.example`, sostituire tutti i placeholder e avviare dalla directory principale:

```powershell
docker compose --env-file .env.production -f docker-compose.prod.yml up -d --build
```

Per impostazione predefinita il frontend resta esposto soltanto su `127.0.0.1:8080` e Keycloak su `127.0.0.1:8081`, pronti per essere pubblicati da un reverse proxy TLS. Il backend è raggiungibile esclusivamente dalla rete Docker interna. Le migrazioni vengono completate prima dell'avvio del backend.

`KEYCLOAK_DB_URL` deve essere una URL JDBC PostgreSQL cifrata, preferibilmente con `sslmode=verify-full`. Il database e l'utente Keycloak devono essere separati da quelli applicativi. `KEYCLOAK_ADMIN_PASSWORD`, `KEYCLOAK_CLIENT_SECRET` e le password dei database sono segreti e non devono essere salvati nel repository. L'account bootstrap serve soltanto a creare il primo amministratore e va sostituito o disabilitato dopo la configurazione iniziale.

Il backend usa `KEYCLOAK_BASE_URL` per redirect browser e issuer OIDC, mentre `KEYCLOAK_INTERNAL_BASE_URL` permette le chiamate server-to-server al servizio Keycloak nella rete Docker.

Per costruire la sola immagine di produzione:

```sh
docker build --target prod -t taxi-licenses-backend ./taxi_licenses_be
```

L'immagine finale contiene soltanto output compilato e dipendenze runtime, viene eseguita come utente non privilegiato ed espone un health check sulla porta 3000. Le migrazioni devono essere eseguite come passaggio separato prima dell'avvio della nuova versione.

Dalla cartella `taxi_licenses_fe`, in un altro terminale:

```powershell
npm ci
if (!(Test-Path .env)) { Copy-Item .env.example .env }
npm run dev
```

Aprire `http://localhost:5173`. Vite inoltra `/api/*` al backend rimuovendo `/api`. Usare `localhost` coerentemente per frontend, API e Keycloak: alternarlo con `127.0.0.1` cambia l'host dei cookie. Le porte non fanno parte dell'host dei cookie, quindi il callback locale sulla porta 3000 può usare la stessa sessione del proxy sulla porta 5173.

Docker Compose legge eventuali variabili dal `.env` della cartella principale, mentre il backend legge `taxi_licenses_be/.env`: in caso di credenziali PostgreSQL personalizzate, i valori devono coincidere. Le credenziali admin/admin di Keycloak nel compose servono soltanto allo sviluppo locale.

## Configurazione Keycloak

Aprire `http://127.0.0.1:8080`, accedere alla console amministrativa e creare il realm `taxi-licenses`. In locale il backend usa esplicitamente IPv4 per evitare che Node risolva `localhost` come `::1`, mentre Docker ascolta su `127.0.0.1`. Creare un client OpenID Connect con queste impostazioni:

| Impostazione | Valore locale |
| --- | --- |
| Client ID | `taxi-licenses-bff` |
| Client authentication | On: client confidential |
| Standard flow | On |
| Implicit flow, Direct access grants, Service accounts | Off |
| Require DPoP bound tokens | Off |
| Valid redirect URIs | `http://localhost:3000/auth/oidc/redirect` |
| Proof Key for Code Exchange Code Challenge Method | `S256` nelle impostazioni avanzate |
| Client scopes | `profile` ed `email` disponibili per il client |

Dalla scheda Credentials copiare il client secret in `KEYCLOAK_CLIENT_SECRET`. Non inserire questo valore nelle variabili `VITE_*`. Creare un utente di prova con email e password; verificare l'email nel provider se si deve collegare un account già esistente nel database locale. L'identità persistente è il subject Keycloak; un account legacy con la stessa email si collega soltanto se Keycloak la dichiara verificata.

Il compose monta anche il tema di login `taxi-licenses`, allineato ai colori e ai componenti del frontend. Dopo il primo avvio, nel realm `taxi-licenses` aprire **Realm settings → Themes**, scegliere `taxi-licenses` come **Login theme** e salvare. Il tema eredita i template mantenuti da Keycloak e personalizza login, registrazione, recupero password, OTP ed errori senza duplicare i file FreeMarker.

Il callback OIDC è sul **backend**. `/auth/callback` è invece la pagina del frontend raggiunta dopo che il backend ha completato il login. Non registrarla come redirect URI OIDC del client.

Queste impostazioni usano le funzionalità descritte nella [guida amministrativa Keycloak](https://www.keycloak.org/docs/latest/server_admin/) e nella [guida ai container Keycloak](https://www.keycloak.org/server/containers).

## Configurazione e distribuzione

`.env.example` contiene tutte le variabili supportate. In particolare:

- `FRONTEND_ORIGIN` è una singola origine esatta autorizzata per CORS e per le richieste che modificano dati.
- `BACKEND_ORIGIN` è l'origine pubblica del backend; `KEYCLOAK_REDIRECT_URI` deve risolversi sulla stessa origine.
- `AUTH_SESSION_ENCRYPTION_KEY` deve contenere 32 byte casuali in base64 e rimanere stabile fra riavvii e repliche. Il suo cambio invalida la possibilità di decifrare le sessioni esistenti; conservarla come segreto di distribuzione.
- `AUTH_SESSION_TTL_SECONDS` è il limite assoluto della sessione BFF. La scadenza Keycloak può terminarla prima.
- In produzione usare HTTPS e `AUTH_COOKIE_SECURE=true`; il nome predefinito diventa `__Host-taxi_session`, con `Path=/` e senza Domain.
- `AUTH_COOKIE_SAMESITE=lax` è adatto a frontend e backend sullo stesso sito. Evitare una distribuzione che dipenda dai cookie di terze parti. `none` richiede Secure.
- `TRUST_PROXY` vale `false` senza proxy. Dietro un proxy contiene soltanto i suoi IP o CIDR espliciti, separati da virgole, per esempio `127.0.0.1,::1`; `true` e le reti catch-all sono rifiutati perché renderebbero falsificabile l'indirizzo usato dal rate limiting.
- In produzione `DB_HOST`, `DB_USER`, `DB_PASSWORD` e `DB_NAME` sono obbligatori; il ruolo amministrativo `postgres` e la password predefinita sono rifiutati. `DB_SSL` deve essere `true`; `DB_SSL_CA_FILE` può indicare la CA privata del server PostgreSQL.

Per un frontend e BFF pubblicati insieme su `https://taxi.example`, mantenere `VITE_API_URL=/api` e configurare il reverse proxy affinché rimuova `/api` quando inoltra le richieste al backend:

```dotenv
NODE_ENV=production
FRONTEND_ORIGIN=https://taxi.example
BACKEND_ORIGIN=https://taxi.example
KEYCLOAK_REDIRECT_URI=/api/auth/oidc/redirect
KEYCLOAK_BASE_URL=https://login.example
AUTH_COOKIE_SECURE=true
AUTH_COOKIE_SAMESITE=lax
```

Registrare in Keycloak il redirect URI pubblico `https://taxi.example/api/auth/oidc/redirect`. Il proxy deve instradare `/api/*` prima del fallback SPA; il frontend deve poter servire direttamente `/auth/callback` e le pagine di modifica. Non registrare l'indirizzo interno del backend in Keycloak.

Per API separate sullo stesso sito, ad esempio `https://api.taxi.example`, impostare quella origine in `BACKEND_ORIGIN` e `VITE_API_URL`, con callback pubblico `https://api.taxi.example/auth/oidc/redirect`. Il frontend invia sempre le credenziali cookie e l'origine configurata deve coincidere con quella effettivamente aperta nel browser.

Eseguire `npm run build` e `npm run start:prod` per il backend compilato. Il reverse proxy deve consentire immagini fino a 5 MiB e non memorizzare in cache le risposte autenticate. Il server limita i JSON a 256 KiB e applica rate limiting globale e limiti più stretti a login/upload. Le foto sono salvate in PostgreSQL insieme ai metadati: includerle nella pianificazione di backup e spazio disco.

## Migrazioni e dati esistenti

Usare le migrazioni versionate con `npm run db:migrate`. Non sostituirle con `db:push` su un database con dati da conservare. `db:generate` serve allo sviluppo quando cambia lo schema, non è un passo necessario per l'installazione.

`0000_initial_schema.sql` definisce direttamente lo schema completo usato dal primo rilascio in produzione. Lo storico delle migrazioni di sviluppo è stato consolidato prima del lancio, quando non esistevano ancora dati di produzione. Dopo il primo rilascio questa baseline non deve essere riscritta: ogni modifica successiva richiederà una nuova migrazione incrementale.

Fare un backup prima dell'aggiornamento. Un database creato in passato soltanto con `db:push`, senza lo storico `drizzle.__drizzle_migrations`, richiede l'allineamento della baseline prima di eseguire le migrazioni: non eseguire alla cieca la migrazione iniziale su tabelle già presenti. Eventuali dati preesistenti incompatibili con i nuovi vincoli (prezzi negativi o proprietari non validi) devono essere corretti prima dell'aggiornamento.

Gli annunci legacy con `owner_user_id` nullo restano consultabili, ma non modificabili da un utente arbitrario. L'eventuale assegnazione a un account richiede una verifica esplicita del proprietario; il login non rivendica automaticamente annunci privi di proprietario.

## Contratto HTTP

| Metodo e percorso backend | Comportamento |
| --- | --- |
| `GET /auth/login` | Restituisce `{ loginUrl }` e imposta un cookie temporaneo OIDC HttpOnly |
| `GET /auth/oidc/redirect` | Valida state/PKCE, crea la sessione e torna al frontend |
| `GET /auth/me` | Restituisce `{ user, csrfToken }`; 401 senza sessione valida |
| `POST /auth/logout` | Revoca la sessione corrente e cancella i cookie |
| `POST /auth/logout-all` | Revoca le sessioni BFF dell'account autenticato |
| `GET /cities?lang=en` | Città; lingua `en` oppure `el` |
| `GET /licenses?page=1&limit=12` | Elenco pubblico `{ items, total, page, limit }`; massimo 100 per pagina |
| `GET /licenses?mine=true` | Elenco dello stesso formato, filtrato sul proprietario autenticato |
| `GET /licenses/:id` | Dettaglio pubblico con veicoli e URL delle foto |
| `POST /licenses` | Crea un annuncio dell'utente autenticato |
| `PATCH /licenses/:id` | Modifica i dati e/o veicoli del proprio annuncio |
| `DELETE /licenses/:id` | Elimina il proprio annuncio, veicoli e foto; risposta 204 |
| `PUT /licenses/:id/vehicles/:vehicleId/photo` | Carica o sostituisce una foto, solo per il proprietario |
| `GET /licenses/:id/vehicles/:vehicleId/photo` | Foto WebP pubblica, con ETag e risposta 304 se invariata |
| `DELETE /licenses/:id/vehicles/:vehicleId/photo` | Rimuove la foto del proprio veicolo; risposta 204 |

I percorsi della tabella sono quelli interni del backend. Il frontend li richiama sotto `/api` quando usa il proxy.

Le richieste autenticate usano `credentials: 'include'`. Le modifiche richiedono l'header `X-CSRF-Token`, ottenuto da `/auth/me`, e un header Origin corrispondente a `FRONTEND_ORIGIN`. Il browser imposta Origin automaticamente; un client di test deve fornirlo. Il rinnovo dei token avviene nel backend quando necessario e serializza le richieste concorrenti sulla stessa sessione. Le risposte di autenticazione, compresi errori e redirect, hanno `Cache-Control: no-store`.

Esempio di creazione:

```json
{
  "cityCode": "F_HUyuU",
  "status": "active",
  "email": "owner@example.com",
  "vehicles": [
    { "plate": "ABC 1234", "mileage": 125000 },
    { "mileage": 0 }
  ]
}
```

`cityCode` deve corrispondere a una città restituita da `/cities`. `status` ammette solo `active` (attiva) e `inactive` (non attiva). È richiesto almeno un contatto fra email, telefono o profili social. Prezzo, data, descrizione e veicoli sono facoltativi. Il chilometraggio è un intero non negativo; il prezzo ha al massimo due decimali. La data, se indicata, deve essere valida e non futura. Un valore `null` consente di cancellare un campo facoltativo in modifica.

Eseguire `npm run db:migrate` prima di avviare una nuova versione del backend e aggiornare insieme il frontend. Dopo il primo rilascio, le migrazioni già applicate non devono essere modificate o eliminate.

In `PATCH`, omettere `vehicles` lascia invariati i veicoli. Inviarlo sostituisce l'elenco: conservare gli `id` restituiti dal backend per i veicoli esistenti, omettere `id` per quelli nuovi, escludere dall'elenco quelli da eliminare. `vehicles: []` rimuove tutti i veicoli e le rispettive foto. Gli ID devono essere unici e appartenere a quell'annuncio; `ownerUserId`, URL foto arbitrari e altri campi estranei vengono rifiutati.

Dopo il salvataggio JSON, usare gli ID restituiti per caricare le foto con una richiesta separata:

```ts
await fetch(`${apiBase}/licenses/${license.id}/vehicles/${vehicle.id}/photo`, {
  method: 'PUT',
  credentials: 'include',
  headers: { 'Content-Type': file.type, 'X-CSRF-Token': csrfToken },
  body: file,
});
```

Il corpo contiene i byte del file, senza multipart o base64. Sono ammessi JPEG, PNG e WebP fino a 5 MiB e 40 megapixel, non animati. Il backend verifica e ricodifica l'immagine in WebP, rimuove i metadati EXIF/GPS e la ridimensiona entro 1600×1600. La foto rimane facoltativa: il frontend segnala separatamente eventuali upload falliti per consentire di riprovarli senza ricreare l'annuncio.

## Verifiche

```powershell
npm run lint
npm run build
npm test -- --runInBand
npm run test:e2e -- --runInBand
```

La suite HTTP usa Fastify `inject` con controller, guardie, validazione, CORS, cookie e decodifica immagini reali. I confini di persistenza/autenticazione esterna sono simulati: non richiede un server Keycloak o PostgreSQL.

Per le integrazioni PostgreSQL, creare un database dedicato il cui nome termini con `_test`, quindi:

```powershell
$env:TEST_DATABASE_URL = 'postgresql://postgres:postgres@localhost:5432/taxi_licenses_test'
npm run test:db -- --runInBand
```

La suite `test:db` applica le migrazioni e usa esclusivamente il database di test indicato; non usare il database dell'applicazione. Verifica transazioni, proprietà, veicoli/foto, rinnovi concorrenti e revoca delle sessioni. Il login interattivo richiede inoltre Keycloak configurato e raggiungibile dal browser e dal backend.
