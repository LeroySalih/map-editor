# Map editor MCP server

Lets an AI (Claude Desktop, Claude Code, any MCP client) **build and edit maps by tool calls**: generate terrain from a seed, add
walls, bridges, ports, objectives and spawn points, look at the result as a PNG, export SVG/PNG, save map files, and use your
**saved maps** on the server. It reuses the editor's own code (`../src`), so a map built here is exactly what the editor would make.

It runs **on your own computer** over stdio. Nothing about the deployed server changes except the access tokens it issues.

## Install
```bash
cd mcp && npm install
npm test          # 30 tests, including one that starts the program and talks MCP to it
```
Needs Node 20 or newer.

## Connect it

**Claude Code**
```bash
claude mcp add map-editor \
  --env MAP_EDITOR_DIR="$HOME/map-editor-maps" \
  -- /ABSOLUTE/PATH/map-editor/mcp/node_modules/.bin/tsx /ABSOLUTE/PATH/map-editor/mcp/src/server.ts
```

**Claude Desktop** (`claude_desktop_config.json`)
```json
{
  "mcpServers": {
    "map-editor": {
      "command": "/ABSOLUTE/PATH/map-editor/mcp/node_modules/.bin/tsx",
      "args": ["/ABSOLUTE/PATH/map-editor/mcp/src/server.ts"],
      "env": { "MAP_EDITOR_DIR": "/Users/you/map-editor-maps" }
    }
  }
}
```
On Windows use `tsx.cmd` in place of `tsx`.

### Saved maps (optional)
1. Open the editor, sign in with DINO, press **Access tokens**, give it a name (for example "MCP on my laptop") and press **Create token**.
2. Copy the token. **It is shown once.**
3. Add two settings to the connection above:
   `MAP_EDITOR_URL=https://map-editor.mr-salih.org` and `MAP_EDITOR_TOKEN=mep_...`

Without them every other tool still works; the `account_*` tools say how to set it up.

| Setting | Meaning |
|---|---|
| `MAP_EDITOR_DIR` | The folder for map files, SVGs and PNGs. Default `~/map-editor-maps`. Tools can name a file but never a path. |
| `MAP_EDITOR_URL` | The server's address (saved maps). |
| `MAP_EDITOR_TOKEN` | A personal access token made in the editor (saved maps). |

## Tools (25)
| Area | Tools |
|---|---|
| Facts | `sheet_info` (sheet size, frame, hex grid, piece kinds, limits) |
| The map | `map_new`, `map_get`, `map_set_properties` (title, rules, background, grid), `map_clear`, `map_undo`, `map_validate`, `map_load_json` |
| Terrain | `terrain_add` (hill, wood, desert, sea, river, road, wall, bridge, port), `terrain_generate` (from a seed: `all` or one kind) |
| Markers | `objective_add`, `spawn_add` |
| Looking and removing | `items_list`, `items_find_in_box` (like the editor's drag box), `items_delete` |
| Export | `export_svg`, `export_png` (returns a preview image; 300 dpi to a file for print) |
| Files | `file_list`, `file_save`, `file_load` |
| Saved maps | `account_status`, `account_list_maps`, `account_open_map`, `account_save_map` (update, or `asNew`), `account_delete_map` (needs `confirm: true`) |

A resource, `mapeditor://guide`, explains the sheet and a good order to build a map in. The server also hands the client a short set of
instructions when it connects.

## Security
- **Files** stay inside `MAP_EDITOR_DIR`: a name is plain text (no folders, no `..`, nothing starting with a dot), links are not followed, and a file over 2 MB is refused.
- **Access tokens** (made in the editor, stored on the server only as a SHA-256 hash): they reach only *your own* maps, last 30 days, 90 days or a year, can be revoked at once, and **cannot make or list tokens** (that needs a real DINO sign-in). Treat one like a password. Keep it out of git and shared chats.
- `account_delete_map` is marked destructive, so clients ask before running it, and it refuses without `confirm: true`.
- stdout carries the protocol; logs go to stderr and never contain a token.
- Every tool reports a problem as an error the AI can read and fix ("a bridge needs exactly 2 points"), never a crash. A refused call changes nothing.
