import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const command =
  process.platform === 'win32'
    ? 'npx.cmd supabase status -o env'
    : 'npx supabase status -o env';
const result = spawnSync(command, { encoding: 'utf8', shell: true });

if (result.error || result.status !== 0) {
  console.error('Could not read local Supabase status. Start it with `npm run db:start` first.');
  process.exit(1);
}

const status = new Map();
for (const line of result.stdout.split(/\r?\n/)) {
  const match = line.match(/^([A-Z_]+)=(.*)$/);
  if (!match) continue;
  const value = match[2].trim().replace(/^["']|["']$/g, '');
  status.set(match[1], value);
}

const apiUrl = status.get('API_URL');
const anonKey = status.get('ANON_KEY');
if (!apiUrl || !anonKey) {
  console.error('Local Supabase did not return API_URL and ANON_KEY.');
  process.exit(1);
}

const host = new URL(apiUrl).hostname;
if (host !== '127.0.0.1' && host !== 'localhost') {
  console.error('Refusing to write a non-local Supabase URL to the development env file.');
  process.exit(1);
}

const envFile = '.env.development.local';
const existing = existsSync(envFile) ? readFileSync(envFile, 'utf8') : '';
const keptLines = existing
  .split(/\r?\n/)
  .filter((line) => !/^\s*NEXT_PUBLIC_SUPABASE_(URL|ANON_KEY)\s*=/.test(line));
while (keptLines.at(-1) === '') keptLines.pop();

keptLines.push(
  `NEXT_PUBLIC_SUPABASE_URL=${apiUrl}`,
  `NEXT_PUBLIC_SUPABASE_ANON_KEY=${anonKey}`,
);
writeFileSync(envFile, `${keptLines.join('\n')}\n`, 'utf8');

console.log(`Wrote local Supabase URL and anon key to ${envFile} (values not shown).`);
