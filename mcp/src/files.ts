// Map files on disk, in ONE folder. A tool call can name a file but never a path, so it cannot read or write anywhere else.
import { lstat, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { ToolError } from './session';

export type Ext = '.json' | '.svg' | '.png';
const NAME_OK = /^[A-Za-z0-9][A-Za-z0-9._ -]{0,79}$/;
const MAX_READ_BYTES = 2_000_000;

export class FileStore {
  readonly root: string;
  constructor(root: string) { this.root = resolve(root); }

  /** The full path for a plain file name: letters, digits, space, dot, dash, underscore. No folders, nothing starting with a dot. */
  path(name: string, ext: Ext): string {
    if (!NAME_OK.test(name) || name.includes('..')) {
      throw new ToolError('A file name is plain text such as "ridge-assault" (letters, digits, spaces, dots, dashes, underscores; up to 80 characters). It cannot contain folders.');
    }
    const file = name.toLowerCase().endsWith(ext) ? name : name + ext;
    const full = resolve(this.root, file);
    if (!full.startsWith(this.root + sep)) throw new ToolError('That file name would leave the maps folder.');
    return full;
  }

  async write(name: string, ext: Ext, data: string | Buffer): Promise<string> {
    const full = this.path(name, ext);
    await mkdir(this.root, { recursive: true });
    await writeFile(full, data);
    return full;
  }

  async read(name: string, ext: Ext): Promise<string> {
    const full = this.path(name, ext);
    let st;
    try { st = await lstat(full); } catch { throw new ToolError(`There is no file "${name}" in ${this.root}. Use file_list to see what is there.`); }
    if (st.isSymbolicLink()) throw new ToolError('That file is a link, which is not followed.');
    if (st.size > MAX_READ_BYTES) throw new ToolError('That file is too big to be a map.');
    return readFile(full, 'utf8');
  }

  async list(): Promise<{ name: string; bytes: number }[]> {
    let names: string[];
    try { names = await readdir(this.root); } catch { return []; }
    const out: { name: string; bytes: number }[] = [];
    for (const n of names.sort()) {
      if (!/\.(json|svg|png)$/i.test(n)) continue;
      try { const st = await lstat(resolve(this.root, n)); if (st.isFile()) out.push({ name: n, bytes: st.size }); } catch { /* vanished */ }
    }
    return out;
  }
}
