# Location and taxi-seat search

Public discovery reads PostgreSQL geographic records, display names and approved
territory links. No source PDFs or external name catalogs are used at runtime.
Names are matched accent/case-insensitively in Greek and Latin, with deterministic
Greek transliteration. This is name discovery, not fuzzy territorial inference.
Users explicitly select a suggestion and submit the search.

Autocomplete resolves matched places to documented taxi seats, even when the
seat has a different name. Each seat appears once, before the seven-result limit,
with matching places and geographic context. Selecting it submits `seat:<code>`.
Homonyms linked to different seats remain distinct. Split communities can produce
multiple seats and are labeled explicitly. Places with missing coverage remain
visible as incomplete assignments, never invented seats. Area browsing still
supports selecting an entire region, regional unit or municipality.

## API

- `GET /locations/search?q=perni&lang=el`: at most seven typed suggestions, with
  names, hierarchy context and parents. Queries shorter than two normalized
  characters return an empty array. No text changes trigger licence searches.
- `GET /locations/areas?lang=el`: regions. Add `parent=region:11` for regional
  units or `parent=regional_unit:05` for municipalities.
- `GET /locations/settlement:0502011001?lang=el`: resolved seat codes and localized
  names, coverage counts, `resolved|partial|unresolved` and a split-community flag.
- `GET /locations/seats/taxi-base-0526/territories?lang=el`: communities, whether
  the whole community is associated, and the individually covered settlements.
- `GET /licenses?location=settlement:0502011001&lang=el&sort=price_asc`: listings
  for documented seats. Existing price and pagination parameters remain available.
  Sort is `recent`, `price_asc` or `price_desc`, with unknown prices last and stable
  creation-time/ID tie breakers. A `location` and legacy `taxiBase` cannot be combined.
- `GET /licenses/:id?lang=el`: localized curated seat name with original-name fallback.

Location IDs use `region:NN`, `regional_unit:NN`, `municipality:NNNN`,
`community:NNNNNNNN`, `settlement:NNNNNNNNNN`, or `seat:<application-code>`.
The legacy frontend `taxiBase` URL is translated to a seat location.

Seat geography comes from community/settlement associations, never code prefixes.
Whole-community links include their settlements. Split communities retain their
separate documented settlement links; missing assignments never inherit a seat
merely because other settlements in the community have one. Broad searches use
EXISTS so a cross-unit seat and its listings are returned only once.

The discovery index is built from a repeatable-read database snapshot and cached
for 60 seconds per process, with concurrent cache misses coalesced. Changes to
reference data may take up to 60 seconds to appear in discovery; listing queries
always query the database. Display-only stripping of ELSTAT prefixes and trailing
Greek articles does not alter source names, codes or associations.

## Frontend behavior

The main form supports keyboard arrows, Enter to select, Escape to close, and an
explicit Search button. Requests are debounced and aborted when superseded.
Area selection and free-text selection share one applied `location`. URL state
preserves pagination, back navigation and shared links. Greek and English copy
distinguishes an unknown name, unresolved territorial assignment and no ads.
Price/order controls are expandable, and territory disclosures load on demand.
Territorial associations do not claim comprehensive legal operating rights.

## Verification

Run backend `npm run build`, `npm run lint`, `npm test -- --runInBand` and
`npm run test:e2e -- --runInBand`. Run frontend `npm run build`, `npm run lint`,
and `npm test` in `../taxi_licenses_fe`.

`node scripts/test-location-search.cjs` creates its own PostgreSQL 17.6 container
on port 55456, seeds the national reference package and disposable test listings,
and checks real HTTP routes plus the frontend in headless Chrome. It never loads
the project's `.env` or connects to Compose's database. The container is removed
even on failure. Build the frontend first. Its default build location is
`../taxi_licenses_fe/dist`; an explicit first argument overrides this directory.
`TEST_CHROME_PATH` can override the Chrome executable on Windows.

Reports and desktop/mobile screenshots are written under `artifacts/location-search-*`.
Coverage includes Perni, the unified Athens seat, all thirteen regions, split
communities, unresolved Dramesi, sorting, pagination, validation and empty states.
