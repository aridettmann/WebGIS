// Types for make-activity-key.mjs, for the TypeScript tests.
export function defaultPaths(env?: Record<string, string | undefined>): { privatePath: string; publicPath: string };
export function privateKeyPlaceProblem(path: string, repo?: string): string | null;
export function makeActivityKeys(opts: { privatePath: string; publicPath: string; replace?: boolean; repo?: string }): { privatePath: string; publicPath: string };
