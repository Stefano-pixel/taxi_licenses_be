import { spawnSync } from 'node:child_process';
import { write } from './files';

const commands = [
  'npm run taxi:pipeline -- validate-data 01',
  'npm run taxi:pipeline -- validate-data 04',
  'npm run taxi:pipeline -- validate-data 05',
  'npm run taxi:pipeline -- check 01',
  'npm run taxi:pipeline -- check 04',
  'npm run taxi:pipeline -- check 05',
  'npm run build',
  'npm run test:taxi-pipeline -- --runInBand',
];

const results = commands.map((command) => {
  const completed = spawnSync(command, {
    cwd: process.cwd(),
    shell: true,
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024,
  });
  const output = `${completed.stdout ?? ''}${completed.stderr ?? ''}`;
  return {
    command,
    exit_code: completed.status ?? 1,
    output,
    error: completed.error?.message ?? null,
  };
});

const report = {
  checked_at: new Date().toISOString(),
  database_access: false,
  seed_executed: false,
  status: results.every((result) => result.exit_code === 0) ? 'passed' : 'failed',
  results,
};
write('data/taxi-bases/reports/01-04-05-build-test-results.json', report);
console.log(JSON.stringify({ status: report.status,
  results: results.map(({command, exit_code}) => ({command, exit_code})) }));
if (report.status !== 'passed') process.exitCode = 1;
