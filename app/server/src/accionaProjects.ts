// GET /api/acciona-projects -> ACCIONA's own projects from this computer's RenewMap file (<referenceDir>/acciona-projects.json,
// made by tools/build_acciona_projects.py): { available, date, projects }. `available` false, with no error, when the file
// is not on this computer. Read again when the file changes. Nothing is written; RenewMap data is licensed and stays local.
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { NO_ACCIONA_FILE, type AccionaFile, type AccionaProject } from '@webgis/geometry/accionaProjects';

export const ACCIONA_FILE = 'acciona-projects.json';

export class AccionaProjects {
  private readonly path: string;
  private made: { key: string; file: AccionaFile } | null = null;

  constructor(referenceDir: string) {
    this.path = join(referenceDir, ACCIONA_FILE);
  }

  read(): AccionaFile {
    try {
      const st = statSync(this.path);
      const key = `${st.mtimeMs}:${st.size}`;
      if (this.made?.key !== key) {
        const raw = JSON.parse(readFileSync(this.path, 'utf8')) as { date?: unknown; projects?: unknown };
        if (!Array.isArray(raw.projects)) return NO_ACCIONA_FILE;
        this.made = { key, file: { available: true, date: typeof raw.date === 'string' ? raw.date : null, projects: raw.projects as AccionaProject[] } };
      }
      return this.made.file;
    } catch {
      return NO_ACCIONA_FILE; // not on this computer, or half-copied: the app says so in plain words
    }
  }
}

export function registerAccionaRoutes(app: FastifyInstance, referenceDir: string): AccionaProjects {
  const acciona = new AccionaProjects(referenceDir);
  app.get('/api/acciona-projects', async () => acciona.read());
  return acciona;
}
