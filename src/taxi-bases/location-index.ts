export type LocationKind =
  | 'region'
  | 'regional_unit'
  | 'municipality'
  | 'community'
  | 'settlement'
  | 'seat';
export type Language = 'el' | 'en' | 'latin';
export type Names = { nameEl: string; nameEn: string; nameLatin: string };
export type PlaceRow = Names & {
  id: number;
  elstatCode: string;
  parentId?: number;
};
export type SeatRow = Names & {
  id: number;
  code: string;
  displayNameEl: string | null;
  displayNameEn: string | null;
  displayNameLatin: string | null;
};
export type GeographyRows = {
  regions: PlaceRow[];
  units: PlaceRow[];
  municipalities: PlaceRow[];
  municipalUnits: PlaceRow[];
  communities: PlaceRow[];
  settlements: PlaceRow[];
  seats: SeatRow[];
  communityLinks: { taxiBaseId: number; municipalCommunityId: number }[];
  settlementLinks: { taxiBaseId: number; settlementId: number }[];
};
type Node = {
  id: string;
  kind: LocationKind;
  names: Names;
  parent?: Node;
  seats: Set<string>;
  settlements: Set<string>;
  terms: string[];
};
export function normalizeLocation(value: string) {
  return value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/ς/g, 'σ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}
export function latinLocation(value: string) {
  const letters: Record<string, string> = {
    α: 'a',
    β: 'v',
    γ: 'g',
    δ: 'd',
    ε: 'e',
    ζ: 'z',
    η: 'i',
    θ: 'th',
    ι: 'i',
    κ: 'k',
    λ: 'l',
    μ: 'm',
    ν: 'n',
    ξ: 'x',
    ο: 'o',
    π: 'p',
    ρ: 'r',
    σ: 's',
    τ: 't',
    υ: 'y',
    φ: 'f',
    χ: 'ch',
    ψ: 'ps',
    ω: 'o',
  };
  return normalizeLocation(value)
    .replace(/ου/g, 'ou')
    .replace(/αι/g, 'ai')
    .replace(/ει/g, 'ei')
    .replace(/οι/g, 'oi')
    .replace(/[α-ω]/g, (c) => letters[c] ?? c);
}
/** Remove ELSTAT presentation prefixes/articles, without changing stored names. */
export function placeLabel(value: string) {
  return value
    .replace(
      /^(?:Δημοτική Κοινότητα|Τοπική Κοινότητα|Περιφερειακή [Εε]νότητα|Περιφέρεια|Δήμος)\s+/u,
      '',
    )
    .replace(
      /^(?:Municipal Community|Municipal Commune|Local Community|Regional Unit|Region|Municipality) of\s+/i,
      '',
    )
    .replace(/,\s*(?:ο|η|το|οι|τα|αι)$/u, '')
    .trim();
}
function name(names: Names, lang: Language) {
  return names[
    lang === 'el' ? 'nameEl' : lang === 'latin' ? 'nameLatin' : 'nameEn'
  ];
}

/** Index of database records, not an external naming or territorial catalog. */
export class LocationIndex {
  readonly nodes = new Map<string, Node>();
  private readonly seatNodes = new Map<string, Node>();
  private readonly wholeCommunities = new Map<string, Set<string>>();
  constructor(rows: GeographyRows) {
    const make = (
      kind: LocationKind,
      items: PlaceRow[],
      parents?: Map<number, Node>,
    ) =>
      new Map(
        items.map((row) => {
          const names = {
            nameEl: row.nameEl,
            nameEn: row.nameEn,
            nameLatin: row.nameLatin,
          };
          const node: Node = {
            id: `${kind}:${row.elstatCode}`,
            kind,
            names,
            parent: parents?.get(row.parentId!),
            seats: new Set(),
            settlements: new Set(),
            terms: [
              ...new Set(
                Object.values(names).flatMap((n) => [
                  normalizeLocation(placeLabel(n)),
                  latinLocation(placeLabel(n)),
                ]),
              ),
            ],
          };
          this.nodes.set(node.id, node);
          return [row.id, node];
        }),
      );
    const regions = make('region', rows.regions);
    const units = make('regional_unit', rows.units, regions);
    const municipalities = make('municipality', rows.municipalities, units);
    // Municipal units are hierarchy bridges, not an extra step required in the UI.
    const bridges = new Map(
      rows.municipalUnits.map((row) => [
        row.id,
        municipalities.get(row.parentId!)!,
      ]),
    );
    const communities = make('community', rows.communities, bridges);
    const settlements = make('settlement', rows.settlements, communities);
    const seats = new Map(
      rows.seats.map((row) => {
        const names = {
          nameEl: row.displayNameEl?.trim() || row.nameEl,
          nameEn: row.displayNameEn?.trim() || row.nameEn,
          nameLatin: row.displayNameLatin?.trim() || row.nameLatin,
        };
        const node: Node = {
          id: `seat:${row.code}`,
          kind: 'seat',
          names,
          seats: new Set([row.code]),
          settlements: new Set(),
          terms: [
            ...new Set(
              [
                ...Object.values(names),
                row.nameEl,
                row.nameEn,
                row.nameLatin,
              ].flatMap((n) => [normalizeLocation(n), latinLocation(n)]),
            ),
          ],
        };
        this.nodes.set(node.id, node);
        this.seatNodes.set(row.code, node);
        return [row.id, row.code];
      }),
    );
    for (const link of rows.communityLinks) {
      const community = communities.get(link.municipalCommunityId)!;
      community.seats.add(seats.get(link.taxiBaseId)!);
    }
    for (const c of communities.values())
      this.wholeCommunities.set(c.id, new Set(c.seats));
    for (const s of settlements.values()) {
      s.settlements.add(s.id);
      for (const code of s.parent!.seats) s.seats.add(code);
    }
    for (const link of rows.settlementLinks)
      settlements
        .get(link.settlementId)!
        .seats.add(seats.get(link.taxiBaseId)!);
    for (const s of settlements.values()) {
      for (const code of s.seats)
        this.seatNodes.get(code)!.settlements.add(s.id);
      for (let parent = s.parent; parent; parent = parent.parent) {
        parent.settlements.add(s.id);
        for (const code of s.seats) parent.seats.add(code);
      }
    }
    // Retain documented community links even for communities without settlements.
    for (const c of communities.values())
      for (let p = c.parent; p; p = p.parent)
        for (const code of c.seats) p.seats.add(code);
  }
  private view(node: Node, lang: Language) {
    const context: string[] = [];
    const parents: {
      id: string;
      kind: LocationKind;
      name: string;
      nameEl: string;
      nameLatin: string;
      context: string;
    }[] = [];
    for (let p = node.parent; p; p = p.parent) {
      context.push(placeLabel(name(p.names, lang)));
      parents.push({
        id: p.id,
        kind: p.kind,
        name: placeLabel(name(p.names, lang)),
        nameEl: placeLabel(p.names.nameEl),
        nameLatin: placeLabel(p.names.nameLatin),
        context: '',
      });
    }
    if (node.kind === 'seat') {
      const units = [...this.nodes.values()].filter(
        (p) =>
          p.kind === 'regional_unit' &&
          [...node.seats].some((code) => p.seats.has(code)),
      );
      context.push(
        ...units.map((p) =>
          lang === 'el'
            ? 'Περιφερειακή ενότητα: ' + placeLabel(name(p.names, lang))
            : 'Regional unit: ' + placeLabel(name(p.names, lang)),
        ),
      );
      const regions = [
        ...new Set(units.map((p) => p.parent).filter((p): p is Node => !!p)),
      ];
      context.push(
        ...regions.map((p) =>
          lang === 'el'
            ? 'Περιφέρεια: ' + placeLabel(name(p.names, lang))
            : 'Region: ' + placeLabel(name(p.names, lang)),
        ),
      );
    }
    return {
      id: node.id,
      kind: node.kind,
      name:
        node.kind === 'seat'
          ? name(node.names, lang)
          : placeLabel(name(node.names, lang)),
      nameEl:
        node.kind === 'seat'
          ? node.names.nameEl
          : placeLabel(node.names.nameEl),
      nameLatin:
        node.kind === 'seat'
          ? node.names.nameLatin
          : placeLabel(node.names.nameLatin),
      context: context.join(' · '),
      parents,
    };
  }
  search(q: string, lang: Language, purpose: 'search' | 'seat' = 'search') {
    const queries = [
      ...new Set([normalizeLocation(q), latinLocation(q)]),
    ].filter((v) => v.length >= 2);
    if (!queries.length) return [];
    const matches = [...this.nodes.values()]
      .map((node) => {
        let score = 0;
        for (const term of node.terms.filter(
          (term) =>
            !['περιφερεια', 'perifereia', 'region', 'regional unit'].includes(
              term,
            ),
        ))
          for (const query of queries) {
            if (term === query) score = Math.max(score, 100);
            else if (term.startsWith(query)) score = Math.max(score, 80);
            else if (term.split(' ').some((word) => word.startsWith(query)))
              score = Math.max(score, 60);
          }
        return { node, score };
      })
      .filter((row) => row.score > 0);
    const matchScores = new Map(
      matches.map(({ node, score }) => [node.id, score]),
    );
    const groups = new Map<
      string,
      { node: Node; score: number; places: Map<string, Node> }
    >();
    const add = (node: Node, score: number, place?: Node) => {
      const group = groups.get(node.id) ?? {
        node,
        score,
        places: new Map<string, Node>(),
      };
      group.score = Math.max(group.score, score);
      if (place) group.places.set(place.id, place);
      groups.set(node.id, group);
    };
    const isArea = (node: Node) =>
      ['region', 'regional_unit', 'municipality'].includes(node.kind);
    const hasAncestor = (node: Node, ancestor: Node) => {
      for (let p = node.parent; p; p = p.parent)
        if (p.id === ancestor.id) return true;
      return false;
    };
    // A city/community match takes precedence over its same-named municipality.
    const areaMatches = matches.filter(
      ({ node }) =>
        isArea(node) &&
        (node.kind !== 'municipality' ||
          !matches.some(
            ({ node: child }) =>
              ['settlement', 'community'].includes(child.kind) &&
              hasAncestor(child, node),
          )),
    );
    // A matched region subsumes its provinces. Homonyms outside it remain distinct.
    const areas = areaMatches.filter(
      ({ node }) =>
        !areaMatches.some(({ node: parent }) => hasAncestor(node, parent)),
    );
    const covered = (node: Node) =>
      areas.some(({ node: area }) =>
        node.kind === 'seat'
          ? [...node.seats].every((code) => area.seats.has(code))
          : hasAncestor(node, area),
      );
    for (const { node, score } of matches) {
      if (purpose === 'search' && (isArea(node) || covered(node))) {
        if (areas.some(({ node: area }) => area.id === node.id))
          add(node, score);
        continue;
      }
      if (
        purpose === 'search' &&
        node.kind === 'municipality' &&
        !areaMatches.some(({ node: area }) => area.id === node.id)
      )
        continue;
      if (node.kind === 'seat') add(node, score);
      else {
        for (const code of node.seats) {
          const seat = this.seatNodes.get(code)!;
          if (purpose !== 'search' || !covered(seat)) add(seat, score, node);
        }
        // Missing and split assignments remain visible rather than being inferred.
        if (
          !node.seats.size ||
          [...node.settlements].some((id) => !this.nodes.get(id)!.seats.size)
        )
          add(node, score);
      }
    }
    const ordered = [...groups.values()].sort(
      (a, b) => b.score - a.score || a.node.id.localeCompare(b.node.id),
    );
    const selected =
      purpose === 'seat' && areas.length
        ? [
            ...ordered.filter(({ node }) => covered(node)),
            ...ordered.filter(({ node }) => !covered(node)),
          ]
        : [
            ...ordered.filter(({ node }) => isArea(node)),
            ...ordered.filter(({ node }) => !isArea(node)),
          ];
    // Keep homonyms grouped geographically, without interleaving provinces.
    const groupKeys = new Map<string, number>();
    const geographyKey = (node: Node) => {
      if (isArea(node)) return node.id;
      if (node.kind === 'seat')
        return [...this.nodes.values()]
          .filter(
            (p) =>
              p.kind === 'regional_unit' &&
              [...node.seats].some((code) => p.seats.has(code)),
          )
          .map((p) => p.id)
          .sort()
          .join('|');
      for (let p = node.parent; p; p = p.parent)
        if (p.kind === 'regional_unit') return p.id;
      return node.id;
    };
    const keys = new Map(
      selected.map(({ node }) => [node.id, geographyKey(node)]),
    );
    for (const key of keys.values())
      if (!groupKeys.has(key)) groupKeys.set(key, groupKeys.size);
    selected.sort(
      (a, b) =>
        groupKeys.get(keys.get(a.node.id)!)! -
        groupKeys.get(keys.get(b.node.id)!)!,
    );
    return selected.map(({ node, places }) => {
      const view = this.view(node, lang);
      const matchedPlaces = [...places.values()].map((place) => ({
        ...this.view(place, lang),
        split: place.kind === 'community' && place.seats.size > 1,
      }));
      const specificPlaces = matchedPlaces.filter(
        (place) =>
          !matchedPlaces.some((other) =>
            other.parents.some((p) => p.id === place.id),
          ),
      );
      // A seat can match several villages. Explain the closest match, not whichever
      // settlement happened to be loaded first from the database.
      specificPlaces.sort(
        (a, b) =>
          (matchScores.get(b.id) ?? 0) - (matchScores.get(a.id) ?? 0) ||
          a.id.localeCompare(b.id),
      );
      const labels = specificPlaces
        .slice(0, 3)
        .map(
          (place) =>
            `${place.name} · ${place.context}${
              place.split
                ? lang === 'el'
                  ? ' (κοινότητα με περισσότερες έδρες ταξί)'
                  : ' (community with multiple taxi seats)'
                : ''
            }`,
        );
      let context =
        node.kind === 'seat'
          ? labels.length
            ? `${lang === 'el' ? 'Αντιστοίχιση τοποθεσίας' : 'Matching location'}: ${[...new Set(labels)].join('; ')}${specificPlaces.length > 3 ? ` (+${specificPlaces.length - 3})` : ''}`
            : view.context
          : `${lang === 'el' ? 'Η αντιστοίχιση με έδρα δεν έχει ολοκληρωθεί' : 'Taxi-seat assignment incomplete'} · ${view.context}`;
      if (node.kind === 'seat') {
        const locality =
          specificPlaces.find((p) => p.kind === 'settlement') ??
          specificPlaces.find((p) => p.kind === 'community');
        const code = [...node.seats][0];
        const others =
          locality && purpose === 'search'
            ? [
                ...new Set(
                  this.territories(code, lang)!.communities.flatMap((c) =>
                    (c.settlements.length ? c.settlements : [c.community])
                      .filter(
                        (p) =>
                          p.id !== locality?.id &&
                          normalizeLocation(p.name) !==
                            normalizeLocation(locality?.name ?? ''),
                      )
                      .map((p) => p.name),
                  ),
                ),
              ]
            : [];
        const chain = locality?.parents ?? [];
        const ambiguous =
          locality && this.nodes.get(locality.id)!.seats.size > 1;
        const province = chain.find((p) => p.kind === 'regional_unit');
        const region = chain.find((p) => p.kind === 'region');
        if (province && region)
          context =
            lang === 'el'
              ? `Περιφερειακή ενότητα: ${province.name} · Περιφέρεια: ${region.name}`
              : `Regional unit: ${province.name} · Region: ${region.name}`;
        return {
          ...view,
          context,
          matchedPlaces,
          suggestionLabel: locality
            ? lang === 'el'
              ? `${locality.name} — ${ambiguous ? 'σχετική έδρα' : 'ανήκει στην έδρα'} ${view.name}`
              : `${locality.name} — ${ambiguous ? 'associated taxi seat' : 'belongs to taxi seat'} ${view.name}`
            : view.name,
          otherPlaces: others,
        };
      }
      if (purpose === 'search' && isArea(node)) context = view.context;
      return {
        ...view,
        context,
        matchedPlaces,
        suggestionLabel: undefined,
        otherPlaces: undefined,
      };
    });
  }
  areas(parent: string | undefined, lang: Language) {
    return [...this.nodes.values()]
      .filter((n) =>
        parent
          ? n.parent?.id === parent &&
            ['regional_unit', 'municipality'].includes(n.kind)
          : n.kind === 'region',
      )
      .map((n) => this.view(n, lang))
      .sort((a, b) =>
        a.name.localeCompare(b.name, lang === 'el' ? 'el' : 'en'),
      );
  }
  resolve(id: string, lang: Language) {
    const node = this.nodes.get(id);
    if (!node) return null;
    const assigned = [...node.settlements].filter(
      (s) => this.nodes.get(s)!.seats.size > 0,
    ).length;
    return {
      ...this.view(node, lang),
      seats: [...node.seats].sort().map((code) => ({
        code,
        name: name(this.seatNodes.get(code)!.names, lang),
      })),
      coverage: {
        total: node.settlements.size,
        assigned,
        unassigned: node.settlements.size - assigned,
      },
      status:
        node.seats.size === 0
          ? 'unresolved'
          : assigned < node.settlements.size
            ? 'partial'
            : 'resolved',
      split: node.kind === 'community' && node.seats.size > 1,
    };
  }
  territories(code: string, lang: Language) {
    const seat = this.seatNodes.get(code);
    if (!seat) return null;
    const groups = new Map<
      string,
      {
        community: ReturnType<LocationIndex['view']>;
        wholeCommunity: boolean;
        settlements: ReturnType<LocationIndex['view']>[];
      }
    >();
    for (const node of this.nodes.values())
      if (
        node.kind === 'community' &&
        this.wholeCommunities.get(node.id)?.has(code)
      )
        groups.set(node.id, {
          community: this.view(node, lang),
          wholeCommunity: true,
          settlements: [],
        });
    for (const id of seat.settlements) {
      const s = this.nodes.get(id)!;
      const c = s.parent!;
      const group = groups.get(c.id) ?? {
        community: this.view(c, lang),
        wholeCommunity: false,
        settlements: [],
      };
      group.settlements.push(this.view(s, lang));
      groups.set(c.id, group);
    }
    return {
      seat: this.view(seat, lang),
      communities: [...groups.values()].sort((a, b) =>
        a.community.name.localeCompare(
          b.community.name,
          lang === 'el' ? 'el' : 'en',
        ),
      ),
    };
  }
}
