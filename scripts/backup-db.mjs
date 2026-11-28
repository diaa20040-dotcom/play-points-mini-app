import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dbPath = process.env.DB_PATH || path.join(root, 'data', 'play.db');
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const outDir = process.env.BACKUP_DIR || path.join(root, 'data', 'backups');

fs.mkdirSync(outDir, { recursive: true });
if (!fs.existsSync(dbPath)) {
  console.error('Database not found:', dbPath);
  process.exit(1);
}
const dest = path.join(outDir, `play-${stamp}.db`);
fs.copyFileSync(dbPath, dest);
console.log('Backup saved:', dest);