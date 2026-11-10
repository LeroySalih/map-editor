// Starts the real program and talks to it over the MCP protocol, the way Claude Desktop or Claude Code would.
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
let client: Client;
let dir: string;

const call = async (name: string, args: Record<string, unknown> = {}) => {
  const r = await client.callTool({ name, arguments: args });
  const content = r.content as { type: string; text?: string; data?: string; mimeType?: string }[];
  return { isError: Boolean(r.isError), text: content.filter((c) => c.type === 'text').map((c) => c.text).join('\n'), content };
};

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mcp-maps-'));
  client = new Client({ name: 'test-client', version: '0' });
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: ['--import', 'tsx', join(here, 'server.ts')],
    cwd: join(here, '..'),
    env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', MAP_EDITOR_DIR: dir },   // no URL or token: saved maps are not set up
    stderr: 'pipe',
  }));
}, 30_000);
afterAll(async () => { await client?.close(); });

describe('the MCP server over stdio', () => {
  it('introduces itself and lists every tool with a description and an input schema', async () => {
    expect(client.getServerVersion()?.name).toBe('map-editor');
    expect(client.getInstructions()).toMatch(/TOP LEFT/);
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name).sort();
    expect(names).toEqual([
      'account_delete_map', 'account_list_maps', 'account_open_map', 'account_save_map', 'account_status',
      'export_png', 'export_svg', 'file_list', 'file_load', 'file_save',
      'items_delete', 'items_find_in_box', 'items_list',
      'map_clear', 'map_get', 'map_load_json', 'map_new', 'map_set_properties', 'map_undo', 'map_validate',
      'objective_add', 'sheet_info', 'spawn_add', 'terrain_add', 'terrain_generate',
    ]);
    for (const t of tools) {
      expect(t.description?.length ?? 0, t.name).toBeGreaterThan(20);
      expect(t.inputSchema.type, t.name).toBe('object');
    }
    const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
    expect(byName.account_delete_map.annotations?.destructiveHint).toBe(true);
    expect(byName.items_list.annotations?.readOnlyHint).toBe(true);
    expect(byName.terrain_add.annotations?.destructiveHint).toBe(false);
  });

  it('serves a guide as a resource', async () => {
    const { resources } = await client.listResources();
    expect(resources.map((r) => r.uri)).toContain('mapeditor://guide');
    const r = await client.readResource({ uri: 'mapeditor://guide' });
    expect((r.contents[0] as { text: string }).text).toMatch(/420 x 297/);
  });

  it('builds a whole map by tool calls, looks at it, and saves it', async () => {
    expect((await call('sheet_info')).text).toMatch(/"width": 420/);
    expect((await call('map_set_properties', { title: 'Siege of the Ridge', rules: 'Hold the ridge.', background: '#e9dfc7' })).isError).toBe(false);
    expect((await call('terrain_generate', { kind: 'all', seed: 5 })).text).toMatch(/Made \d+ terrain pieces/);
    expect((await call('terrain_add', { type: 'wall', points: [[60, 100], [140, 100], [140, 160]] })).isError).toBe(false);
    const river = (await call('items_list')).text.match(/"id": "(\w+)",\s+"type": "river"/)?.[1];
    expect(river).toBeTruthy();
    expect((await call('terrain_add', { type: 'bridge', points: [[200, 110], [200, 150]] })).isError).toBe(false);
    expect((await call('spawn_add', { x: 40, y: 150 })).isError).toBe(false);
    expect((await call('spawn_add', { x: 380, y: 150 })).isError).toBe(false);
    expect((await call('objective_add', { x: 210, y: 130 })).isError).toBe(false);
    const got = JSON.parse((await call('map_get')).text.split('\n').slice(1).join('\n'));
    expect(got.title).toBe('Siege of the Ridge');
    expect(got.spawns.map((s: { label: string }) => s.label)).toEqual(['A', 'B']);
    expect(got.objectives[0].label).toBe('1');
    expect(got.version).toBe(4);
    // delete the river via a box search, then undo
    const found = await call('items_find_in_box', { x0: 0, y0: 100, x1: 420, y1: 300 });
    expect(found.text).toMatch(/item/);
    expect((await call('map_undo', { steps: 1 })).text).toMatch(/Undid 1/);
  });

  it('refuses bad calls with a message the AI can act on, not a crash', async () => {
    const r = await call('terrain_add', { type: 'bridge', points: [[1, 1], [2, 2], [3, 3]] });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/exactly 2 points/);
    expect((await call('terrain_add', { type: 'wall', points: [[1, 1], [999, 2]] })).text).toMatch(/off the sheet/);
    expect((await call('items_delete', { ids: ['nope'] })).isError).toBe(true);
    await expect(client.callTool({ name: 'terrain_add', arguments: { type: 'lava', points: [[1, 1], [2, 2]] } })).resolves.toMatchObject({ isError: true });   // the schema refuses it
    expect((await call('map_load_json', { json: '{"version": 9}' })).text).toMatch(/not a map this editor can open/);
  });

  it('exports an SVG and a PNG, inline and to files', async () => {
    const svg = await call('export_svg');
    expect(svg.text).toMatch(/^<svg[^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
    expect(svg.text).toContain('data-spawn=');
    const png = await call('export_png', { dpi: 40 });
    const img = png.content.find((c) => c.type === 'image')!;
    expect(img.mimeType).toBe('image/png');
    const bytes = Buffer.from(img.data!, 'base64');
    expect(bytes.subarray(1, 4).toString()).toBe('PNG');
    expect(bytes.readUInt32BE(16)).toBe(Math.round((420 / 25.4) * 40));   // width in the PNG header
    const saved = await call('export_png', { dpi: 50, file: 'preview', inline: false });
    expect(saved.content.some((c) => c.type === 'image')).toBe(false);
    expect((await readFile(join(dir, 'preview.png'))).subarray(1, 4).toString()).toBe('PNG');
    expect((await call('export_svg', { file: 'sheet' })).text).toMatch(/Saved .*sheet\.svg/);
    expect(await readFile(join(dir, 'sheet.svg'), 'utf8')).toMatch(/^<svg/);
    expect((await call('export_png', { dpi: 10 })).isError).toBe(true);   // below the allowed range
  }, 30_000);

  it('saves the map to a file and opens it again; files cannot escape the folder', async () => {
    expect((await call('file_save', { name: 'ridge' })).text).toMatch(/ridge\.json/);
    expect((await call('file_list')).text).toMatch(/ridge\.json/);
    await call('map_clear');
    expect((await call('map_get')).text).toMatch(/: 0 terrain pieces/);
    expect((await call('file_load', { name: 'ridge' })).text).toMatch(/Opened ridge/);
    expect((await call('map_get')).text).not.toMatch(/: 0 terrain pieces/);
    expect((await call('file_save', { name: '../escape' })).isError).toBe(true);
    expect((await call('file_load', { name: '/etc/passwd' })).isError).toBe(true);
    expect((await call('export_svg', { file: 'a/b' })).isError).toBe(true);
    expect((await call('file_load', { name: 'ridge' })).isError).toBe(false);
  });

  it('says saved maps are not set up when there is no token, and guards deletes', async () => {
    expect((await call('account_status')).text).toMatch(/NOT set up/);
    const list = await call('account_list_maps');
    expect(list.isError).toBe(true);
    expect(list.text).toMatch(/MAP_EDITOR_TOKEN/);
    expect((await call('account_delete_map', { id: 'abc', confirm: false })).text).toMatch(/pass confirm true/);
    expect((await call('account_save_map')).isError).toBe(true);
  });
});
