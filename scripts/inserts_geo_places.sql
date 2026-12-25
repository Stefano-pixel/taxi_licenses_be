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

COMMIT;
