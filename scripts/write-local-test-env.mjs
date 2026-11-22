import { existsSync, writeFileSync } from 'node:fs';

const path = '.env.test.local';
if (existsSync(path)) {
  console.log(`${path} already exists; leaving it unchanged.`);
  process.exit(0);
}

const password = 'GharsDemo#2026';
const values = {
  GHARS_ADMIN_EMAIL: 'demo-t1@ghars-demo.local',
  GHARS_ADMIN_PASSWORD: password,
  GHARS_TEACHER_EMAIL: 'demo-t1@ghars-demo.local',
  GHARS_TEACHER_PASSWORD: password,
  GHARS_STUDENT_EMAIL: 'demo-x01@ghars-demo.local',
  GHARS_STUDENT_PASSWORD: password,
};

writeFileSync(
  path,
  `${Object.entries(values).map(([key, value]) => `${key}=${value}`).join('\n')}\n`,
  'utf8',
);
console.log(`Created ${path} with local demo test accounts (values not shown).`);
