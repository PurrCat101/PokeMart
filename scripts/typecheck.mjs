import { spawnSync } from 'node:child_process';
import { readdirSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc');
for (const dir of [...readdirSync('apps').map((d) => 'apps/' + d), 'tests']) {
  if (!existsSync(dir + '/tsconfig.json')) continue;
  console.log(dir);
  const { status } = spawnSync(process.execPath, [tsc, '--noEmit', '-p', dir], { stdio: 'inherit' });
  if (status !== 0) process.exitCode = 1;
}
