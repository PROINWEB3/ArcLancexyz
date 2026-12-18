// The production script must not carry build information (commit author, commit message, project IDs)
// and must not load Arc Studio's tracing code. Nothing here reads a .env file or a key.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

function walk(dir, out = []) {
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = path.join(dir, e.name);
    if (e.isDirectory()) walk(rel, out); else if (/\.(ts|tsx|js)$/.test(e.name)) out.push(rel);
  }
  return out;
}

test('build metadata: no source file reads import.meta.env with a variable key or hands the whole object around', () => {
  for (const f of walk('src')) {
    const text = read(f);
    assert.ok(!/import\.meta\.env\s*\[/.test(text), `${f} reads import.meta.env[...]`);
    assert.ok(!/import\.meta\.env\s+as\b/.test(text), `${f} casts the whole import.meta.env`);
    assert.ok(!/=\s*import\.meta\.env\s*[;\n)]/.test(text), `${f} copies the whole import.meta.env`);
    assert.ok(!/\(\s*import\.meta\.env\s*\)/.test(text), `${f} passes the whole import.meta.env`);
  }
});

test('build metadata: the tracing code is only loaded by the development server', () => {
  const main = read('src/main.tsx');
  assert.match(main, /if \(import\.meta\.env\.DEV\) \{[\s\S]*import\('\.\/tracing'\)[\s\S]*import\('\.\/console-capture'\)/);
  assert.ok(!/^import '\.\/(tracing|console-capture)'/m.test(main), 'no plain import of the tracing files');
});

test('build metadata: a real production build has the needed values, none of the build information, and no tracing code', { timeout: 240000 }, async () => {
  const { build } = await import('vite');
  const fakeRegistry = '0x1111111111111111111111111111111111111111';
  const meta = {
    VITE_VERCEL_GIT_COMMIT_AUTHOR_LOGIN: 'zz-meta-author-login',
    VITE_VERCEL_GIT_COMMIT_AUTHOR_NAME: 'zz-meta-author-name',
    VITE_VERCEL_GIT_COMMIT_MESSAGE: 'zz-meta-commit-message',
    VITE_VERCEL_PROJECT_ID: 'zz-meta-project-id',
    VITE_VERCEL_DEPLOYMENT_ID: 'zz-meta-deployment-id',
    VITE_VERCEL_URL: 'zz-meta-preview-url.example',
  };
  const saved = { ...process.env };
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'arclance-build-'));
  const emptyEnvDir = fs.mkdtempSync(path.join(os.tmpdir(), 'arclance-noenv-'));
  Object.assign(process.env, meta, { VITE_USERNAME_REGISTRY_ADDRESS: fakeRegistry });
  try {
    await build({ root: ROOT, envDir: emptyEnvDir, logLevel: 'silent', build: { outDir, emptyOutDir: true, reportCompressedSize: false } });
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
  const files = fs.readdirSync(path.join(outDir, 'assets')).filter((n) => n.endsWith('.js'));
  assert.ok(files.length > 0, 'the build produced scripts');
  const all = files.map((n) => fs.readFileSync(path.join(outDir, 'assets', n), 'utf8')).join('\n');
  assert.ok(all.includes(fakeRegistry), 'a value the app needs is still read from the environment');
  for (const v of Object.values(meta)) assert.ok(!all.includes(v), `${v} must not be in the public script`);
  assert.ok(!all.includes('VITE_VERCEL_'), 'no Vercel build variable names in the public script');
  for (const marker of ['studio-trace-event', 'studio-console-log', '__studioTrace']) assert.ok(!all.includes(marker), `${marker} (Arc Studio tracing) must not be in the production build`);
});

test('build metadata: the unused Circle kit key (a server-side secret) is not read by the browser code', () => {
  const walk = (dir) => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
  for (const f of walk('src').filter((n) => /\.(ts|tsx|js)$/.test(n))) {
    const text = fs.readFileSync(path.join(ROOT, f), 'utf8');
    assert.ok(!/CIRCLE_KIT_KEY|KIT_KEY_NOT_CONFIGURED/.test(text), f + ' must not read a kit key');
  }
});
