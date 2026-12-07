// Types for installer.mjs (coworker installs), for the TypeScript tests.
export interface FileEntry {
  size: number;
  sha256: string;
}
export interface InstallManifest {
  version: string;
  app?: string;
  files: Record<string, FileEntry>;
}
export interface Installed {
  version: string;
  app?: string;
  files: Record<string, FileEntry>;
}
export function readJson(path: string): unknown;
export function planInstall(manifest: InstallManifest | null, installed: Installed | null, present?: (rel: string) => boolean): {
  version: string | null;
  todo: string[];
  bytes: number;
  newer: boolean;
};
export function copyVerified(src: string, dest: string, want: FileEntry, onBytes?: (n: number) => void): Promise<{ ok: boolean; why?: string }>;
export function fetchZip(src: string, dest: string, rel: string, want: FileEntry, onBytes?: (n: number) => void): Promise<{ ok: boolean; why?: string; local: string }>;
export const APP_PARTS: string[];
export function swapApp(dest: string, rename?: (from: string, to: string) => void): string | null;
export function removeQuietly(dir: string): void;
export function unpackApp(dest: string, zip: string, sha256: string): void;
export function renameRetry(from: string, to: string): void;
export function writeJson(path: string, value: unknown): void;
export function putBackLines(fail: string): string;
export interface InstallProgress {
  phase: 'waiting' | 'copying' | 'copied';
  done: number;
  total: number;
  waiting?: number;
}
export function runInstall(opts: {
  src: string;
  dest: string;
  start?: boolean;
  log?: (line: string) => void;
  keepPrevious?: boolean;
  waitForSync?: boolean;
  retryMs?: number;
  stallMs?: number;
  progress?: (p: InstallProgress) => void;
}): Promise<{ code: number; version: string; previousApp: string | null }>;
export const START_MENU_NAME: string;
export const SHORTCUTS_VERSION: number;
export function hiddenCommand(vbsPath: string, args: string[]): { command: string; args: string[] };
export function makeShortcuts(dest: string): { made: string[]; failed: string[] };
export function shortcutsCurrent(dest: string): boolean;
export const ACTIVITY_KEY_FILE: string;
export function activityFileName(login: string, install?: boolean): string;
export function encryptActivity(publicKeyPem: string, fileName: string, value: unknown): Record<string, unknown>;
export function activityFolderFor(src: string): string | null;
export function recordInstallActivity(
  src: string,
  installed: { version?: string; installStartedAt?: string; installFinishedAt?: string },
  who?: { login?: string | null; computer?: string | null; version?: string | null },
): string | null;
