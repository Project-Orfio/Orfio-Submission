import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { env } from 'node:process';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

test('F-11 native actuator safety state machine', () => {
  const dir = fileURLToPath(new URL('../', import.meta.url));
  const work = mkdtempSync(join(tmpdir(), 'orfio-light-switch-'));
  try {
    const exe = join(work, 'light-switch-host');
    execFileSync(env.CXX || 'c++', [
      '-std=c++11', '-Wall', '-Wextra', '-Werror', '-pedantic',
      '-I', join(dir, 'lib/light-switch'), join(dir, 'lib/light-switch/controller.cpp'),
      join(dir, 'test/light-switch-host.cpp'), '-o', exe,
    ], { timeout: 30000 });
    const result = execFileSync(exe, { encoding: 'utf8', timeout: 5000 });
    expect(result.trim()).toBe('F-11: 6 native actuator test groups passed');
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}, 40000);
