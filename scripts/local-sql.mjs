import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const mode = process.argv[2];
if (!['seed', 'check'].includes(mode)) throw new Error('Expected seed or check');
const seed = mode === 'seed';
const files = seed
  ? ['seed/quran_snapshot.sql', 'seed/demo.sql', 'seed/local_test_admin.sql']
  : ['tests/database.test.sql'];
const input = files.map(file => readFileSync(new URL('../supabase/' + file, import.meta.url), 'utf8')).join('\n');
const result = spawnSync('docker', [
  'exec', '-i', 'supabase_db_ghars', 'psql', '-X', '-q', '-v', 'ON_ERROR_STOP=1',
  '-U', 'postgres', '-d', 'postgres', ...(seed ? ['--single-transaction'] : []), '-f', '-',
], { input, stdio: ['pipe', 'inherit', 'inherit'] });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
