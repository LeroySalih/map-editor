#!/usr/bin/env node
// MCP server for the Map & Mission Editor, over stdio. Start it from an MCP client (Claude Desktop, Claude Code ...); see README.md.
// stdout belongs to the protocol: anything for a human goes to stderr.
import { homedir } from 'node:os';
import { join } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { Account } from './account';
import { FileStore } from './files';
import { GUIDE, INSTRUCTIONS } from './guide';
import { MapSession } from './session';
import { registerTools } from './tools';

export function buildServer(opts: { filesDir?: string; account?: Account } = {}): { server: McpServer; session: MapSession } {
  const server = new McpServer({ name: 'map-editor', version: '0.1.0' }, { instructions: INSTRUCTIONS });
  const session = new MapSession();
  const files = new FileStore(opts.filesDir ?? process.env.MAP_EDITOR_DIR ?? join(homedir(), 'map-editor-maps'));
  const account = opts.account ?? new Account();
  registerTools(server, { session, files, account });
  server.registerResource('guide', 'mapeditor://guide', {
    title: 'Map editor guide', description: 'How the sheet, the terrain and the markers work, and a good order to build a map in.', mimeType: 'text/markdown',
  }, (uri) => ({ contents: [{ uri: uri.href, mimeType: 'text/markdown', text: GUIDE }] }));
  return { server, session };
}

async function main(): Promise<void> {
  const { server } = buildServer();
  await server.connect(new StdioServerTransport());
  console.error('map-editor MCP server ready (stdio).');
}

// Only start when run directly, so tests can import buildServer.
if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  main().catch((e) => { console.error('map-editor MCP server failed to start:', e); process.exit(1); });
}
