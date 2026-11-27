/**
 * design-canvas — how big one section of Grouped Screens may grow, and how a big one splits.
 *
 * A section is one surface (a page, a sheet, a dialog, a menu) and its states. Past a dozen screens it stops being comparable at
 * a glance, so the cap is a target a split serves, never a count to cut at: a section over it splits by state family, its own
 * states ("Budget"), the messages that follow an action ("Budget: messages", toasts, banners, confirmations) and its errors
 * ("Budget: errors"). A family is split out only when it holds two screens or more, so no part is ever one screen. A family that
 * is still over the cap stays whole: it holds one kind of state of one surface, which nothing splits further by meaning. The
 * explorer splits as it names sections (`capSections`); the canvas check (`oversizedSections`) asks for the same split of a
 * hand-written declaration, and only where it is possible.
 */

export const SECTION_CAP = 12;

/** The state families a section splits into, in the order its parts show. */
export const FAMILIES = ["states", "messages", "errors"];
const SUFFIX = { messages: "messages", errors: "errors" };

/** A frame name that says an error or a refusal: what a failed action or a wrong input shows. */
const ERROR_WORDS =
  /^error\b|\b(?:error|failed|fails|could ?n[o']t|can ?n[o']t|cannot|did ?n[o']t|does ?n[o']t|unable|invalid|incorrect|wrong|missing|required|not (?:allowed|found|valid|enough|available)|too (?:long|short|many|big|large|small)|try again)\b|\b(?:an?|the|your) [\p{L}]+ first\b/iu;
/** A frame name that says an action worked: the message a confirmation, toast or banner shows. */
const MESSAGE_WORDS = /^(?:success|message|saved|updated|copied|deleted|removed|added|done|sent|restored|exported|imported)\b/i;

/** The family a frame belongs to, read from its name: errors, messages after an action, or the surface's own states. */
export function familyOf(label) {
  const text = String(label ?? "").trim();
  if (ERROR_WORDS.test(text)) return "errors";
  if (MESSAGE_WORDS.test(text)) return "messages";
  return "states";
}

/**
 * `sections[i]` is the section of screen i, `families[i]` its family (one of `FAMILIES`; absent counts as "states"),
 * `devices[i]` its device: each device's tab is counted on its own. Returns the same list with every section over the cap split
 * by family into "<section>", "<section>: messages" and "<section>: errors", each family split out only when it holds two
 * screens or more and the section keeps two or more of its own.
 */
export function capSections(sections, families = [], devices = []) {
  const out = [...sections];
  const members = new Map();
  sections.forEach((name, at) => {
    const key = `${devices[at] ?? "desktop"}\n${name}`;
    members.set(key, [...(members.get(key) ?? []), at]);
  });
  for (const [key, ats] of members) {
    const name = key.slice(key.indexOf("\n") + 1);
    if (ats.length <= SECTION_CAP) continue;
    for (const family of FAMILIES.slice(1)) {
      const of = ats.filter((at) => (families[at] ?? "states") === family && out[at] === name);
      const left = ats.filter((at) => out[at] === name).length - of.length;
      if (of.length < 2 || left < 2) continue;
      for (const at of of) out[at] = `${name}: ${SUFFIX[family]}`;
    }
  }
  return out;
}

/**
 * The canvas check's lines for sections over the cap that a split by family would make smaller, from the screens the shots route
 * serves: one line per section and device, counted as Grouped Screens draws them (no reference, explanation, exploration or
 * flow-only frames). A section over the cap that holds one family only passes: nothing splits it further by meaning.
 */
export function oversizedSections(screens) {
  const bySection = new Map();
  for (const screen of screens ?? []) {
    if (!screen || screen.explain || screen.flowOnly) continue;
    if (screen.view === "reference" || screen.view === "explain" || screen.view === "exploration") continue;
    const key = `${screen.device ?? "desktop"}\n${screen.kind ?? "Other"}`;
    bySection.set(key, [...(bySection.get(key) ?? []), familyOf(screen.label)]);
  }
  return [...bySection]
    .filter(([, families]) => families.length > SECTION_CAP)
    .filter(([key, families]) => {
      const names = families.map(() => key.slice(key.indexOf("\n") + 1));
      return capSections(names, families).some((name, at) => name !== names[at]);
    })
    .map(([key, families]) => {
      const [device, kind] = key.split("\n");
      return `section "${kind}" (${device}) holds ${families.length} screens, over the ${SECTION_CAP} a section is compared at: split its messages and errors into sections of their own ("${kind}: messages", "${kind}: errors")`;
    });
}
