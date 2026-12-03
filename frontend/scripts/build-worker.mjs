import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function ensureSafeCacheDir() {
  // Always override: CF build env may provide an SWC_NATIVE_BINDING_CACHE path whose
  // parent dirs fail SWC's sticky-bit/writable-by-other-user security check.
  const candidates = [
    path.join(process.cwd(), '.cache', 'swc-native'),
    path.join(os.tmpdir(), `swc-native-${process.uid ?? 'u'}`),
  ];
  for (const base of candidates) {
    try {
      fs.mkdirSync(base, { recursive: true, mode: 0o700 });
      try { fs.chmodSync(base, 0o700); } catch {}
      const probe = path.join(base, '.probe');
      fs.writeFileSync(probe, 'ok');
      fs.unlinkSync(probe);
      process.env.SWC_NATIVE_BINDING_CACHE = base;
      return base;
    } catch (e) {
      console.warn('[build-worker] cache dir unusable:', base, e?.message || e);
    }
  }
  // Last resort: disable custom cache env; SWC will use its default.
  delete process.env.SWC_NATIVE_BINDING_CACHE;
  return null;
}

ensureSafeCacheDir();

const result = spawnSync('npx', ['opennextjs-cloudflare', 'build'], {
  stdio: 'inherit',
  env: process.env,
  shell: process.platform === 'win32',
});

process.exit(result.status ?? 1);
