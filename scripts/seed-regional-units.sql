-- ELSTAT 2026 administrative hierarchy.
-- Source: https://github.com/AchillesKal/greek-ota
WITH seed(region_code, code, name_el, name_en) AS (
  VALUES
  ('eastern_macedonia_and_thrace', '01', 'Περιφερειακή ενότητα Ροδόπης', 'Regional Unit of Rodopi'),
  ('eastern_macedonia_and_thrace', '02', 'Περιφερειακή ενότητα Δράμας', 'Regional Unit of Drama'),
  ('eastern_macedonia_and_thrace', '03', 'Περιφερειακή ενότητα Έβρου', 'Regional Unit of Evros'),
  ('eastern_macedonia_and_thrace', '04', 'Περιφερειακή ενότητα Θάσου', 'Regional Unit of Thassos'),
  ('eastern_macedonia_and_thrace', '05', 'Περιφερειακή ενότητα Καβάλας', 'Regional Unit of Kavala'),
  ('eastern_macedonia_and_thrace', '06', 'Περιφερειακή ενότητα Ξάνθης', 'Regional Unit of Xanthi'),
  ('central_macedonia', '07', 'Περιφερειακή ενότητα Θεσσαλονίκης', 'Regional Unit of Thessaloniki'),
  ('central_macedonia', '08', 'Περιφερειακή ενότητα Ημαθίας', 'Regional Unit of Imathia'),
  ('central_macedonia', '09', 'Περιφερειακή ενότητα Κιλκίς', 'Regional Unit of Kilkis'),
  ('central_macedonia', '10', 'Περιφερειακή ενότητα Πέλλας', 'Regional Unit of Pella'),
  ('central_macedonia', '11', 'Περιφερειακή ενότητα Πιερίας', 'Regional Unit of Pieria'),
  ('central_macedonia', '12', 'Περιφερειακή ενότητα Σερρών', 'Regional Unit of Serres'),
  ('central_macedonia', '13', 'Περιφερειακή ενότητα Χαλκιδικής', 'Regional Unit of Chalkidiki'),
  ('western_macedonia', '14', 'Περιφερειακή ενότητα Κοζάνης', 'Regional Unit of Kozani'),
  ('western_macedonia', '15', 'Περιφερειακή ενότητα Γρεβενών', 'Regional Unit of Grevena'),
  ('western_macedonia', '16', 'Περιφερειακή ενότητα Καστοριάς', 'Regional Unit of Kastoria'),
  ('western_macedonia', '17', 'Περιφερειακή ενότητα Φλώρινας', 'Regional Unit of Florina'),
  ('epirus', '18', 'Περιφερειακή ενότητα Ιωαννίνων', 'Regional Unit of Ioannina'),
  ('epirus', '19', 'Περιφερειακή ενότητα Άρτας', 'Regional Unit of Arta'),
  ('epirus', '20', 'Περιφερειακή ενότητα Θεσπρωτίας', 'Regional Unit of Thesprotia'),
  ('epirus', '21', 'Περιφερειακή ενότητα Πρέβεζας', 'Regional Unit of Preveza'),
  ('thessaly', '22', 'Περιφερειακή ενότητα Λάρισας', 'Regional Unit of Larissa'),
  ('thessaly', '23', 'Περιφερειακή ενότητα Καρδίτσας', 'Regional Unit of Karditsa'),
  ('thessaly', '24', 'Περιφερειακή ενότητα Μαγνησίας', 'Regional Unit of Magnissia'),
  ('thessaly', '25', 'Περιφερειακή ενότητα Σποράδων', 'Regional Unit of Sporades'),
  ('thessaly', '26', 'Περιφερειακή ενότητα Τρικάλων', 'Regional Unit of Trikala'),
  ('central_greece', '27', 'Περιφερειακή ενότητα Φθιώτιδας', 'Regional Unit of Fthiotida'),
  ('central_greece', '28', 'Περιφερειακή ενότητα Βοιωτίας', 'Regional Unit of Viotia'),
  ('central_greece', '29', 'Περιφερειακή ενότητα Ευβοίας', 'Regional Unit of Evia'),
  ('central_greece', '30', 'Περιφερειακή ενότητα Ευρυτανίας', 'Regional Unit of Evrytania'),
  ('central_greece', '31', 'Περιφερειακή ενότητα Φωκίδας', 'Regional Unit of Fokida'),
  ('ionian_islands', '32', 'Περιφερειακή ενότητα Κερκύρας', 'Regional Unit of Kerkyra'),
  ('ionian_islands', '33', 'Περιφερειακή ενότητα Ζακύνθου', 'Regional Unit of Zakynthos'),
  ('ionian_islands', '34', 'Περιφερειακή ενότητα Ιθάκης', 'Regional Unit of Ithaki'),
  ('ionian_islands', '35', 'Περιφερειακή ενότητα Κεφαλληνίας', 'Regional Unit of Kefallinia'),
  ('ionian_islands', '36', 'Περιφερειακή ενότητα Λευκάδας', 'Regional Unit of Lefkada'),
  ('western_greece', '37', 'Περιφερειακή ενότητα Αχαΐας', 'Regional Unit of Achaia'),
  ('western_greece', '38', 'Περιφερειακή ενότητα Αιτωλοακαρνανίας', 'Regional Unit of Etoloakarnania'),
  ('western_greece', '39', 'Περιφερειακή ενότητα Ηλείας', 'Regional Unit of Ilia'),
  ('peloponnese', '40', 'Περιφερειακή ενότητα Αρκαδίας', 'Regional Unit of Arkadia'),
  ('peloponnese', '41', 'Περιφερειακή ενότητα Αργολίδας', 'Regional Unit of Argolida'),
  ('peloponnese', '42', 'Περιφερειακή ενότητα Κορινθίας', 'Regional Unit of Korinthia'),
  ('peloponnese', '43', 'Περιφερειακή ενότητα Λακωνίας', 'Regional Unit of Lakonia'),
  ('peloponnese', '44', 'Περιφερειακή ενότητα Μεσσηνίας', 'Regional Unit of Messinia'),
  ('attica', '45', 'Περιφερειακή ενότητα Κεντρικού Τομέα Αθηνών', 'Regional Unit of Kentrikos Tomeas Athinon'),
  ('attica', '46', 'Περιφερειακή ενότητα Βορείου Τομέα Αθηνών', 'Regional Unit of Vorios Tomeas Athinon'),
  ('attica', '47', 'Περιφερειακή ενότητα Δυτικού Τομέα Αθηνών', 'Regional Unit of Dytikos Tomeas Athinon'),
  ('attica', '48', 'Περιφερειακή ενότητα Νοτίου Τομέα Αθηνών', 'Regional Unit of Notios Tomeas Athinon'),
  ('attica', '49', 'Περιφερειακή ενότητα Ανατολικής Αττικής', 'Regional Unit of Anatoliki Attiki'),
  ('attica', '50', 'Περιφερειακή ενότητα Δυτικής Αττικής', 'Regional Unit of Dytiki Attiki'),
  ('attica', '51', 'Περιφερειακή ενότητα Πειραιώς', 'Regional Unit of Pireas'),
  ('attica', '52', 'Περιφερειακή ενότητα Νήσων', 'Regional Unit of Nissi'),
  ('north_aegean', '53', 'Περιφερειακή ενότητα Λέσβου', 'Regional Unit of Lesvos'),
  ('north_aegean', '54', 'Περιφερειακή ενότητα Ικαρίας', 'Regional Unit of Ikaria'),
  ('north_aegean', '55', 'Περιφερειακή ενότητα Λήμνου', 'Regional Unit of Limnos'),
  ('north_aegean', '56', 'Περιφερειακή ενότητα Σάμου', 'Regional Unit of Samos'),
  ('north_aegean', '57', 'Περιφερειακή ενότητα Χίου', 'Regional Unit of Chios'),
  ('south_aegean', '58', 'Περιφερειακή ενότητα Σύρου', 'Regional Unit of Syros'),
  ('south_aegean', '59', 'Περιφερειακή ενότητα Άνδρου', 'Regional Unit of Andros'),
  ('south_aegean', '60', 'Περιφερειακή ενότητα Θήρας', 'Regional Unit of Thira'),
  ('south_aegean', '61', 'Περιφερειακή ενότητα Καλύμνου', 'Regional Unit of Kalymnos'),
  ('south_aegean', '62', 'Περιφερειακή ενότητα Καρπάθου - Ηρωικής Νήσου Κάσου', 'Regional Unit of Karpathos - Iroiki Nissos Kassou'),
  ('south_aegean', '63', 'Περιφερειακή ενότητα Κέας - Κύθνου', 'Regional Unit of Kea - Kythnos'),
  ('south_aegean', '64', 'Περιφερειακή ενότητα Κω', 'Regional Unit of Kos'),
  ('south_aegean', '65', 'Περιφερειακή ενότητα Μήλου', 'Regional Unit of Milos'),
  ('south_aegean', '66', 'Περιφερειακή ενότητα Μυκόνου', 'Regional Unit of Mykonos'),
  ('south_aegean', '67', 'Περιφερειακή ενότητα Νάξου', 'Regional Unit of Naxos'),
  ('south_aegean', '68', 'Περιφερειακή ενότητα Πάρου', 'Regional Unit of Paros'),
  ('south_aegean', '69', 'Περιφερειακή ενότητα Ρόδου', 'Regional Unit of Rodos'),
  ('south_aegean', '70', 'Περιφερειακή ενότητα Τήνου', 'Regional Unit of Tinos'),
  ('crete', '71', 'Περιφερειακή ενότητα Ηρακλείου', 'Regional Unit of Iraklio'),
  ('crete', '72', 'Περιφερειακή ενότητα Λασιθίου', 'Regional Unit of Lassithi'),
  ('crete', '73', 'Περιφερειακή ενότητα Ρεθύμνου', 'Regional Unit of Rethymno'),
  ('crete', '74', 'Περιφερειακή ενότητα Χανίων', 'Regional Unit of Chania'),
  ('central_macedonia', '99', 'Άγιο Όρος (Αυτοδιοίκητο)', 'Aghio Oros')
)
INSERT INTO regional_units (region_id, code, name_el, name_en)
SELECT regions.id, seed.code, seed.name_el, seed.name_en
FROM seed JOIN regions ON regions.code = seed.region_code
ON CONFLICT (code) DO UPDATE SET
  region_id = EXCLUDED.region_id,
  name_el = EXCLUDED.name_el,
  name_en = EXCLUDED.name_en,
  updated_at = now();

-- Preserve the existing listing codes while attaching their legacy seats to
-- the correct regional unit. Official seat imports can safely upsert them later.
WITH city_units(city_code, unit_code) AS (
  VALUES
  ('F_HUyuU','45'),('ReB7Cpi','51'),('eXf2tZ9','47'),('YdDyGin','07'),
  ('xFX7UPa','12'),('wvk3zzD','11'),('ES-KxOg','14'),('gfKvqC0','17'),
  ('XTDmO8e','15'),('3DmcPz-','18'),('zVsoY04','19'),('6PmhjVN','21'),
  ('OJ_UiiV','22'),('5EVOMEQ','24'),('qoJHlmL','26'),('_CBhPV-','37'),
  ('quWqNxD','38'),('7ayxoFf','38'),('A63EDuc','27'),('YzeRsnB','28'),
  ('irMEHaD','29'),('MQn6y6D','40'),('KSgCO2-','44'),('0P_GZi2','43'),
  ('UvM6dba','53'),('bsefThy','57'),('o6xNmKP','56'),('WpmM_wq','58'),
  ('2FCpxuA','69'),('1opunl0','64'),('iCH5GLD','71'),('h_xrFWg','74'),
  ('jevlbYN','73'),('gzDbTeo','32'),('G8aOYAO','33'),('XLMDARj','35'),
  ('QCiVa9M','05'),('J4HrTkR','03'),('g2hXIWX','01')
)
UPDATE cities
SET regional_unit_id = regional_units.id, updated_at = now()
FROM city_units
JOIN regional_units ON regional_units.code = city_units.unit_code
WHERE cities.code = city_units.city_code;
