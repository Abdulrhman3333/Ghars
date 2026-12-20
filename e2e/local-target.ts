import { readFileSync, existsSync } from 'node:fs';
import { parseEnv } from 'node:util';

// Check the development server configuration before any account is used.
export default function checkLocalTarget() {
  let database = process.env.NEXT_PUBLIC_SUPABASE_URL;
  for (const path of ['.env.development.local', '.env.local', '.env.development', '.env']) {
    if (!database && existsSync(path)) database = parseEnv(readFileSync(path, 'utf8')).NEXT_PUBLIC_SUPABASE_URL;
  }
  for (const target of [process.env.E2E_BASE_URL ?? 'http://localhost:3000', database]) {
    if (!target || !['localhost', '127.0.0.1', '[::1]'].includes(new URL(target).hostname)) {
      throw new Error('Account tests require a local app and local Supabase. See docs/release.md.');
    }
  }
}
