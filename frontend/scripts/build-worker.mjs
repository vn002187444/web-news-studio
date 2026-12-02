import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function ensureSafeCacheDir() {
  const base = process.env.SWC_NATIVE_BINDING_CACHE || path.join(process.cwd(), '.cache', 'swc-native');
  try {
    fs.mkdirSync(base, { recursive: true, mode: 0o700 });
    try { fs.chmodSync(base, 0o700); } catch {}
    // verify writable
    const probe = path.join(base, '.probe');
    fs.writeFileSync(probe, 'ok');
    fs.unlinkSync(probe);
    process.env.SWC_NATIVE_BINDING_CACHE = base;
    return base;
  } catch (e) {
    console.warn('[build-worker] cache dir unusable, disabling SWC native cache dir:', e?.message || e);
    // Fallback: disable custom cache env and let SWC decide; also try HOME cache
    delete process.env.SWC_NATIVE_BINDING_CACHE;
    return null;
  }
}

ensureSafeCacheDir();

const result = spawnSync('npx', ['opennextjs-cloudflare', 'build'], {
  stdio: 'inherit',
  env: process.env,
  shell: process.platform === 'win32',
});

process.exit(result.status ?? 1);
