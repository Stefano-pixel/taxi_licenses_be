import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { HOME, inside, digest, sha, read, write, inventory } from './files';
import { geography } from './validation';
import type { Manifest, Raw, Source } from './model';

type TextItem = {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
};
export type PdfPage = {
  page: number;
  width: number;
  height: number;
  items: TextItem[];
};
export async function pdfPages(path: string): Promise<PdfPage[]> {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({
    data: new Uint8Array(readFileSync(inside(path))),
    isEvalSupported: false,
    standardFontDataUrl:
      dirname(require.resolve('pdfjs-dist/package.json')) + '/standard_fonts/',
  });
  const doc = await task.promise;
  try {
    const pages: PdfPage[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const viewport = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      pages.push({
        page: n,
        width: viewport.width,
        height: viewport.height,
        items: content.items
          .filter((i) => 'str' in i)
          .map((i) => ({
            text: i.str,
            x: i.transform[4],
            y: i.transform[5],
            width: i.width,
            height: i.height,
          })),
      });
    }
    return pages;
  } finally {
    await doc.destroy();
  }
}
const whitespace = (s: string) => s.replace(/\s+/g, '');
export async function verifySourceText(m: Manifest, raw: Raw) {
  const pages = new Map<string, PdfPage[]>();
  for (const source of m.sources) {
    if (digest(source.path) !== source.sha256)
      throw new Error(`Source hash changed: ${source.id}`);
    pages.set(source.id, await pdfPages(source.path));
  }
  function contains(id: string | undefined, page: number, name: string) {
    const p = pages.get(id ?? m.sources[0].id)?.[page - 1];
    if (
      !Number.isInteger(page) ||
      page < 1 ||
      !p ||
      !whitespace(p.items.map((i) => i.text).join(' ')).includes(
        whitespace(name),
      )
    ) {
      throw new Error(
        `Text not found verbatim on declared PDF page: ${name} (${id ?? m.sources[0].id}, ${page})`,
      );
    }
  }
  for (const b of raw.taxi_bases) {
    contains(b.source_id, b.name_page, b.source_text_verbatim ?? b.name_el);
    for (const d of b.districts)
      contains(d.source_id ?? b.source_id, d.page, d.name_el);
  }
  return pages;
}

type NetworkConfig = {
  official_hosts: string[];
  regional_search_pages: Record<string, string[]>;
};
const networkConfig = () => read<NetworkConfig>(`${HOME}/sources.config.json`);
export function assertOfficial(
  url: string,
  hosts = networkConfig().official_hosts,
) {
  const u = new URL(url);
  if (
    u.protocol !== 'https:' ||
    u.username ||
    u.password ||
    (u.port && u.port !== '443') ||
    !hosts.some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`))
  )
    throw new Error('URL must be HTTPS on a configured official host');
  return u;
}
// Every redirect is checked; bounded downloads, no automatic retries or TLS bypass.
export async function download(
  url: string,
  maxBytes = 30_000_000,
): Promise<Buffer> {
  for (let redirects = 0; redirects < 5; redirects++) {
    assertOfficial(url);
    const response = await fetch(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(20000),
      headers: { Accept: 'application/json, application/pdf, text/html' },
    });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) throw new Error('Redirect missing location');
      url = new URL(location, url).href;
      continue;
    }
    if (!response.ok || !response.body)
      throw new Error(`Official source HTTP ${response.status}`);
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > maxBytes) {
        await response.body.cancel().catch(() => undefined);
        throw new Error('Download exceeds limit');
      }
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }
  throw new Error('Too many redirects');
}
export function regionFor(code: string) {
  const g = geography(),
    unit = g.regional.find((r) => r.elstat_code === code);
  if (!unit) throw new Error(`Unknown regional unit: ${code}`);
  return {
    unit,
    region: g.regions.find((r) => r.elstat_code === unit.region_elstat_code)!,
  };
}
export async function acquire(
  code: string,
  request: {
    local_path?: string;
    url?: string;
    title: string;
    date: string | null;
    ada: string | null;
    fek: string | null;
    role: string;
  },
  online: boolean,
): Promise<Source> {
  const { region } = regionFor(code);
  if (
    !request.title?.trim() ||
    !request.role?.trim() ||
    (!request.local_path && !request.url)
  )
    throw new Error('Source request missing title/role/location');
  if (request.url) assertOfficial(request.url);
  if (!request.local_path && !online)
    throw new Error('Network disabled: use --online');
  const bytes = request.local_path
    ? readFileSync(inside(request.local_path))
    : await download(request.url!);
  if (!bytes.subarray(0, 1024).includes(Buffer.from('%PDF-')))
    throw new Error('Not a PDF');
  const hash = sha(bytes),
    path = `${HOME}/sources/${region.code}/${code}-${hash.slice(0, 16)}.pdf`;
  mkdirSync(dirname(inside(path)), { recursive: true });
  if (!existsSync(inside(path)))
    writeFileSync(inside(path), bytes, { flag: 'wx' });
  if (digest(path) !== hash) throw new Error('Archive collision');
  const source: Source = {
    id: hash,
    path,
    sha256: hash,
    url: request.url ?? null,
    date: request.date,
    ada: request.ada,
    fek: request.fek,
    role: request.role,
  };
  write(`${path}.metadata.json`, {
    ...source,
    title: request.title,
    acquired_at: new Date().toISOString(),
    reused_from: request.local_path ?? null,
  });
  return source;
}
export async function discover(code: string, online: boolean) {
  const { unit, region } = regionFor(code);
  const term = `${unit.name_el} Î­Î´ÏÎµÏ‚ Î•Î”Î§ Ï„Î±Î¾Î¯`;
  const plan = {
    regional_unit: code,
    term,
    diavgeia: `https://diavgeia.gov.gr/opendata/search.json?term=${encodeURIComponent(term)}&size=100`,
    gazette_search: 'https://search.et.gr/',
    regional_search_pages:
      networkConfig().regional_search_pages[region.code] ?? [],
    local_candidates: [
      ...inventory(`${HOME}/sources/${region.code}`),
      ...inventory('.tmp/taxi-seats'),
    ].filter((p) => p.endsWith('.pdf')),
    results: [] as { url: string; payload: unknown }[],
    errors: [] as string[],
    exhaustive: false,
    note: 'Discovery produces candidates, never approved sources or proof of current validity. First API page only; pagination/full-text Gazette search may require review.',
  };
  if (online) {
    for (const url of [plan.diavgeia, ...plan.regional_search_pages]) {
      try {
        const data = (await download(url, 5_000_000)).toString('utf8');
        let payload: unknown;
        try {
          payload = JSON.parse(data);
        } catch {
          payload = [...data.matchAll(/href=["']([^"']+)["']/gi)]
            .map((m) => new URL(m[1], url).href)
            .filter((u) => /\.pdf(?:\?|$)/i.test(u));
        }
        plan.results.push({ url, payload });
      } catch (e) {
        plan.errors.push(`${new URL(url).hostname}: ${(e as Error).message}`);
      }
    }
  }
  return plan;
}

// Explicit column/page rectangles avoid silently merging unrelated PDF columns.
export type ExtractionPlan = {
  sources: Source[];
  bases: {
    sequence: number;
    header: {
      source_id: string;
      page: number;
      box: [number, number, number, number];
    };
    districts: {
      source_id: string;
      page: number;
      box: [number, number, number, number];
    }[];
  }[];
};
export async function extract(plan: ExtractionPlan): Promise<Raw> {
  const cache = new Map<string, PdfPage[]>();
  for (const s of plan.sources) {
    if (digest(s.path) !== s.sha256)
      throw new Error('Extraction source hash mismatch');
    cache.set(s.id, await pdfPages(s.path));
  }
  const text = (part: ExtractionPlan['bases'][number]['header']) => {
    const page = cache.get(part.source_id)?.[part.page - 1];
    const [x0, y0, x1, y1] = part.box;
    if (!page || !(x0 < x1 && y0 < y1))
      throw new Error('Invalid extraction rectangle');
    const items = page.items
      .filter((i) => i.x >= x0 && i.x <= x1 && i.y >= y0 && i.y <= y1)
      .sort((a, b) => (Math.abs(a.y - b.y) < 2 ? a.x - b.x : b.y - a.y));
    if (!items.some((i) => i.text.trim()))
      throw new Error('Empty/scanned rectangle: OCR or manual review required');
    return items
      .map((i) => i.text)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
  };
  return {
    taxi_bases: plan.bases.map((b) => ({
      sequence: b.sequence,
      name_el: text(b.header),
      name_page: b.header.page,
      source_id: b.header.source_id,
      districts: b.districts.map((d, i) => ({
        sequence: i + 1,
        name_el: text(d).replace(/^\d+[.)]\s*/, ''),
        page: d.page,
        source_id: d.source_id,
      })),
    })),
  };
}
