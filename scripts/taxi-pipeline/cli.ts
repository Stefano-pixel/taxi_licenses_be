import { existsSync } from 'node:fs';
import { HOME, read, write, inside, lock } from './files';
import { geography } from './validation';
import { validateData } from './data-validation';
import { initialize, auditInventory } from './bootstrap';
import {
  initializeProgress,
  evaluate,
  report,
  updateProgress,
  generate,
  generateDraft,
  publishDataRevision,
  approve,
  approved,
} from './workflow';
import {
  discover,
  acquire,
  extract,
  pdfPages,
  type ExtractionPlan,
} from './sources';
import { populate } from './database';
import { configure } from './configure';

export async function main(args = process.argv.slice(2)) {
  const [command, selection, ...flags] = args;
  const allowed: Record<string, string[]> = {
    init: [],
    inventory: [],
    status: [],
    check: [],
    'validate-data': [],
    run: ['--draft'],
    configure: [],
    discover: ['--online'],
    acquire: ['--online', '--request'],
    extract: ['--plan'],
    'pdf-text': ['--source'],
    approve: ['--by', '--accept-limitations'],
    seed: ['--only', '--check', '--dry-run'],
  };
  if (!Object.hasOwn(allowed, command ?? ''))
    throw new Error(
      'Commands: init, inventory, status, discover, acquire, pdf-text, extract, configure, run, check, approve, seed',
    );
  const opts = new Map<string, string>();
  for (let i = 0; i < flags.length; i++) {
    const flag = flags[i];
    if (!allowed[command].includes(flag) || opts.has(flag))
      throw new Error(`Unknown/duplicate option: ${flag}`);
    if (['--request', '--plan', '--source', '--by', '--only'].includes(flag)) {
      const value = flags[++i];
      if (!value || value.startsWith('--'))
        throw new Error(`Missing value: ${flag}`);
      opts.set(flag, value);
    } else opts.set(flag, 'true');
  }
  if (['init', 'inventory', 'status'].includes(command)) {
    if (selection || flags.length)
      throw new Error('This command takes no arguments');
    if (command === 'status') {
      console.log(JSON.stringify(initializeProgress(), null, 2));
      return;
    }
    await lock(async () => {
      if (command === 'init') await initialize();
      else write(`${HOME}/reports/pipeline-inventory.json`, auditInventory());
    });
    return;
  }
  if (!selection || selection.startsWith('--'))
    throw new Error('Select regional units explicitly: 06 or 06,01');
  const g = geography();
  const selected = selection.split(',').map((s) => {
    const u = g.regional.find((u) => u.elstat_code === s || u.code === s);
    if (!u) throw new Error(`Unknown regional unit: ${s}`);
    return u.elstat_code;
  });
  if (new Set(selected).size !== selected.length)
    throw new Error('Duplicate selection');
  const only = opts.get('--only') ?? 'all';
  if (!['all', 'bases', 'associations'].includes(only))
    throw new Error('Invalid --only');
  if (opts.has('--check') && opts.has('--dry-run'))
    throw new Error('Choose --check or --dry-run');
  const readonly =
    command === 'check' ||
    command === 'validate-data' ||
    (command === 'seed' && (opts.has('--check') || opts.has('--dry-run')));
  const execute = async () => {
    let failed = false;
    for (const code of selected) {
      try {
        if (command === 'configure') {
          configure(code);
          continue;
        }
        if (command === 'discover') {
          const result = await discover(code, opts.has('--online'));
          write(`${HOME}/reports/${code}-discovery.json`, result);
          console.log(
            JSON.stringify({
              code,
              discovery_errors: result.errors,
              exhaustive: false,
            }),
          );
          continue;
        }
        if (command === 'acquire') {
          if (!opts.get('--request')) throw new Error('--request required');
          const source = await acquire(
            code,
            read(opts.get('--request')!),
            opts.has('--online'),
          );
          const entry = initializeProgress().units.find(
            (u) => u.elstat_code === code,
          )!;
          updateProgress(code, {
            status: 'sources_acquired',
            documents: [
              ...entry.documents.filter((s) => s.sha256 !== source.sha256),
              source,
            ],
          });
          console.log(JSON.stringify(source));
          continue;
        }
        if (command === 'pdf-text') {
          if (!opts.get('--source')) throw new Error('--source required');
          write(
            `${HOME}/work/${code}/pdf-text.json`,
            await pdfPages(opts.get('--source')!),
          );
          continue;
        }
        if (command === 'extract') {
          if (!opts.get('--plan')) throw new Error('--plan required');
          const output = `${HOME}/work/${code}/raw.json`;
          if (existsSync(inside(output)))
            throw new Error(
              'Extraction output exists; retain it and select a new reviewed version manually',
            );
          write(
            output,
            await extract(read<ExtractionPlan>(opts.get('--plan')!)),
          );
          updateProgress(code, { status: 'extracted' });
          continue;
        }
        const dataCommand = command === 'run' || command === 'validate-data' || command === 'approve' || command === 'seed';
        const { manifest: m, result } = await evaluate(code, !dataCommand, !dataCommand);
        if (command === 'validate-data') {
          const reportData = validateData(m, result);
          write(`${HOME}/reports/${code}-data-validation.json`, reportData);
          console.log(JSON.stringify(reportData));
          if (reportData.data_status === 'failed') throw new Error(`Data validation failed: ${JSON.stringify(reportData.errors)}`);
          continue;
        }
        if (command === 'run') {
          if (opts.has('--draft')) generateDraft(m, result);
          else publishDataRevision(m, result);
          report(code, result);
          write(`${HOME}/work/${code}/mapping.json`, result.matches);
          console.log(JSON.stringify({code, bases: result.bases.length,
            associations: result.associations.length, anomalies: result.issues,
            approval_status: 'pending_user_review', database_access: false}));
          continue;
        }
        if (result.blocking.length && command !== 'approve' && command !== 'seed')
          throw new Error(`Needs review: ${JSON.stringify(result.blocking)}`);
        if (command === 'approve') {
          if (!opts.get('--by') || !opts.has('--accept-limitations'))
            throw new Error('Approval requires --by and --accept-limitations');
          const dataReport = validateData(m, result);
          if (dataReport.data_status !== 'passed')
            throw new Error(`Data validation failed: ${JSON.stringify(dataReport.errors)}`);
          approve(m, opts.get('--by')!);
        }
        if (command === 'seed') {
          const dataReport = validateData(m, result);
          if (dataReport.data_status !== 'passed')
            throw new Error(`Data validation failed: ${JSON.stringify(dataReport.errors)}`);
        }
        if (command === 'seed' && !opts.has('--check')) {
          if (!approved(m))
            throw new Error('Missing/stale development approval; file hashes no longer match');
          console.log('Dataset not legally certified; documentary review pending.');
          const outcome = await populate(
            m,
            result.bases,
            result.associations,
            opts.has('--dry-run') ? 'dry-run' : 'write',
            only as 'all' | 'bases' | 'associations',
            m.settlement_associations ? read(m.settlement_associations) : [],
          );
          console.log(JSON.stringify(outcome));
          if (!opts.has('--dry-run')) {
            write(`${HOME}/reports/${code}-database-verification.json`, {
              checked_at: new Date().toISOString(),
              ...outcome,
            });
            updateProgress(code, {
              status:
                only === 'all'
                  ? 'completed_development'
                  : 'approved_development',
              seed_status: `verified_${only}`,
            });
          }
        }
        console.log(
          JSON.stringify({
            code,
            bases: result.bases.length,
            associations: result.associations.length,
            coverage: result.coverage.associated,
            anomalies: result.issues,
            approved: approved(m),
            database_access: command === 'seed' && !opts.has('--check'),
          }),
        );
      } catch (e) {
        failed = true;
        const message = (e as Error).message;
        console.error(`${code}: ${message}`);
        if (!readonly) {
          write(`${HOME}/reports/${code}-pipeline-error.json`, {
            at: new Date().toISOString(),
            command,
            message,
            retryable: true,
          });
          updateProgress(code, { status: 'needs_review', last_error: message });
        }
      }
    }
    if (failed) process.exitCode = 1;
  };
  if (readonly) await execute();
  else await lock(execute);
}
if (require.main === module)
  main().catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : 'Pipeline failed');
    process.exitCode = 1;
  });
