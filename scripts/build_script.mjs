import fs from 'node:fs';
import path from 'node:path';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const BLOCKLIST_PATH = path.join(ROOT_DIR, 'blocklist.json');
const BLOCKER_PATH = path.join(ROOT_DIR, 'scripts', 'blocker.js');
const OUTPUT_DIR = path.join(ROOT_DIR, 'public');
const OUTPUT_PATH = path.join(OUTPUT_DIR, 'u.js');
const UPSTREAM_URL = process.env.UPSTREAM_URL || 'https://cdn.jsdelivr.net/npm/@foxreis/tizentube/dist/userScript.js';
const PLACEHOLDER = '/*__BLOCKLIST_START__*/{ channels: [], keywords: [] }/*__BLOCKLIST_END__*/';

function loadBlocklist() {
  const raw = fs.readFileSync(BLOCKLIST_PATH, 'utf8');
  const parsed = JSON.parse(raw);
  if (!Array.isArray(parsed.channels) || !Array.isArray(parsed.keywords)) {
    throw new Error('blocklist.json must contain "channels" and "keywords" arrays');
  }
  return { channels: parsed.channels, keywords: parsed.keywords };
}

async function fetchUpstream() {
  const response = await fetch(UPSTREAM_URL);
  if (!response.ok) {
    throw new Error(`Failed to fetch upstream (${response.status}): ${UPSTREAM_URL}`);
  }
  const text = await response.text();
  if (!text.trim()) {
    throw new Error('Upstream userScript.js is empty');
  }
  return text;
}

async function main() {
  const blocklist = loadBlocklist();
  const blockerTemplate = fs.readFileSync(BLOCKER_PATH, 'utf8');
  if (!blockerTemplate.includes(PLACEHOLDER)) {
    throw new Error('Blocker placeholder not found in scripts/blocker.js');
  }

  const blockerCode = blockerTemplate.replace(PLACEHOLDER, JSON.stringify(blocklist));
  const upstreamCode = await fetchUpstream();

  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  fs.writeFileSync(OUTPUT_PATH, `${blockerCode}\n${upstreamCode}`, 'utf8');
  console.log(`Built ${OUTPUT_PATH} (${blocklist.channels.length} channels, ${blocklist.keywords.length} keywords)`);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
