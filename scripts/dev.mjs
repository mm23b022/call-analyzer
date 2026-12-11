// Runs the backend and the frontend dev server together.
import { spawn } from 'node:child_process';
const run = (name, args) => {
  const p = spawn('npm', args, { stdio: 'inherit', shell: process.platform === 'win32' });
  p.on('exit', (code) => {
    console.log(`[${name}] exited with ${code}`);
    process.exit(code ?? 0);
  });
  return p;
};
run('server', ['run', 'dev', '--prefix', 'server']);
run('web', ['run', 'dev', '--prefix', 'web']);
