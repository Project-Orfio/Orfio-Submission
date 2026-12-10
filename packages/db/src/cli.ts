import { initializeDatabase, migrateDatabase, seedDemoDatabase } from './index.js';

const [command, path, extra] = process.argv.slice(2);

try {
  if (!path || extra !== undefined) {
    throw new Error('Supply one database path. See docs/04-database-schema.md for examples.');
  }

  switch (command) {
    case 'init':
      console.info('Applied migrations:', initializeDatabase(path));
      break;
    case 'migrate':
      console.info('Applied migrations:', migrateDatabase(path));
      break;
    case 'seed':
      console.info('Demo rows inserted:', seedDemoDatabase(path));
      break;
    default:
      throw new Error(`Unknown database command: ${command}`);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
