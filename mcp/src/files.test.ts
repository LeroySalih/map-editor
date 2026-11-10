import { mkdtemp, readFile, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FileStore } from './files';

const store = async () => new FileStore(await mkdtemp(join(tmpdir(), 'mapfiles-')));

describe('file store', () => {
  it('round-trips a file and lists what is there', async () => {
    const f = await store();
    expect(await f.list()).toEqual([]);   // no folder yet
    const path = await f.write('Ridge assault', '.json', '{"a":1}');
    expect(path.endsWith('Ridge assault.json')).toBe(true);
    expect(await f.read('Ridge assault', '.json')).toBe('{"a":1}');
    await f.write('x.svg', '.svg', '<svg/>');
    expect((await f.list()).map((e) => e.name)).toEqual(['Ridge assault.json', 'x.svg']);
  });
  it('only ever reaches inside its folder', async () => {
    const f = await store();
    for (const bad of ['../evil', '..', 'a/b', 'a\\b', '/etc/passwd', '.hidden', 'x..y', '', ' lead', 'x'.repeat(81), 'a\0b', '~/x']) {
      expect(() => f.path(bad, '.json'), JSON.stringify(bad)).toThrow(/plain text|folders/);
    }
    expect(f.path('ok-name_1.2', '.json').startsWith(f.root)).toBe(true);
  });
  it('does not follow a link out of the folder, and refuses a huge file', async () => {
    const f = await store();
    const outside = join(await mkdtemp(join(tmpdir(), 'outside-')), 'secret.json');
    await writeFile(outside, '{"secret":true}');
    await f.write('seed', '.json', '{}');   // creates the folder
    await symlink(outside, join(f.root, 'link.json'));
    await expect(f.read('link', '.json')).rejects.toThrow(/link/);
    await writeFile(join(f.root, 'big.json'), 'x'.repeat(2_000_001));
    await expect(f.read('big', '.json')).rejects.toThrow(/too big/);
    await expect(f.read('missing', '.json')).rejects.toThrow(/no file/);
    expect(await readFile(outside, 'utf8')).toBe('{"secret":true}');
  });
});
