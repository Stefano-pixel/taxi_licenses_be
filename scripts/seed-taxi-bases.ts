import { main } from './taxi-pipeline/cli';

// Compatibility entry point: shared validation, approval, transaction and DB guard.
const [region, ...flags] = process.argv.slice(2);
main(['seed', region ?? '', '--only', 'bases', ...flags]).catch(
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : 'Taxi seed failed');
    process.exitCode = 1;
  },
);
