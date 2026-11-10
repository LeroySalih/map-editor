/** Shown to the AI when it connects (INSTRUCTIONS) and as a readable resource (GUIDE). */
export const INSTRUCTIONS = `Tools to build A3 tabletop maps and missions for a gothic-futuristic miniatures game. You work on ONE map at a time (the "working map"): add terrain, objectives and spawn points, then export it as SVG or PNG, save it as a file, or save it to the person's account. Call sheet_info first. Units are millimetres on a 420 x 297 sheet with the origin at the TOP LEFT and y growing DOWN. Look at your work with export_png (a small preview comes back as an image) before saying you are done.`;

export const GUIDE = `# Map & Mission Editor

## The sheet
- A3 landscape, **420 x 297 mm**. Origin **top left**, x to the right, **y downwards**.
- A frame sits 14 mm inside the edge. A **title bar** covers y 14 to 23, and a **rules panel** covers y 265 to 283. Keep terrain and markers inside x 14 to 406 and y 25 to 263.
- A **2 cm hex grid** (flat-top) lies over the terrain. 12 columns of hexes are about 208 mm wide.

## Pieces
| Piece | Kind | Points |
|---|---|---|
| hill, wood, desert, sea | filled **area**; give the outline in order, it is closed and smoothed for you | 3 or more |
| river, road | **line**, smoothed; a river has a width (mm) | 2 or more |
| wall | line with **straight segments** and sharp corners | 2 or more |
| bridge | **straight**, one river bank to the other, 7 mm wide | exactly 2 |
| port | **straight**, land end first then sea end, 5 mm wide | exactly 2 |
| objective | numbered marker (1, 2, 3 ...) | x, y |
| spawn point | lettered marker (A, B, C ...) where a side deploys | x, y |

Pieces are drawn in a fixed order (areas first, then rivers and roads, then ports, bridges and walls, then the grid, then markers), so you do not need to worry about overlap order.

## A good order
1. \`sheet_info\`, then \`map_set_properties\` (title, rules, background).
2. Either \`terrain_generate\` (kind "all" with a seed) for a quick base, or \`terrain_add\` piece by piece. Big areas first (sea, desert, hills, woods), then the river, then roads, walls, bridges and ports.
3. Put a **bridge** across a river and a **port** where land meets sea.
4. Add \`spawn_add\` for each side (opposite long edges are usual) and \`objective_add\` in between.
5. \`export_png\` to look at it. Fix things with \`items_list\`, \`items_find_in_box\`, \`items_delete\`, \`map_undo\`.
6. Save: \`file_save\`, \`export_svg\` / \`export_png\` with a file name, or \`account_save_map\`.

## Saved maps
Need MAP_EDITOR_URL and MAP_EDITOR_TOKEN (an access token made in the editor). Opening a saved map links it, so saving updates it; use \`asNew\` for a copy. If a saved map was changed elsewhere, the update is refused rather than overwriting it.
`;
