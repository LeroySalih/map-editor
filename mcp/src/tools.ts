// Every editor function as an MCP tool. Each tool is a thin wrapper: the logic lives in MapSession, FileStore and Account.
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import type { Account } from './account';
import type { FileStore } from './files';
import { DPI, renderPng } from './png';
import { MapSession, TERRAIN_TYPES, ToolError, sheetInfo } from './session';
import { validate } from '../../src/model';

export interface Ctx { session: MapSession; files: FileStore; account: Account }

const point = z.tuple([z.number(), z.number()]).describe('[x, y] in millimetres: x 0 to 420 from the left, y 0 to 297 from the TOP (y grows downwards)');
const id = z.string().min(1).max(64);

const ok = (text: string, data?: unknown): CallToolResult => ({
  content: [{ type: 'text', text: data === undefined ? text : `${text}\n${JSON.stringify(data, null, 2)}` }],
});
const fail = (text: string): CallToolResult => ({ isError: true, content: [{ type: 'text', text }] });

/** Run a tool, turning a ToolError into a clear error result the AI can act on. */
async function run(fn: () => Promise<CallToolResult> | CallToolResult): Promise<CallToolResult> {
  try { return await fn(); }
  catch (e) {
    if (e instanceof ToolError) return fail(e.message);
    console.error('unexpected error in a tool:', e);   // stderr: stdout belongs to the protocol
    return fail(`Unexpected error: ${(e as Error).message}`);
  }
}

const READ = { readOnlyHint: true, openWorldHint: false } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const;
const SAVES = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
const REMOTE_READ = { readOnlyHint: true, openWorldHint: true } as const;
const REMOTE_WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: true } as const;
const DESTROYS = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true } as const;

export function registerTools(server: McpServer, { session, files, account }: Ctx): void {
  // ---------------------------------------------------------------- the map as a whole
  server.registerTool('sheet_info', {
    title: 'Sheet facts', description: 'The sheet size, the play area, where the title bar and rules panel sit, the hex grid, the kinds of terrain (how many points each needs) and the limits. Read this first so you place things sensibly.',
    inputSchema: {}, annotations: READ,
  }, () => run(() => ok('Sheet facts:', sheetInfo())));

  server.registerTool('map_get', {
    title: 'Get the working map', description: 'Return the map being edited as JSON (the same file format the editor saves), with a short summary.',
    inputSchema: {}, annotations: READ,
  }, () => run(() => ok(`"${session.doc.title}": ${session.doc.features.length} terrain pieces, ${session.doc.objectives.length} objectives, ${session.doc.spawns.length} spawn points.`, session.doc)));

  server.registerTool('map_new', {
    title: 'Start a new map', description: 'Replace the working map with a blank one (undoable with map_undo) and unlink it from any saved map, so the next account_save_map creates a separate map.',
    inputSchema: {}, annotations: WRITE,
  }, () => run(() => { session.newMap(); return ok('Started a new blank map.', session.summary()); }));

  server.registerTool('map_set_properties', {
    title: 'Set title, rules, background or grid', description: 'Change the map title (the banner at the top), the rules text (bottom panel, newlines make lines, at most 4 shown), the background colour, or switch the 2 cm hex grid on or off. Give only what you want to change.',
    inputSchema: {
      title: z.string().max(200).optional().describe('Map title'),
      rules: z.string().max(2000).optional().describe('Mission rules text; use \\n for new lines'),
      background: z.string().optional().describe('Sheet colour as #rrggbb, for example #e9dfc7 (the default parchment)'),
      grid: z.boolean().optional().describe('Show the 2 cm hex grid'),
    }, annotations: WRITE,
  }, (a) => run(() => {
    const changed = session.setProperties(a);
    return changed.length ? ok(`Changed: ${changed.join(', ')}.`, session.summary()) : ok('Nothing was given to change.');
  }));

  server.registerTool('map_clear', {
    title: 'Clear all pieces', description: 'Remove every terrain piece, objective and spawn point. The title, rules, background and grid stay. Undoable with map_undo.',
    inputSchema: {}, annotations: WRITE,
  }, () => run(() => { const { removed } = session.clear(); return ok(`Removed ${removed} items.`, session.summary()); }));

  server.registerTool('map_undo', {
    title: 'Undo', description: 'Undo the last change(s) to the working map.',
    inputSchema: { steps: z.number().int().min(1).max(50).default(1).describe('How many changes to undo') }, annotations: WRITE,
  }, ({ steps }) => run(() => { const n = session.undo(steps); return ok(`Undid ${n} change${n === 1 ? '' : 's'}.`, session.summary()); }));

  server.registerTool('map_validate', {
    title: 'Check a map file', description: 'Check that some JSON is a map this editor can open (any version 1 to 4), without changing the working map.',
    inputSchema: { json: z.string().describe('The map file contents') }, annotations: READ,
  }, ({ json }) => run(() => {
    let parsed: unknown;
    try { parsed = JSON.parse(json); } catch { return fail('Not valid JSON.'); }
    try { const d = validate(parsed); return ok(`Valid. Version ${d.version}: ${d.features.length} terrain pieces, ${d.objectives.length} objectives, ${d.spawns.length} spawn points.`); }
    catch (e) { return fail(`Not a map this editor can open: ${(e as Error).message}`); }
  }));

  server.registerTool('map_load_json', {
    title: 'Load a map from JSON', description: 'Replace the working map with a map given as JSON (older versions are upgraded). Undoable with map_undo.',
    inputSchema: { json: z.string().describe('The map file contents') }, annotations: WRITE,
  }, ({ json }) => run(() => { session.load(json); return ok('Loaded.', session.summary()); }));

  // ---------------------------------------------------------------- terrain
  server.registerTool('terrain_add', {
    title: 'Add a terrain piece', description: `Add one piece of terrain. hill, wood, desert and sea are AREAS: give the outline points in order (at least 3; the outline is smoothed into a curve and closed for you). river and road are LINES (at least 2 points, smoothed). wall is a polyline with straight segments and sharp corners (at least 2 points). bridge and port are STRAIGHT pieces with exactly 2 points: a bridge from one river bank to the other, a port from the land end to the sea end. Returns the new piece's id.`,
    inputSchema: {
      type: z.enum(TERRAIN_TYPES).describe('Kind of terrain'),
      points: z.array(point).min(2).max(2000),
      width: z.number().min(1).max(30).optional().describe('River width in mm (default 6). Ignored for other types.'),
    }, annotations: WRITE,
  }, ({ type, points, width }) => run(() => { const newId = session.addTerrain(type, points, width); return ok(`Added ${type} ${newId}.`, { id: newId }); }));

  server.registerTool('terrain_generate', {
    title: 'Generate terrain from a seed', description: 'Make terrain automatically. The same seed always gives the same result. kind "all" REPLACES all terrain with a complete random map (a river, hills, woods and sometimes a sea and desert), like the editor\'s Generate map button; the other kinds ADD to what is there. Objectives and spawn points are never touched. Edit the result afterwards with items_list, items_delete and terrain_add.',
    inputSchema: {
      kind: z.enum(['all', 'hill', 'wood', 'desert', 'river', 'sea']).describe('What to generate'),
      seed: z.number().int().min(0).describe('Any whole number; try different ones for different maps'),
      count: z.number().int().min(1).max(20).default(3).describe('How many hills, woods or deserts (ignored for the other kinds)'),
    }, annotations: WRITE,
  }, ({ kind, seed, count }) => run(() => { const ids = session.generate(kind, seed, count); return ok(`Made ${ids.length} terrain piece${ids.length === 1 ? '' : 's'} (${kind}, seed ${seed}).`, { ids }); }));

  // ---------------------------------------------------------------- markers
  server.registerTool('objective_add', {
    title: 'Add an objective marker', description: 'Place a numbered objective marker (a red circle). The label is the lowest unused number (1, 2, 3 ...) unless you give one.',
    inputSchema: { x: z.number().describe('mm from the left, 0 to 420'), y: z.number().describe('mm from the top, 0 to 297'), label: z.string().min(1).max(20).optional() }, annotations: WRITE,
  }, ({ x, y, label }) => run(() => { const newId = session.addObjective(x, y, label); return ok(`Added objective ${newId}.`, { id: newId }); }));

  server.registerTool('spawn_add', {
    title: 'Add a spawn point', description: 'Place a spawn point where a side deploys (a teal diamond in a dashed ring). The label is the lowest unused letter (A, B, C ...) unless you give one.',
    inputSchema: { x: z.number().describe('mm from the left, 0 to 420'), y: z.number().describe('mm from the top, 0 to 297'), label: z.string().min(1).max(20).optional() }, annotations: WRITE,
  }, ({ x, y, label }) => run(() => { const newId = session.addSpawn(x, y, label); return ok(`Added spawn point ${newId}.`, { id: newId }); }));

  // ---------------------------------------------------------------- looking, selecting, removing
  server.registerTool('items_list', {
    title: 'List everything on the map', description: 'List every terrain piece, objective and spawn point with its id, type, position or bounding box [x0, y0, x1, y1].',
    inputSchema: {}, annotations: READ,
  }, () => run(() => ok('On the map:', session.list())));

  server.registerTool('items_find_in_box', {
    title: 'Find items in a rectangle', description: 'The ids of everything a rectangle touches, exactly like dragging a selection box in the editor: lines and walls count when they cross it, areas when the box overlaps or lies inside them, markers by their 5 mm radius.',
    inputSchema: { x0: z.number(), y0: z.number(), x1: z.number(), y1: z.number() }, annotations: READ,
  }, ({ x0, y0, x1, y1 }) => run(() => { const ids = session.findInBox(x0, y0, x1, y1); return ok(`${ids.length} item${ids.length === 1 ? '' : 's'} in the box.`, { ids }); }));

  server.registerTool('items_delete', {
    title: 'Delete items', description: 'Delete terrain pieces, objectives or spawn points by id (get ids from items_list or items_find_in_box). Undoable with map_undo.',
    inputSchema: { ids: z.array(id).min(1).max(5000) }, annotations: WRITE,
  }, ({ ids }) => run(() => { const r = session.deleteItems(ids); return ok(`Deleted ${r.removed}.${r.unknown.length ? ` Not found: ${r.unknown.join(', ')}.` : ''}`, session.summary()); }));

  // ---------------------------------------------------------------- export
  server.registerTool('export_svg', {
    title: 'Export as SVG', description: 'The finished sheet as an A3 SVG (420 x 297 mm), for print or editing. Returned as text, saved to a file in the maps folder, or both.',
    inputSchema: {
      file: z.string().optional().describe('Save to this file name in the maps folder (".svg" is added)'),
      inline: z.boolean().optional().describe('Also return the SVG text (default: only when no file is given). It is about 30 KB.'),
    }, annotations: SAVES,
  }, ({ file, inline }) => run(async () => {
    const svg = session.svg();
    const lines: string[] = [];
    if (file) lines.push(`Saved ${await files.write(file, '.svg', svg)}`);
    if (inline ?? !file) return { content: [{ type: 'text', text: [...lines, svg].join('\n') }] };
    return ok(lines.join('\n'));
  }));

  server.registerTool('export_png', {
    title: 'Export as PNG', description: `The finished sheet as a PNG image. By default you get a ${DPI.preview} dpi preview back to look at. For print, save a 300 dpi file (4961 x 3508 px) with a file name and inline false.`,
    inputSchema: {
      dpi: z.number().int().min(DPI.min).max(DPI.max).default(DPI.preview).describe('Resolution: 72 is a quick preview, 300 is print quality'),
      file: z.string().optional().describe('Save to this file name in the maps folder (".png" is added)'),
      inline: z.boolean().default(true).describe('Return the image in the reply. Set false for a large print file.'),
    }, annotations: SAVES,
  }, ({ dpi, file, inline }) => run(async () => {
    const png = renderPng(session.svg(), dpi);
    const content: CallToolResult['content'] = [];
    let text = `${dpi} dpi PNG, ${(png.length / 1024).toFixed(0)} KB.`;
    if (file) text += ` Saved ${await files.write(file, '.png', png)}.`;
    content.push({ type: 'text', text });
    if (inline) content.push({ type: 'image', data: png.toString('base64'), mimeType: 'image/png' });
    return { content };
  }));

  // ---------------------------------------------------------------- map files on disk
  server.registerTool('file_list', {
    title: 'List files', description: 'The map files, SVGs and PNGs in the maps folder.',
    inputSchema: {}, annotations: READ,
  }, () => run(async () => ok(`Files in ${files.root}:`, await files.list())));

  server.registerTool('file_save', {
    title: 'Save the map to a file', description: 'Write the working map as JSON into the maps folder (".json" is added). Overwrites a file of the same name.',
    inputSchema: { name: z.string().describe('File name, no folders, for example "ridge-assault"') }, annotations: SAVES,
  }, ({ name }) => run(async () => ok(`Saved ${await files.write(name, '.json', session.toJson())}`)));

  server.registerTool('file_load', {
    title: 'Open a map file', description: 'Replace the working map with a JSON map file from the maps folder. Undoable with map_undo.',
    inputSchema: { name: z.string().describe('File name as shown by file_list') }, annotations: WRITE,
  }, ({ name }) => run(async () => { session.load(await files.read(name, '.json')); return ok(`Opened ${name}.`, session.summary()); }));

  // ---------------------------------------------------------------- saved maps on the server
  server.registerTool('account_status', {
    title: 'Saved maps: status', description: 'Whether saved maps are set up (MAP_EDITOR_URL and MAP_EDITOR_TOKEN), whether the server accepts the token, and which saved map the working map is linked to.',
    inputSchema: {}, annotations: REMOTE_READ,
  }, () => run(async () => {
    if (!account.configured) return ok('Saved maps are NOT set up. Make an access token in the editor ("Access tokens" after signing in), then start this program with MAP_EDITOR_URL and MAP_EDITOR_TOKEN set. Everything else (files, export) works without it.');
    const maps = await account.list();
    return ok(`Connected to ${account.address}. You have ${maps.length} saved map${maps.length === 1 ? '' : 's'}.`, { linkedTo: session.link });
  }));

  server.registerTool('account_list_maps', {
    title: 'List saved maps', description: 'The person\'s saved maps on the server, newest first.',
    inputSchema: {}, annotations: REMOTE_READ,
  }, () => run(async () => ok('Saved maps:', await account.list())));

  server.registerTool('account_open_map', {
    title: 'Open a saved map', description: 'Load a saved map into the working map and link them, so account_save_map then updates it. Undoable with map_undo.',
    inputSchema: { id: id.describe('Map id from account_list_maps') }, annotations: REMOTE_READ,
  }, ({ id: mapId }) => run(async () => {
    const rec = await account.open(mapId);
    session.load(JSON.stringify(rec.doc), { id: rec.id, version: rec.version });
    return ok(`Opened "${rec.title}".`, session.summary());
  }));

  server.registerTool('account_save_map', {
    title: 'Save to the account', description: 'Save the working map to the person\'s account. If it is linked to a saved map (opened or saved before) this updates that map; otherwise, or with asNew, it creates a new one. If the saved map was changed somewhere else the update is refused: open it again, or save with asNew.',
    inputSchema: { asNew: z.boolean().default(false).describe('Always make a separate new saved map') }, annotations: REMOTE_WRITE,
  }, ({ asNew }) => run(async () => {
    const link = asNew ? null : session.link;
    const saved = link ? await account.update(link.id, session.doc, link.version) : await account.create(session.doc);
    session.link = { id: saved.id, version: saved.version };
    return ok(`${link ? 'Updated' : 'Saved as a new map'}: "${session.doc.title}".`, session.link);
  }));

  server.registerTool('account_delete_map', {
    title: 'Delete a saved map', description: 'PERMANENTLY delete one of the person\'s saved maps from the server. This cannot be undone. Only call it when the person asked for exactly this map to be deleted, and pass confirm true.',
    inputSchema: { id: id.describe('Map id from account_list_maps'), confirm: z.boolean().describe('Must be true') }, annotations: DESTROYS,
  }, ({ id: mapId, confirm }) => run(async () => {
    if (confirm !== true) return fail('Not deleted: pass confirm true to delete a saved map permanently.');
    await account.remove(mapId);
    if (session.link?.id === mapId) session.link = null;
    return ok('Deleted.');
  }));
}
