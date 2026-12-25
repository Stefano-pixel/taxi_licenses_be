import { createHash, randomUUID } from 'node:crypto';
import {
  existsSync,
  readFileSync,
  readdirSync,
  mkdirSync,
  writeFileSync,
  renameSync,
  unlinkSync,
  openSync,
  closeSync,
} from 'node:fs';
import { resolve, dirname, relative, isAbsolute, sep } from 'node:path';

export const ROOT = resolve(__dirname, '../..');
export const HOME = 'data/taxi-bases';
export function inside(path: string, root = ROOT): string {
  const full = resolve(root, path);
  const rel = relative(root, full);
  if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel))
    throw new Error('Path outside workspace');
  return full;
}
export const read = <T>(path: string): T =>
  JSON.parse(readFileSync(inside(path), 'utf8')) as T;
export const sha = (bytes: Buffer | string) =>
  createHash('sha256').update(bytes).digest('hex');
export const digest = (path: string) => sha(readFileSync(inside(path)));
export function write(path: string, value: unknown) {
  const full = inside(path);
  mkdirSync(dirname(full), { recursive: true });
  const tmp = `${full}.${randomUUID()}.tmp`;
  try {
    writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
    renameSync(tmp, full);
  } finally {
    if (existsSync(tmp)) unlinkSync(tmp);
  }
}
export function lock<T>(fn: () => Promise<T>): Promise<T> {
  const path = inside(`${HOME}/.pipeline.lock`);
  mkdirSync(dirname(path), { recursive: true });
  const fd = openSync(path, 'wx');
  writeFileSync(
    fd,
    JSON.stringify({ pid: process.pid, started: new Date().toISOString() }),
  );
  return fn().finally(() => {
    closeSync(fd);
    unlinkSync(path);
  });
}
export function inventory(path: string): string[] {
  if (!existsSync(inside(path))) return [];
  return readdirSync(inside(path), { withFileTypes: true }).flatMap((e) => {
    if (['.git', 'node_modules', 'dist', 'build'].includes(e.name)) return [];
    const p = `${path}/${e.name}`;
    return e.isDirectory() ? inventory(p) : [p];
  });
}
export const manifestPath = (code: string) => `${HOME}/manifests/${code}.json`;
export const approvalPath = (code: string) => `${HOME}/approvals/${code}.json`;
