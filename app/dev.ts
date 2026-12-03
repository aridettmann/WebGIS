// `npm run dev`: starts the API/tile server and the Vite dev server together.
import { spawn } from 'node:child_process';

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const children = ['app/server', 'app/web'].map((workspace) =>
  spawn(npm, ['run', 'dev', '--workspace', workspace], { stdio: 'inherit', shell: process.platform === 'win32' }),
);
const stop = (): void => children.forEach((child) => child.kill());
process.on('SIGINT', stop);
children.forEach((child) => child.on('exit', stop));
