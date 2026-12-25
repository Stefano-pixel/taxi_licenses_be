# Archivi di revisione dopo la pulizia

I bundle finali in `reports/` sono conservati senza modifiche.

Gli otto archivi `*-before-local-seed.zip` sono stati consolidati in
`reports/superseded-pre-seed-history.zip`. Il suo `index.json` registra per ogni
file originale il nome, la dimensione, SHA-256 e la posizione del contenuto:

- le versioni identiche rimangono nel rispettivo bundle finale;
- le versioni differenti sono contenute nell'archivio storico compatto.

Sono conservati tutti i contenuti dei file, **non i byte dei vecchi ZIP**.
I vecchi hash degli ZIP nei report storici identificano quindi archivi rimossi:
non vanno confrontati con lo ZIP storico compatto. I report originali non sono
stati riscritti. Per recuperare una versione precedente consultare `index.json`
e aprire l'archivio indicato in `preserved_archive`, alla voce `preserved_entry`.

Le copie in `work/review-bundle-*` sono state rimosse solo quando identiche
per SHA-256 a file negli archivi conservati. I file senza copia identica sono
rimasti al loro posto. Le altre evidenze in `work/` sono conservate.

Le dipendenze opzionali del renderer PDF sono reinstallabili con:

```powershell
npm ci --prefix data/taxi-bases/work/pdf-renderer-node
```

Il resoconto della pulizia è `artifacts/data-cleanup.json`. La pulizia non ha
effettuato accessi al database. Dataset, fonti, manifest e approvazioni sono
stati confrontati tramite SHA-256 prima e dopo l'operazione.
