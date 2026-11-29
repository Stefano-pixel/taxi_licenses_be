-- Idempotent seed: preserve existing records and resolve relationships by stable codes.
BEGIN;

INSERT INTO regions (code, name_el, name_en)
VALUES
  ('attica', 'Αττική', 'Attica'),
  ('central_macedonia', 'Κεντρική Μακεδονία', 'Central Macedonia'),
  ('western_macedonia', 'Δυτική Μακεδονία', 'Western Macedonia'),
  ('epirus', 'Ήπειρος', 'Epirus'),
  ('thessaly', 'Θεσσαλία', 'Thessaly'),
  ('western_greece', 'Δυτική Ελλάδα', 'Western Greece'),
  ('central_greece', 'Στερεά Ελλάδα', 'Central Greece'),
  ('peloponnese', 'Πελοπόννησος', 'Peloponnese'),
  ('north_aegean', 'Βόρειο Αιγαίο', 'North Aegean'),
  ('south_aegean', 'Νότιο Αιγαίο', 'South Aegean'),
  ('crete', 'Κρήτη', 'Crete'),
  ('ionian_islands', 'Ιόνια Νησιά', 'Ionian Islands'),
  ('eastern_macedonia_and_thrace', 'Ανατολική Μακεδονία και Θράκη', 'Eastern Macedonia and Thrace')
ON CONFLICT (code) DO NOTHING;

WITH seed_cities(region_code, code, name_el, name_en) AS (
  VALUES
  ('attica', 'F_HUyuU', 'Αθήνα', 'Athens'),
  ('attica', 'ReB7Cpi', 'Πειραιάς', 'Piraeus'),
  ('attica', 'eXf2tZ9', 'Περιστέρι', 'Peristeri'),
  ('central_macedonia', 'YdDyGin', 'Θεσσαλονίκη', 'Thessaloniki'),
  ('central_macedonia', 'xFX7UPa', 'Σέρρες', 'Serres'),
  ('central_macedonia', 'wvk3zzD', 'Κατερίνη', 'Katerini'),
  ('western_macedonia', 'ES-KxOg', 'Κοζάνη', 'Kozani'),
  ('western_macedonia', 'gfKvqC0', 'Φλώρινα', 'Florina'),
  ('western_macedonia', 'XTDmO8e', 'Γρεβενά', 'Grevena'),
  ('epirus', '3DmcPz-', 'Ιωάννινα', 'Ioannina'),
  ('epirus', 'zVsoY04', 'Άρτα', 'Arta'),
  ('epirus', '6PmhjVN', 'Πρέβεζα', 'Preveza'),
  ('thessaly', 'OJ_UiiV', 'Λάρισα', 'Larissa'),
  ('thessaly', '5EVOMEQ', 'Βόλος', 'Volos'),
  ('thessaly', 'qoJHlmL', 'Τρίκαλα', 'Trikala'),
  ('western_greece', '_CBhPV-', 'Πάτρα', 'Patras'),
  ('western_greece', 'quWqNxD', 'Αγρίνιο', 'Agrinio'),
  ('western_greece', '7ayxoFf', 'Μεσολόγγι', 'Messolonghi'),
  ('central_greece', 'A63EDuc', 'Λαμία', 'Lamia'),
  ('central_greece', 'YzeRsnB', 'Λιβαδειά', 'Livadeia'),
  ('central_greece', 'irMEHaD', 'Χαλκίδα', 'Chalcis'),
  ('peloponnese', 'MQn6y6D', 'Τρίπολη', 'Tripoli'),
  ('peloponnese', 'KSgCO2-', 'Καλαμάτα', 'Kalamata'),
  ('peloponnese', '0P_GZi2', 'Σπάρτη', 'Sparta'),
  ('north_aegean', 'UvM6dba', 'Μυτιλήνη', 'Mytilene'),
  ('north_aegean', 'bsefThy', 'Χίος', 'Chios'),
  ('north_aegean', 'o6xNmKP', 'Σάμος', 'Samos'),
  ('south_aegean', 'WpmM_wq', 'Ερμούπολη', 'Ermoupoli'),
  ('south_aegean', '2FCpxuA', 'Ρόδος', 'Rhodes'),
  ('south_aegean', '1opunl0', 'Κως', 'Kos'),
  ('crete', 'iCH5GLD', 'Ηράκλειο', 'Heraklion'),
  ('crete', 'h_xrFWg', 'Χανιά', 'Chania'),
  ('crete', 'jevlbYN', 'Ρέθυμνο', 'Rethymno'),
  ('ionian_islands', 'gzDbTeo', 'Κέρκυρα', 'Corfu'),
  ('ionian_islands', 'G8aOYAO', 'Ζάκυνθος', 'Zakynthos'),
  ('ionian_islands', 'XLMDARj', 'Αργοστόλι', 'Argostoli'),
  ('eastern_macedonia_and_thrace', 'QCiVa9M', 'Καβάλα', 'Kavala'),
  ('eastern_macedonia_and_thrace', 'J4HrTkR', 'Αλεξανδρούπολη', 'Alexandroupoli'),
  ('eastern_macedonia_and_thrace', 'g2hXIWX', 'Κομοτηνή', 'Komotini')
)
INSERT INTO cities (region_id, code, name_el, name_en)
SELECT regions.id, seed_cities.code, seed_cities.name_el, seed_cities.name_en
FROM seed_cities JOIN regions ON regions.code = seed_cities.region_code
ON CONFLICT (code) DO NOTHING;

COMMIT;
