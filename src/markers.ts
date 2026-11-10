// Labels for placed markers. Pure, shared by the editor and the MCP program so both number things the same way.

/** The smallest positive number no objective uses yet: deleting marker 2 and adding one gives 2 again, never a second 3. */
export function nextObjectiveLabel(objectives: { label: string }[]): string {
  const used = new Set(objectives.map((o) => o.label));
  let n = 1;
  while (used.has(String(n))) n++;
  return String(n);
}

/** Spawn points are lettered: the first unused of A..Z, then Z1, Z2 ... */
export function nextSpawnLabel(spawns: { label: string }[]): string {
  const used = new Set(spawns.map((s) => s.label));
  for (let i = 0; ; i++) {
    const label = i < 26 ? String.fromCharCode(65 + i) : `Z${i - 25}`;
    if (!used.has(label)) return label;
  }
}
