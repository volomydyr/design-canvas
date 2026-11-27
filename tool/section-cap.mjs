/**
 * design-canvas — how many screens one section of Grouped Screens may hold.
 *
 * Past a dozen, a section stops being comparable at a glance. The explorer splits a larger section into consecutive parts as it
 * names them (`capSections`), keeping one subject's versions together where it knows them; a hand-written declaration is held
 * to the same number by the canvas check (`oversizedSections`), which asks for smaller named sections.
 */

export const SECTION_CAP = 12;

/**
 * `sections[i]` is the section of screen i. Returns the same list with every section over the cap split into consecutive parts
 * named "<section>, 1 of N". `subjects[i]`, when given, keeps screens of one subject (a surface's states) in the same part
 * whenever that subject alone fits in one. `devices[i]` is screen i's device: each device's tab is counted on its own.
 */
export function capSections(sections, subjects = [], devices = []) {
  const out = [...sections];
  /* Each device has its own Grouped Screens tab, so a section is counted per device. */
  const members = new Map();
  sections.forEach((name, at) => {
    const key = `${devices[at] ?? "desktop"}\n${name}`;
    members.set(key, [...(members.get(key) ?? []), at]);
  });
  for (const [key, ats] of members) {
    const name = key.slice(key.indexOf("\n") + 1);
    if (ats.length <= SECTION_CAP) continue;
    const runs = [];
    for (const at of ats) {
      const key = subjects[at] ?? `#${at}`;
      const last = runs.at(-1);
      if (last && last.key === key) last.ats.push(at);
      else runs.push({ key, ats: [at] });
    }
    const parts = [[]];
    for (const run of runs) {
      const open = parts.at(-1);
      if (open.length > 0 && run.ats.length <= SECTION_CAP && open.length + run.ats.length > SECTION_CAP) parts.push([]);
      for (const at of run.ats) {
        if (parts.at(-1).length >= SECTION_CAP) parts.push([]);
        parts.at(-1).push(at);
      }
    }
    parts.forEach((part, index) => {
      for (const at of part) out[at] = `${name}, ${index + 1} of ${parts.length}`;
    });
  }
  return out;
}

/**
 * The canvas check's lines for sections over the cap, from the screens the shots route serves: one line per section and
 * device, counted as Grouped Screens draws them (no reference, explanation, exploration or flow-only frames).
 */
export function oversizedSections(screens) {
  const count = new Map();
  for (const screen of screens ?? []) {
    if (!screen || screen.explain || screen.flowOnly) continue;
    if (screen.view === "reference" || screen.view === "explain" || screen.view === "exploration") continue;
    const key = `${screen.device ?? "desktop"}\n${screen.kind ?? "Other"}`;
    count.set(key, (count.get(key) ?? 0) + 1);
  }
  return [...count]
    .filter(([, n]) => n > SECTION_CAP)
    .map(([key, n]) => {
      const [device, kind] = key.split("\n");
      return `section "${kind}" (${device}) holds ${n} screens; a section holds at most ${SECTION_CAP}: split it into smaller sections named by state or by part of the page`;
    });
}
