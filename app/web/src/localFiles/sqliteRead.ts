// A small read-only SQLite reader for GeoPackage files (geoPackage.ts), in the browser, with no library. It asks the
// file for the pages it needs, so a large file is never held in memory. It reads whole tables only: no queries, no
// indexes. Changes still in a "-wal" file beside the database cannot be seen (`openElsewhere` says there may be some).
// File format: https://www.sqlite.org/fileformat2.html

/** A File or Blob: anything that can give a part of itself. */
export interface Sliceable {
  size: number;
  slice(start: number, end: number): { arrayBuffer(): Promise<ArrayBuffer> };
}

export type SqlValue = string | number | null | Uint8Array;
export type Row = Record<string, SqlValue>;

export const DAMAGED = 'The file is damaged or only partly downloaded, so it could not be read. Try downloading or saving it again.';
const damaged = (): Error => new Error(DAMAGED);

const BLOCK = 256 * 1024;
const BLOCKS_KEPT = 64;
const MAX_DEPTH = 30;

export interface Column {
  name: string;
  /** Declared type in capitals ("INTEGER", "TEXT(20)", "BOOLEAN"); '' when none. */
  type: string;
  /** The value of rows saved before the column was added. */
  fallback: SqlValue;
}

export interface Table {
  name: string;
  root: number;
  columns: Column[];
  /** The column that is the row's own number (INTEGER PRIMARY KEY; saved as null), or -1. */
  rowid: number;
  /** For each saved value, the column it belongs to. */
  order: number[];
  withoutRowid: boolean;
}

// ---------------------------------------------------------------------------------------------
// CREATE TABLE text: column names, types, defaults and the primary key
// ---------------------------------------------------------------------------------------------
/** Words, quoted names (kept with their quotes), brackets and commas; comments dropped. */
const tokens = (sql: string): string[] =>
  (sql.match(/--[^\n]*|\/\*[\s\S]*?\*\/|"(?:[^"]|"")*"|`(?:[^`]|``)*`|\[[^\]]*\]|'(?:[^']|'')*'|[(),]|[^\s(),"'`[]+/g) ?? []).filter((t) => !t.startsWith('--') && !t.startsWith('/*'));

const unquote = (t: string): string => {
  const q = t[0]!;
  if (q === '[') return t.slice(1, -1);
  return q === '"' || q === '`' || q === "'" ? t.slice(1, -1).replaceAll(q + q, q) : t;
};

const TYPE_ENDS = new Set(['CONSTRAINT', 'PRIMARY', 'NOT', 'NULL', 'UNIQUE', 'CHECK', 'DEFAULT', 'COLLATE', 'REFERENCES', 'GENERATED', 'AS']);

function defaultOf(def: string[]): SqlValue {
  const at = def.findIndex((t) => t.toUpperCase() === 'DEFAULT');
  let t = at < 0 ? undefined : def[at + 1];
  if (t === '(') t = def[at + 2];
  if (t === undefined) return null;
  if (t[0] === "'" || t[0] === '"') return unquote(t);
  if (/^true$/i.test(t)) return 1;
  if (/^false$/i.test(t)) return 0;
  return /^[-+]?(\d|\.\d)/.test(t) && Number.isFinite(Number(t)) ? Number(t) : null;
}

export function parseTable(name: string, root: number, sql: string): Table {
  const all = tokens(sql);
  const defs: string[][] = [[]];
  let depth = 0;
  let i = all.indexOf('(');
  if (i < 0) throw damaged();
  for (; i < all.length; i++) {
    const t = all[i]!;
    if (t === '(' && depth++ === 0) continue;
    if (t === ')' && --depth === 0) break;
    if (t === ',' && depth === 1) defs.push([]);
    else defs.at(-1)!.push(t);
  }
  const withoutRowid = /WITHOUT ROWID/i.test(all.slice(i + 1).join(' '));
  const columns: Column[] = [];
  const unsaved = new Set<number>();
  let key: string[] = [];
  for (const def of defs) {
    const up = def.map((t) => t.toUpperCase());
    const keyAt = up.findIndex((t, k) => t === 'PRIMARY' && up[k + 1] === 'KEY');
    if (['CONSTRAINT', 'PRIMARY', 'UNIQUE', 'CHECK', 'FOREIGN'].includes(up[0] ?? '')) {
      if (keyAt >= 0) {
        let nested = 0;
        let fresh = true;
        for (const t of def.slice(keyAt + 2)) {
          if (t === '(') nested++;
          else if (t === ')') {
            if (--nested === 0) break;
          } else if (t === ',') fresh = true;
          else if (fresh) {
            key.push(unquote(t));
            fresh = false;
          }
        }
      }
      continue;
    }
    if (!def.length) continue;
    const end = up.findIndex((t, k) => k > 0 && TYPE_ENDS.has(t));
    const col: Column = { name: unquote(def[0]!), type: up.slice(1, end < 0 ? undefined : end).join(' ').replace(/ ?([(),]) ?/g, '$1'), fallback: defaultOf(def) };
    if (keyAt >= 0) key = [col.name];
    // A worked-out column that is not STORED has no value in the file.
    if (up.some((t, k) => k > 0 && t === 'AS' && up[k + 1] === '(') && !up.includes('STORED')) unsaved.add(columns.length);
    columns.push(col);
  }
  const indexOf = (n: string): number => columns.findIndex((c) => c.name.toLowerCase() === n.toLowerCase());
  const keys = [...new Set(key.map(indexOf))];
  if (keys.includes(-1)) throw damaged();
  const saved = columns.map((_, k) => k).filter((k) => !unsaved.has(k));
  return {
    name,
    root,
    columns,
    rowid: !withoutRowid && keys.length === 1 && columns[keys[0]!]!.type === 'INTEGER' ? keys[0]! : -1,
    order: withoutRowid ? [...keys, ...saved.filter((k) => !keys.includes(k))] : saved,
    withoutRowid,
  };
}

// ---------------------------------------------------------------------------------------------
// The file: pages, b-trees, records
// ---------------------------------------------------------------------------------------------
export class SqliteFile {
  private readonly blocks = new Map<number, Uint8Array>();
  private readonly tables = new Map<string, { type: string; root: number; sql: string; name: string }>();
  private text = new TextDecoder('utf-8');
  private pageSize = 0;
  private usable = 0;
  private pages = 0;
  /** The file was last used in the way QGIS uses a file it has open: the newest changes may still be beside it. */
  openElsewhere = false;

  private constructor(private readonly file: Sliceable) {}

  static async open(file: Sliceable): Promise<SqliteFile> {
    const db = new SqliteFile(file);
    const head = new Uint8Array(await file.slice(0, 100).arrayBuffer());
    if (!isSqlite(head)) throw new Error('This is not a GeoPackage, or it is damaged or protected by a password.');
    if (head.length < 100) throw damaged();
    const v = new DataView(head.buffer);
    const size = v.getUint16(16);
    db.pageSize = size === 1 ? 65_536 : size;
    db.usable = db.pageSize - head[20]!;
    if (db.pageSize < 512 || (db.pageSize & (db.pageSize - 1)) !== 0 || db.usable < 480) throw damaged();
    db.pages = Math.floor(file.size / db.pageSize);
    // The page count in the header counts only when it was written by the last change.
    if (v.getUint32(24) === v.getUint32(92) && v.getUint32(28) > db.pages) throw new Error('The file is only partly downloaded or copied. Download or copy it again.');
    db.openElsewhere = head[18] === 2 || head[19] === 2;
    const encoding = v.getUint32(56);
    if (encoding === 2 || encoding === 3) db.text = new TextDecoder(encoding === 2 ? 'utf-16le' : 'utf-16be');
    const schema = parseTable('sqlite_schema', 1, 'CREATE TABLE s(type TEXT, name TEXT, tbl_name TEXT, rootpage INTEGER, sql TEXT)');
    for await (const rows of db.read(schema)) {
      for (const r of rows) {
        if ((r.type === 'table' || r.type === 'view') && typeof r.name === 'string' && typeof r.sql === 'string') db.tables.set(r.name.toLowerCase(), { type: r.type, root: Number(r.rootpage), sql: r.sql, name: r.name });
      }
    }
    return db;
  }

  /** 'table', 'view', or undefined when there is none. */
  kind = (name: string): string | undefined => this.tables.get(name.toLowerCase())?.type;

  table(name: string): Table | null {
    const t = this.tables.get(name.toLowerCase());
    // Virtual tables (root 0) and views have no rows of their own.
    return t && t.type === 'table' && t.root > 0 ? parseTable(t.name, t.root, t.sql) : null;
  }

  /** All rows of a small table; none when it is not there. */
  async all(name: string, maxBytes = 8 * 1024 * 1024): Promise<Row[]> {
    const t = this.table(name);
    const out: Row[] = [];
    if (t) for await (const rows of this.read(t, this.limit(maxBytes))) out.push(...rows);
    return out;
  }

  private limit(maxBytes: number): (bytes: number) => void {
    let used = 0;
    return (bytes) => {
      if ((used += bytes) > maxBytes) throw damaged();
    };
  }

  /** The rows of a table, a page at a time. `onRead` is told of the bytes about to be read and may throw to stop. */
  async *read(table: Table, onRead: (bytes: number) => void = () => {}): AsyncGenerator<Row[]> {
    // No part of the file belongs to two rows, so reading more than its size means it points back into itself.
    let used = 0;
    const count = (bytes: number): void => {
      if ((used += bytes) > this.file.size) throw damaged();
      onRead(bytes);
    };
    yield* this.walk(table, table.root, 0, new Set(), count);
  }

  private async *walk(table: Table, no: number, depth: number, seen: Set<number>, onRead: (bytes: number) => void): AsyncGenerator<Row[]> {
    if (depth > MAX_DEPTH || seen.has(no)) throw damaged();
    seen.add(no);
    onRead(this.pageSize);
    const page = await this.page(no);
    const v = new DataView(page.buffer, page.byteOffset, page.byteLength);
    const start = no === 1 ? 100 : 0;
    const type = page[start]!;
    const leaf = type === 13 || type === 10;
    if (type !== (table.withoutRowid ? (leaf ? 10 : 2) : leaf ? 13 : 5)) throw damaged();
    const cells = v.getUint16(start + 3);
    const pointers = start + (leaf ? 8 : 12);
    const rows: Row[] = [];
    for (let i = 0; i < cells; i++) {
      let at = v.getUint16(pointers + i * 2);
      if (!leaf) {
        if (rows.length) yield rows.splice(0);
        yield* this.walk(table, v.getUint32(at), depth + 1, seen, onRead);
        if (!table.withoutRowid) continue; // these cells only point the way; without row numbers they are rows too
        at += 4;
      }
      let length: number;
      let rowid = 0;
      [length, at] = varint(page, at);
      if (!table.withoutRowid) [rowid, at] = varint(page, at);
      const here = this.heldInPage(length, table.withoutRowid);
      if (at + here > page.length) throw damaged();
      let payload = page.subarray(at, at + here);
      if (here < length) {
        onRead(length - here);
        payload = await this.overflow(payload, length, v.getUint32(at + here));
      }
      rows.push(this.record(table, payload, rowid));
    }
    if (rows.length) yield rows;
    if (!leaf) yield* this.walk(table, v.getUint32(start + 8), depth + 1, seen, onRead);
  }

  /** How much of a row is in its own page; the rest is in a chain of overflow pages. */
  private heldInPage(length: number, index: boolean): number {
    const u = this.usable;
    const max = index ? Math.floor(((u - 12) * 64) / 255) - 23 : u - 35;
    if (length <= max) return length;
    const min = Math.floor(((u - 12) * 32) / 255) - 23;
    const k = min + ((length - min) % (u - 4));
    return k <= max ? k : min;
  }

  private async overflow(first: Uint8Array, length: number, next: number): Promise<Uint8Array> {
    const out = new Uint8Array(length);
    out.set(first);
    let at = first.length;
    while (at < length) {
      const page = await this.page(next);
      const part = page.subarray(4, Math.min(this.usable, 4 + length - at));
      out.set(part, at);
      at += part.length;
      next = new DataView(page.buffer, page.byteOffset, 4).getUint32(0);
    }
    return out;
  }

  private record(table: Table, p: Uint8Array, rowid: number): Row {
    const v = new DataView(p.buffer, p.byteOffset, p.byteLength);
    let [end, h] = varint(p, 0);
    if (end > p.length) throw damaged();
    let at = end;
    const values: SqlValue[] = [];
    while (h < end) {
      let t: number;
      [t, h] = varint(p, h);
      const size = t < 5 ? t : t === 5 ? 6 : t < 8 ? 8 : t < 12 ? 0 : (t - (t % 2 ? 13 : 12)) / 2;
      if (at + size > p.length) throw damaged();
      if (t === 0) values.push(null);
      else if (t === 1) values.push(v.getInt8(at));
      else if (t === 2) values.push(v.getInt16(at));
      else if (t === 3) values.push(v.getInt8(at) * 65_536 + v.getUint16(at + 1));
      else if (t === 4) values.push(v.getInt32(at));
      else if (t === 5) values.push(v.getInt16(at) * 4_294_967_296 + v.getUint32(at + 2));
      else if (t === 6) {
        const n = v.getBigInt64(at);
        values.push(Number.isSafeInteger(Number(n)) ? Number(n) : String(n));
      } else if (t === 7) values.push(v.getFloat64(at));
      else if (t === 8 || t === 9) values.push(t - 8);
      else if (t < 12) throw damaged();
      else values.push(t % 2 ? this.text.decode(p.subarray(at, at + size)) : p.slice(at, at + size));
      at += size;
    }
    const row: Row = {};
    for (const c of table.columns) row[c.name] = c.fallback;
    table.order.forEach((k, i) => {
      if (i < values.length) row[table.columns[k]!.name] = values[i]!;
    });
    if (table.rowid >= 0) row[table.columns[table.rowid]!.name] = rowid;
    return row;
  }

  private async page(no: number): Promise<Uint8Array> {
    if (no < 1 || no > this.pages) throw damaged();
    const from = (no - 1) * this.pageSize;
    const index = Math.floor(from / BLOCK);
    let block = this.blocks.get(index);
    if (block) this.blocks.delete(index); // put back at the end: the oldest is dropped first
    else block = new Uint8Array(await this.file.slice(index * BLOCK, Math.min((index + 1) * BLOCK, this.file.size)).arrayBuffer());
    this.blocks.set(index, block);
    if (this.blocks.size > BLOCKS_KEPT) this.blocks.delete(this.blocks.keys().next().value!);
    return block.subarray(from - index * BLOCK, from - index * BLOCK + this.pageSize);
  }
}

export const isSqlite = (head: Uint8Array): boolean => new TextDecoder('latin1').decode(head.subarray(0, 16)) === 'SQLite format 3\0';

/** [value, the position after it]. Row numbers beyond 2^53 lose their last digits; lengths never get there. */
function varint(b: Uint8Array, at: number): [number, number] {
  let n = 0;
  for (let i = 0; i < 8; i++) {
    const c = b[at + i];
    if (c === undefined) throw damaged();
    n = n * 128 + (c & 0x7f);
    if (c < 0x80) return [n, at + i + 1];
  }
  if (b[at + 8] === undefined) throw damaged();
  // Nine bytes: a full 64-bit number, which may be negative.
  let big = 0n;
  for (let i = 0; i < 8; i++) big = (big << 7n) | BigInt(b[at + i]! & 0x7f);
  return [Number(BigInt.asIntN(64, (big << 8n) | BigInt(b[at + 8]!))), at + 9];
}
