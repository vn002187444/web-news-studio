import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';

if (!process.env.SWC_NATIVE_BINDING_CACHE) {
  process.env.SWC_NATIVE_BINDING_CACHE = path.join(os.tmpdir(), 'swc-native-cache');
}

const result = spawnSync('npx', ['opennextjs-cloudflare', 'build'], {
  stdio: 'inherit',
  env: process.env,
  shell: process.platform === 'win32',
});

process.exit(result.status ?? 1);
