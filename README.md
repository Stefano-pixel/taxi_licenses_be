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
npm run db:init
npm run start:dev
```

Il backend ascolta su `http://localhost:3000`. Il vecchio comando di seed delle citta e stato rimosso; nessun dato viene importato automaticamente.

## Docker

Il `Dockerfile` contiene target distinti per sviluppo (`dev`), inizializzazione schema (`migration`, nome del target mantenuto per compatibilita con Docker Compose) e produzione (`prod`). Dalla cartella principale del repository:

```sh
docker compose up --build
```

Compose avvia PostgreSQL e Keycloak, crea lo schema su un database vuoto con un container temporaneo, senza seed, quindi avvia backend e frontend. Il sito è disponibile su `http://localhost:5173`, il backend su `http://localhost:3000` e Keycloak su `http://localhost:8080`. Il backend di sviluppo usa hot reload tramite il volume del sorgente.

### Stack applicativo di produzione

Il file `../docker-compose.prod.yml` usa i target Docker `prod` per backend e frontend, non monta il codice sorgente e non avvia processi di sviluppo. PostgreSQL è esterno e ospita due database con utenti distinti: uno per l'applicazione e uno per Keycloak. Keycloak viene costruito come immagine ottimizzata con tema e configurazione iniziale del realm inclusi.

Creare `../.env.production` partendo da `../.env.production.example`, sostituire tutti i placeholder e avviare dalla directory principale:

```powershell
docker compose --env-file .env.production -f docker-compose.prod.yml up -d --build
```

Per impostazione predefinita il frontend resta esposto soltanto su `127.0.0.1:8080` e Keycloak su `127.0.0.1:8081`, pronti per essere pubblicati da un reverse proxy TLS. Il backend è raggiungibile esclusivamente dalla rete Docker interna. L'inizializzazione dello schema precede l'avvio del backend e richiede un database vuoto.

`KEYCLOAK_DB_URL` deve essere una URL JDBC PostgreSQL cifrata, preferibilmente con `sslmode=verify-full`. Il database e l'utente Keycloak devono essere separati da quelli applicativi. `KEYCLOAK_ADMIN_PASSWORD`, `KEYCLOAK_CLIENT_SECRET` e le password dei database sono segreti e non devono essere salvati nel repository. L'account bootstrap serve soltanto a creare il primo amministratore e va sostituito o disabilitato dopo la configurazione iniziale.

Il backend usa `KEYCLOAK_BASE_URL` per redirect browser e issuer OIDC, mentre `KEYCLOAK_INTERNAL_BASE_URL` permette le chiamate server-to-server al servizio Keycloak nella rete Docker.

Per costruire la sola immagine di produzione:

```sh
docker build --target prod -t taxi-licenses-backend ./taxi_licenses_be
```

L'immagine finale contiene soltanto output compilato e dipendenze runtime, viene eseguita come utente non privilegiato ed espone un health check sulla porta 3000. Per il primo avvio, creare lo schema sul database vuoto tramite il target di inizializzazione separato.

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

## Creazione dello schema

Lo schema iniziale completo è `database-schema.sql`, allineato ai tipi Drizzle in `src/database/schema`. Include `taxi_base_settlements`, i trigger contro le sovrapposizioni territoriali e le tre colonne `display_name_*`. Le due precedenti migrazioni di sviluppo sono state consolidate e rimosse; i bundle storici restano invariati.

Eseguire `npm run db:init` su un database vuoto: crea tabelle, vincoli, indici, funzione e trigger in una transazione, senza importare dati. Verifica la compatibilità con Drizzle prima del commit. Su uno schema già compatibile non modifica nulla; su uno schema parziale o incompatibile fallisce senza correggerlo o cancellarlo. Il database locale già popolato va conservato. L'inizializzazione dello schema e il popolamento dei dati sono passaggi distinti.

`npm run db:push` resta uno strumento di sviluppo: non sostituisce `db:init`, perché Drizzle non descrive i trigger SQL territoriali. Non usarlo per inizializzare un ambiente distribuito. Dopo il primo rilascio, le modifiche a database persistenti richiederanno migrazioni versionate; non si applicherà nuovamente lo schema iniziale sopra i dati. Gli script di seed manuali non vengono eseguiti automaticamente: il backend usa invece il pacchetto nazionale descritto sotto.

Verifica riproducibile, esclusivamente su PostgreSQL temporaneo isolato: `node scripts/test-initial-schema.cjs`. Il target Docker `migration` è mantenuto per compatibilità con Docker Compose, ma esegue solamente `db:init`.

## Dati di riferimento automatici

Prima di accettare richieste HTTP, il backend sincronizza le nove tabelle geografiche e taxi dal pacchetto versionato `data/reference-data/`. Non servono PDF, immagini, file temporanei o servizi esterni. Lo schema deve essere già creato con `npm run db:init` (Compose lo esegue nel servizio di inizializzazione).

- Primo avvio: inserisce gerarchia ELSTAT, sedi, denominazioni visualizzate e collegamenti.
- Avvii successivi: verifica hash e dati effettivi; ripristina righe mancanti e valori modificati. Le righe già corrette non vengono aggiornate: ID, timestamp e sequenze restano invariati. I codici applicativi geografici esistenti vengono conservati, come negli script precedenti.
- Un lock PostgreSQL coordina gli avvii concorrenti. Tutte le modifiche avvengono in una transazione; un errore causa rollback e impedisce l'avvio HTTP.
- Righe estranee al pacchetto o associazioni incompatibili bloccano l'avvio e richiedono revisione. Non vengono cancellate o riassegnate automaticamente. Un aggiornamento che rimuove o trasferisce territori richiede quindi un intervento esplicito.
- Utenti, licenze, veicoli, foto e sessioni non vengono popolati né modificati.

Il pacchetto contiene 13 regioni, 74 unità regionali, 332 comuni, 1.036 unità comunali, 6.141 comunità, 13.544 insediamenti, 3.180 sedi, 6.019 collegamenti a comunità e 416 a insediamenti. I territori taxi irrisolti restano esclusi dalle associazioni; possono essere presenti nell'anagrafica ELSTAT. Le riserve documentali sono conservate nel manifest e segnalate nei log.

**Approvazione di produzione separata.** Il manifest e le approvazioni territoriali originali restano `local_development`. Con `NODE_ENV=production` serve anche `data/reference-data/production-approval.json`, autorizzato esplicitamente dall?utente e legato agli SHA-256 esatti di `national.json` e `manifest.json`. L?approvazione del 25 dicembre 2026 consente il pacchetto attuale su taxiagora.gr mantenendo esclusioni e riserve documentali (`pending_review`); non costituisce certificazione normativa. Il file ? incluso nell?immagine Docker. Qualsiasi modifica dei dati o del manifest invalida l?approvazione: serve una nuova revisione e autorizzazione, mai un bypass tramite `NODE_ENV`. `data:build` non genera n? rinnova approvazioni di produzione.

Comandi offline, senza database:

```powershell
npm run data:check  # confronta pacchetto, hash e approvazioni sorgenti
npm run data:build  # rigenera dopo aggiornamenti effettivamente approvati
```

`data:build` non approva dati nuovi: fallisce se i dataset o i manifest non coincidono con gli hash approvati. Conserva la provenienza delle 68 unità proprietarie (la sede unificata di Atene copre anche le unità 46–51). Il pacchetto generato va committato insieme al codice. `npm run build` non lo rigenera implicitamente.

Test riproducibile con Docker: `npm run test:reference-data`. Crea soltanto `taxiagora-reference-data-test`, PostgreSQL 17.6 sulla porta loopback 55455, esegue le prove e lo elimina. Il database Compose del progetto non viene usato. Report: `artifacts/reference-data-integration.json`.

## Contratto HTTP

| Metodo e percorso backend | Comportamento |
| --- | --- |
| `GET /auth/login` | Restituisce `{ loginUrl }` e imposta un cookie temporaneo OIDC HttpOnly |
| `GET /auth/oidc/redirect` | Valida state/PKCE, crea la sessione e torna al frontend |
| `GET /auth/me` | Restituisce `{ user, csrfToken }`; 401 senza sessione valida |
| `POST /auth/logout` | Revoca la sessione corrente e cancella i cookie |
| `POST /auth/logout-all` | Revoca le sessioni BFF dell'account autenticato |
| `GET /taxi-bases?lang=en` | Sedi taxi; lingua `en`, `el` oppure `latin`, risposta `{ code, name }[]`; nome visualizzato con fallback all'originale |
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
  "taxiBaseCode": "example-taxi-base",
  "status": "active",
  "email": "owner@example.com",
  "vehicles": [
    { "plate": "ABC 1234", "mileage": 125000 },
    { "mileage": 0 }
  ]
}
```

`taxiBaseCode` deve corrispondere a una sede taxi restituita da `/taxi-bases`. `status` ammette solo `active` (attiva) e `inactive` (non attiva). È richiesto almeno un contatto fra email, telefono o profili social. Prezzo, data, descrizione e veicoli sono facoltativi. Il chilometraggio è un intero non negativo; il prezzo ha al massimo due decimali. La data, se indicata, deve essere valida e non futura. Un valore `null` consente di cancellare un campo facoltativo in modifica.

Per un nuovo database vuoto eseguire `npm run db:init`, quindi avviare backend e frontend aggiornati.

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

La suite `test:db` crea lo schema SQL se la tabella users non esiste; altrimenti richiede uno schema gia aggiornato e usa esclusivamente il database di test indicato; non usare il database dell'applicazione. Verifica transazioni, proprietà, veicoli/foto, rinnovi concorrenti e revoca delle sessioni. Il login interattivo richiede inoltre Keycloak configurato e raggiungibile dal browser e dal backend.

Le licenze espongono `taxiBaseId`, `taxiBaseCode` e `taxiBase` (nome inglese). Il filtro è `GET /licenses?taxiBase=<code>`. I vecchi campi `cityCode`, `cityId` e il filtro `city` non sono accettati. `/license-seats` è rimosso; Il catalogo delle sedi taxi usa `/taxi-bases`.

Gli ID delle vecchie citta non sono ID delle sedi taxi. Il catalogo sedi resta vuoto fino a un import esplicito; senza sedi non si possono creare licenze.

## Pipeline documentale delle sedi taxi

La CLI `scripts/taxi-pipeline/cli.ts` condivide acquisizione, estrazione, riconciliazione, validazione e persistenza. `sources.ts` gestisce PDF e provenienza, `validation.ts` ricostruisce la gerarchia ELSTAT, `workflow.ts` gestisce approvazioni e report, `database.ts` contiene le transazioni Drizzle. I due seed taxi esistenti sono entry point compatibili della stessa logica.

`data/taxi-bases/progress.json` registra tutte le 74 unità regionali. Xanthi (06) è `completed_development` sulla base della conferma dell'utente: questo stato non rappresenta una nuova verifica del database o della validità normativa. Le altre unità restano `pending`. Un errore viene registrato per l'unità interessata e non interrompe le successive selezionate; una precedente conferma di completamento rimane nella cronologia dello stato. Non esiste un'elaborazione implicita di tutte le unità.

```powershell
npm run taxi:pipeline -- status
npm run taxi:pipeline -- inventory
npm run taxi:pipeline -- check 06
npm run taxi:pipeline -- run 06
npm run test:taxi-pipeline
```

`check` valida JSON, gerarchia, distribuzione risultante, integrità SHA256 e testo delle fonti PDF senza aprire connessioni al database. `run` produce report e mapping di lavoro, genera i dataset solo se non vi sono problemi bloccanti e non esegue seed. I dataset finali già presenti devono coincidere integralmente: non vengono sovrascritti con contenuti differenti. I report storici e i dataset ELSTAT rimangono invariati.

### Fonti ed estrazione per una futura unità

Sostituire `RR` con il codice ELSTAT a due cifre; è possibile selezionare più unità con `RR,SS`. Prima acquisire le fonti, poi estrarre e configurare il manifest:

```powershell
npm run taxi:pipeline -- discover RR
npm run taxi:pipeline -- discover RR --online
npm run taxi:pipeline -- acquire RR --request percorso/richiesta.json
npm run taxi:pipeline -- pdf-text RR --source percorso/documento.pdf
npm run taxi:pipeline -- extract RR --plan percorso/piano.json
npm run taxi:pipeline -- configure RR
npm run taxi:pipeline -- run RR
```

La richiesta di acquisizione contiene `local_path` oppure `url`, più `title`, `date`, `ada`, `fek`, `role`; usare `null` per metadati non disponibili. Il download richiede anche `--online`. I domini ufficiali ammessi e le pagine regionali sono configurati in `data/taxi-bases/sources.config.json`; aggiungere solo domini verificati. Gli archivi locali sono riutilizzabili, i PDF acquisiti sono nominati tramite hash e accompagnati da metadati di provenienza.

La ricerca online consulta l'[API ufficiale Diavgeia](https://et.diavgeia.gov.gr/api/help) e le pagine regionali configurate; fornisce il portale del giornale ufficiale per la ricerca FEK. Non è esaustiva: la ricerca Diavgeia è limitata alla prima pagina di risultati, il portale FEK richiede approfondimento manuale e le pagine regionali non configurate non vengono consultate. Un risultato di ricerca non costituisce approvazione della fonte né prova di assenza di modifiche successive.

`pdf-text` salva testo, coordinate e pagine in `work/RR/pdf-text.json`. Il tipo `ExtractionPlan` in `sources.ts` definisce rettangoli separati per intestazioni e distretti, con pagina e fonte esplicite: consente di gestire colonne e continuazioni senza dedurne automaticamente l'associazione. Le coordinate sono quelle restituite da PDF.js, con origine in basso a sinistra. L'estrazione conserva il greco e separa la numerazione degli elenchi; non include OCR. Un PDF scannerizzato o una disposizione non ancora revisionata richiede intervento umano.

### Manifest, riconciliazione e approvazione

`manifests/RR.json` specifica fonti e hash, perimetro (anche più unità regionali), percorsi, registro stabile dei codici, revisione dell'impaginazione e verifiche documentali. `model.ts` ne definisce il formato. `configure` crea una bozza; i nomi latini sono un fallback meccanico e quelli inglesi inizialmente coincidono con il fallback, da revisionare. Non attribuisce traduzioni ufficiali. Il registro conserva i codici `taxi-base-RRNN`; una sede condivisa deve avere un solo proprietario del codice nei manifest.

Il confronto normalizza solo accenti, maiuscole e prefissi amministrativi. Omonimie non risolte bloccano la generazione. Le risoluzioni esplicite richiedono comunità nel perimetro, evidenza documentale e revisore; possono rappresentare relazioni uno-a-molti. La corrispondenza nominale non certifica l'identità territoriale. I report separano corrispondenza nominale, composizione amministrativa, continuità storica e validità normativa alla data documentata.

Copertura incompleta e comunità condivise sono anomalie da esaminare, non motivi per inventare associazioni. Non viene imposta unicità globale della comunità nella tabella ponte, né corrispondenza uno-a-uno tra sede e unità municipale. `accepted_anomalies` richiede chiave esatta e motivazione; gli errori strutturali non possono essere accettati. Per Xanthi rimangono esplicitamente non definitive la continuità territoriale e la validità normativa corrente.

Solo dopo la revisione e l'autorizzazione dell'utente:

```powershell
npm run taxi:pipeline -- approve RR --by nome-revisore --accept-limitations
```

L'approvazione per sviluppo locale in `approvals/RR.json` vincola gli hash di manifest, fonti, evidenze, dataset e gerarchia geografica. Modifiche successive invalidano l'approvazione. Quella di Xanthi importa la precedente approvazione esplicita dell'utente. Il lock `.pipeline.lock` evita esecuzioni concorrenti che modificano file; dopo un arresto anomalo rimuoverlo manualmente solo dopo aver verificato che nessuna pipeline sia attiva.

### Seed e verifica sul database

```powershell
npm run db:seed:taxi-bases:xanthi -- --check
npm run db:seed:taxi-base-municipal-communities:xanthi -- --check
```

Questi comandi controllano JSON e fonti, non le foreign key presenti nel database. Per una verifica senza scritture sul database, eseguita solo su richiesta:

```powershell
$env:NODE_ENV = 'development'
$env:DB_PORT = '5433'
npm run taxi:pipeline -- seed 06 --dry-run
```

Il dry-run apre una transazione di sola lettura, controlla riferimenti e associazioni preesistenti e non inserisce nulla. La destinazione deve coincidere con `local-development.json`: `127.0.0.1:5433`, database `taxi_licenses`, corrispondente alla porta pubblicata da Docker Compose. Sono rifiutati ambiente diverso da development, host remoto, porta/database differenti e destinazioni con nome di produzione. Le credenziali provengono dalla configurazione esistente e non sono riportate nei log.

Per il popolamento esplicitamente autorizzato, omettere `--dry-run`; usare `--only bases` o `--only associations` per limitare la tabella. Non vengono create migrazioni o modifiche allo schema. Ogni unità selezionata usa una transazione unica, con rollback completo, risoluzione dinamica degli ID e verifica di lettura prima del commit. Le sedi usano upsert per codice preservando gli ID; le associazioni usano `onConflictDoNothing` sulla chiave composta preservando i timestamp. Associazioni preesistenti con sedi differenti vengono segnalate e richiedono accettazione motivata, senza cancellazioni. Il dry-run e il readback reale devono ancora essere collaudati sul database: il collaudo infrastrutturale di Xanthi non esegue scritture né connessioni al database.
