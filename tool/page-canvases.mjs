/**
 * design-canvas — one canvas per page, from one run of the explorer.
 *
 * The explorer finds every page of the app in one run (links, shared menus, its cache) and writes them together. A canvas is
 * one page: its states, its menus and dialogs, its data variants. Several pages share a canvas only when the person asks for
 * it (`snap.mjs --together`). This module takes the explorer's output apart, page by page, by the address each state records.
 *
 * A page is named the way the app names it, never by its data: its own heading when the heading says what its address says
 * (`/media` headed "Media Library"), else the address's last word ("/" is Home). A heading that names data or greets the
 * person ("Docs Portal" on a website's page, "Welcome back") is not the page's name. An address that ends in data (an id)
 * names the item: `/websites/<id>` is Website. Two pages with one name take the word before it ("Admin Teams").
 *
 * A section holds versions of one thing, side by side, so what each one changes is easy to see:
 *   - the page itself, named after the page: at rest, its loading, empty and failed data, a choice made, a filter, a tab;
 *   - one surface in its versions, named by its own title: the same dialog, menu or panel the explorer kept two or more
 *     times (its tabs, its steps, a choice made in it), as the explorer recorded its title (`surface`);
 *   - the page's other dialogs and menus, each kept once, as one set each (Dialogs, Menus), compared by eye.
 *
 * A one-page app (the explorer records its name on the page at rest, `appName`) has one address, and its tabs are its pages: its
 * canvas is named after the app, and the rule above runs once per tab (`onePage`): the tab at rest and its versions, each sheet
 * or dialog shown two or more times, then the tab's other ones as a set ("Budget dialogs"). A door in the app's frame beside the
 * tabs (Settings, Spend) is a page of its own, the first run is one section, and a device that shows only the page at rest (a
 * phone-only app's desktop) stands alone. Its frames are named in the app's words: the tab's or the surface's title, then what
 * differs ("History, this week", "Entry, Eating out Pizza", "July wrapped, card 2").
 *
 * DELETE WITH: the design-canvas/ folder.
 */

import { capSections, familyOf } from "./section-cap.mjs";
import { datedText } from "./explore-pages.mjs";

/** The sets of surfaces kept once, by the kind the explorer recorded. */
const SET_OF = { dialog: "Dialogs", menu: "Menus", tooltip: "Tooltips" };
const SET_BELONGS = {
  Dialogs: "The page's other dialogs, each shown once",
  Menus: "The page's other menus and lists, each shown once",
  Tooltips: "What pointing at a control shows",
};

/**
 * Each state's section, and the sections that are sets. A state on the page itself goes with the page; a surface shown two
 * or more times is a section of its own; a surface shown once joins its kind's set.
 */
export function sectionsOf(screens, pageTitle) {
  const titleOf = (one) => (SET_OF[one.stateKind] ? String(one.surface ?? "").trim() : "");
  const count = new Map();
  for (const one of screens) if (titleOf(one)) count.set(titleOf(one), (count.get(titleOf(one)) ?? 0) + 1);
  const taken = new Set([pageTitle, ...Object.values(SET_OF)]);
  const sets = new Set();
  const sections = screens.map((one) => {
    if (!SET_OF[one.stateKind]) return pageTitle;
    const title = titleOf(one);
    if (title && count.get(title) >= 2) return taken.has(title) ? `${title} versions` : title;
    sets.add(SET_OF[one.stateKind]);
    return SET_OF[one.stateKind];
  });
  return { sections, sets };
}

/* ------------------------------------------------------------------ a one-page app: its tabs are its pages */

const FIRST_RUN = "First run";
/** Pictures in text (emoji, flags and their joiners) and arrows: nothing a frame can be named by. */
const PICTURES = /[\p{Extended_Pictographic}\p{Regional_Indicator}‍️⃣›‹»«]/gu;
const plain = (text) => String(text ?? "").replace(PICTURES, " ").replace(/\s+/g, " ").trim();
const worded = (text) => /\p{L}/u.test(String(text ?? ""));
const pictured = (text) => String(text ?? "").replace(PICTURES, "") !== String(text ?? "");
/** An amount on a line of its own ("$1", "₴0.5", "−$12.60"): what a keypad shows once a key is pressed. */
const AMOUNT_LINE = /^[−+\-–]?\s?(?:[$€£¥₴₽₹]\s?\d[\d.,]*|\d[\d.,]*\s?[$€£¥₴₽₹])$/;
const MONEY = /[$€£¥₴₽₹]\s?\d|\d\s?[$€£¥₴₽₹]/;
/** Words that are names wherever they stand: a month, a day. */
const CALENDAR =
  /^(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)$/i;
const TRAILING_SMALL_WORDS = /(?:\s+(?:on|of|in|at|for|to|by|from|with|and|or|the|a|an))+$/i;
/** A destructive control's first word: what its confirmation asks about (the explorer's own list, `DESTRUCTIVE`). */
const DESTRUCTIVE = /^(erase|delete|remove|discard|wipe|reset|destroy)\b/i;
/** A date in a control's name ("Select all on Fri 13 Nov"): what tells one day's control from another's. */
const MONTH_WORD = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*";
const DATE_PHRASE = new RegExp(`\\b(?:(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\\.?\\s+)?\\d{1,2}\\s+${MONTH_WORD}\\b`, "i");
/** Words that only carry data: an amount, a number, a month or a day. */
const dataWord = (word) => MONEY.test(word) || /^[A-Za-z]\d{1,2}$/.test(word) || /^[−+\-–]?[\d.,%]+$/.test(word) || CALENDAR.test(word.replace(/[.,:;]+$/, "")) || /^[–—-]$/.test(word);
/**
 * A name with its data taken out, for a feature shown once whatever record or period it shows ("July wrapped" is Wrapped, "You saved
 * $903 for Savings" is You saved for Savings): its words alone, small words left hanging at either end dropped, five words at most.
 * Empty when nothing but data is left.
 */
export function dataOut(text) {
  const kept = plain(text)
    .split(" ")
    .filter((word) => !dataWord(word))
    .join(" ")
    .replace(/\s*[,;:·]\s*/g, " ")
    .replace(/(?:\s+(?:on|of|in|at|for|to|by|from|with|and|or|the|a|an|about))+$/i, "")
    .trim();
  const cut = words(kept).slice(0, 5).join(" ");
  return worded(cut) ? `${cut.charAt(0).toUpperCase()}${cut.slice(1)}` : "";
}
/** A short message a press brought up ("Type an amount first", "Could not get a rate right now."): words only. */
const MESSAGE = /^\p{Lu}[\p{L}'’ ]+[.!]?$/u;

const words = (text) => String(text ?? "").split(" ").filter(Boolean);
/** What differs reads as part of the name: lower case first, unless it starts with a name (a month, a day, an acronym, "iPhone"). */
const lowered = (text) => {
  const first = String(text ?? "").split(" ")[0] ?? "";
  if (!first || CALENDAR.test(first.replace(/[^\p{L}]/gu, "")) || /^\p{Lu}{2,}/u.test(first) || /\p{Ll}\p{Lu}/u.test(first)) return text;
  return first.charAt(0).toLowerCase() + String(text).slice(1);
};
/** The first sentence of a line, its full stop left out ("Passwords didn't match. Try again." is "Passwords didn't match"). */
const sentence = (line) => plain(line).split(/(?<=[.!?])\s/)[0].replace(/[.!]$/, "");
/**
 * The control pressed to reach a state: its name in the last step, which is the press that reaches it now (a state the explorer
 * met again by fewer presses keeps the shorter ones), else the note, for a control pressed by its place.
 */
const pressNamed = (one) => {
  const last = (one.steps ?? []).at(-1);
  const named = last ? Object.values(last)[0] : null;
  if (typeof named === "string" && named && !named.startsWith("css=")) return named;
  const said = String(one.note ?? "").match(/^(?:After pressing|Pointing at)\s+(.*)$/)?.[1]?.trim() ?? "";
  return said === "a control" ? "" : said;
};
/** The control an arrow's words name, its verb left out ("Presses Save" is Save). */
const pressSaid = (edge) => String(edge.label ?? "").replace(/^(?:Presses|Opens|Searches|Points)\s+/, "").trim();
/** An amount a row shows ("−$57.39" of "🛒 Groceries −$57.39 Undo"), or "". */
const amountIn = (text) => (plain(text).match(/[−+\-–]?(?:[$€£¥₴₽₹]\s?\d[\d.,]*|\d[\d.,]*\s?[$€£¥₴₽₹])/)?.[0] ?? "").trim();
/** The last control pressed by its name before a state's last press, a tap on a surface aside ("October wrapped, not watched yet"). */
const pressBefore = (one) => {
  for (const step of (one.steps ?? []).slice(0, -1).reverse()) {
    const named = Object.values(step)[0];
    if (typeof named === "string" && named && !named.startsWith("css=") && !["dialog", "alertdialog"].includes(step.role)) return plain(named).split(/\s*[,;·]\s*/)[0];
  }
  return "";
};
const tabPressed = (one) => (one.steps ?? []).at(-1)?.role === "tab";
/**
 * The selector a state's last press used, when it pressed by place (`css=`). A selector that finds the control by its words
 * (`:has-text(`, which the explorer records for a name that holds live data) presses by name, as the name itself did.
 */
const cssOf = (one) => {
  const last = (one.steps ?? []).at(-1);
  const named = last ? Object.values(last)[0] : null;
  return typeof named === "string" && named.startsWith("css=") && !named.includes(":has-text(") ? named : null;
};
/** One list's rows: the selector with the row's own place taken out (the last position in it). */
const listOf = (css) => String(css).replace(/:nth-of-type\(\d+\)(?!.*:nth-of-type)/, "");
/**
 * A press on a whole row (a picture in it, or more words than a button has) is named by the row's own words: those before its first
 * number or date ("Eating out Pizza" of "☕ Eating out Pizza −$19.02"). A badge run into the name is split off ("SavingsMain" is
 * Savings), and `phrase` keeps only the name before a description that follows it ("Goal" of "Goal Apartment, car, wedding"),
 * as a control without a picture always does ("Split into weeks" of "Split into weeks About $28 a week").
 */
const rowLike = (text) => pictured(text) || words(plain(text)).length > 5;
const rowName = (text, { phrase = false } = {}) => {
  const described = !pictured(text);
  const out = [];
  for (const word of words(plain(text).replace(/(\p{Ll}{2,})(\p{Lu}\p{Ll}+)/gu, "$1 $2"))) {
    if (/\d/.test(word) || !/[\p{L}]/u.test(word) || CALENDAR.test(word.replace(/[^\p{L}]/gu, ""))) break;
    if ((described || phrase) && out.length > 0 && /^\p{Lu}\p{Ll}/u.test(word)) break;
    out.push(word);
    if (/[,;:·]$/.test(word) || out.length === 5) break;
  }
  const name = out.join(" ").replace(/[,;:·]$/, "").replace(TRAILING_SMALL_WORDS, "");
  return described ? lowered(name) : name;
};
/** A key of a keypad: one character, or a digit or two. */
const keyPress = (text) => /^\S$/u.test(plain(text)) || /^\d{1,2}$/.test(plain(text));
/** The state reached by tapping the open surface itself (a story's next card), not a control in it. */
const tapped = (one) => ["dialog", "alertdialog"].includes((one.steps ?? []).at(-1)?.role);
/** A difference never starts by saying the name again ("Utilities, Utilities Paid" is "Utilities, paid"). */
const without = (difference, subject) => {
  const said = words(subject.toLowerCase());
  const own = words(difference);
  let at = 0;
  while (at < own.length && at < said.length && own[at].toLowerCase() === said[at]) at += 1;
  return at === 0 ? difference : lowered(own.slice(at).join(" "));
};

/** The one-page app's name the explorer recorded on its page at rest (`appName`), or null for any other page. */
export const appOf = (screens) => {
  const named = screens.find((one) => typeof one.appName === "string" && one.appName.trim());
  return named ? plain(named.appName) || named.appName.trim() : null;
};

/**
 * A one-page app's sections and frame names, from what the explorer recorded of each state: the tab it shows (`tab`), a press in
 * the app's frame (`frame`), the first run (`firstRun`), the heading of the list a pressed row sits under (`group`), the surface it
 * shows (`stateKind`, `surface`), and the presses that reach it (`steps`), whose shorter versions are the states it was reached
 * from. Returns, per state, its section and its name, and the sections in order with what belongs in each.
 *
 * Where a state goes: a device that shows only the page at rest (a phone-only app's desktop) alone; a state reached through the
 * first run to the first run, the app's example data the first run opens (its rows' sheets) to a section of its own; a sheet
 * reached by a door in the app's frame from the page at rest (a press beside the tabs, as Settings or Spend) to that door; any
 * other state to the tab it shows, a page after a door's press included. Within each of those, the rule every page follows: the
 * tab itself (or the door's own surface); then each kind of sheet, the sheets one list's rows open being one kind ("Everyday
 * spending", named by the list's heading) and confirmations of one verb another ("Remove confirmations"); then each other sheet
 * shown two or more times, a story opened from several doors being one section per door; then the others as a set.
 */
export function onePage(screens, app, recorded = []) {
  const deviceOf = (one) => one.device ?? "desktop";
  const stepsKey = (one, steps) => `${deviceOf(one)}|${JSON.stringify(steps)}`;
  const byKey = new Map();
  for (const one of screens) if (!one.network && !byKey.has(stepsKey(one, one.steps ?? []))) byKey.set(stepsKey(one, one.steps ?? []), one);
  /* The state a state was reached from: the one whose presses are the longest beginning of its own. */
  const parentOf = new Map();
  for (const one of screens) {
    const steps = one.steps ?? [];
    for (let n = one.network ? steps.length : steps.length - 1; n >= 0; n -= 1) {
      const hit = byKey.get(stepsKey(one, steps.slice(0, n)));
      if (hit && hit !== one) {
        parentOf.set(one, hit);
        break;
      }
    }
  }
  const chains = new Map();
  const chainOf = (one) => {
    if (!chains.has(one)) {
      const out = [one];
      for (let at = parentOf.get(one); at && !out.includes(at); at = parentOf.get(at)) out.unshift(at);
      chains.set(one, out);
    }
    return chains.get(one);
  };
  /*
   * The press that leads to a state now: the arrow from the state its steps come through. A state the explorer met again by fewer
   * presses keeps the shorter steps, while its note still names the press it was first met by (the category of another entry,
   * Change date where a payment's row now opens it), so the note is the last resort.
   */
  const arrowInto = new Map();
  for (const edge of recorded) arrowInto.set(`${edge.from}->${edge.to}`, edge);
  const screenById = new Map(screens.map((one) => [one.id, one]));
  /* The states each state is reached from, by any recorded press. */
  const reachedFrom = (one) => edges.filter((edge) => edge.to === one.id).map((edge) => screenById.get(edge.from)).filter(Boolean);
  const pressOf = (one) => {
    const parent = parentOf.get(one);
    const edge = parent ? arrowInto.get(`${parent.id}->${one.id}`) : null;
    const said = edge ? pressSaid(edge) : "";
    return said && said !== "Button" && said !== "Tab" ? said : pressNamed(one);
  };
  const inSurface = (one) => Boolean(SET_OF[one.stateKind]);
  /* A surface's title as the app shows it: a title that is only a picture (a confirmation headed by an emoji) is read from its words. */
  const titleOf = (one) => {
    const own = plain(one.surface);
    if (worded(own)) return own;
    return (one.expect ?? []).map(plain).find(worded) || plain(pressOf(one)) || app;
  };
  /*
   * The tab a state shows, as its presses replayed from a fresh load show it: a page's own (what it shows is its tab), and for a
   * dialog or menu the tab of the page it was opened over. The explorer reads the tab live, and a one-page app's explorer works
   * on from wherever a press left the page, so the tab it read under an open sheet can be another one's.
   */
  const tabOf = (one) => {
    const chain = chainOf(one);
    for (let at = chain.length - 1; at >= 0; at -= 1) if (!inSurface(chain[at]) && chain[at].tab) return chain[at].tab;
    return chain[0].tab ?? null;
  };
  /* The state that opened the surface a state shows: back along its presses while the surface stays the same. */
  const openerOf = (one) => {
    const chain = chainOf(one);
    let at = chain.length - 1;
    while (at > 0 && inSurface(chain[at - 1]) && titleOf(chain[at - 1]) === titleOf(one)) at -= 1;
    return chain[at];
  };
  /* Two states in one place: the same sheet opened once (its versions), or pages of one tab. */
  const samePlace = (a, b) => (inSurface(b) ? inSurface(a) && titleOf(a) === titleOf(b) && openerOf(a) === openerOf(b) : !inSurface(a) && tabOf(a) === tabOf(b));
  /*
   * A press recorded onto a look-alike: it lands on a version of a sheet or page that a press made inside that very sheet or page
   * (an entry's category list, opened on another entry; a History selection), from somewhere else, by another press, and the
   * frame's own presses never come through where it was made. The explorer met something that looked like that frame, so the
   * frame is not what the press shows, and its name says another press: such a press is drawn nowhere.
   */
  const lookAlike = (edge) => {
    const to = screenById.get(edge.to);
    const from = screenById.get(edge.from);
    const parent = to ? parentOf.get(to) : null;
    if (!to || !from || !parent || parent === from || to.network || !samePlace(parent, to) || samePlace(from, to)) return false;
    const through = JSON.stringify((to.steps ?? []).slice(0, (from.steps ?? []).length)) === JSON.stringify(from.steps ?? []);
    return !through && plain(pressSaid(edge)).toLowerCase() !== plain(pressOf(to)).toLowerCase();
  };
  const edges = recorded.filter((edge) => !lookAlike(edge));
  const perDevice = new Map();
  for (const one of screens) perDevice.set(deviceOf(one), (perDevice.get(deviceOf(one)) ?? 0) + 1);
  const pressedSomewhere = [...perDevice.values()].some((count) => count > 1);
  /*
   * The app again after its first run, with example data: a page of the first run whose rows open sheets (`restarts`). It is
   * named by what its sheets' titles say of them ("Groceries (example)": the Example budget), else as its tab after the first run.
   */
  const inFirstRun = (one) => chainOf(one).some((step) => step.firstRun);
  const restarts = new Set();
  for (const one of screens) {
    const parent = chainOf(one).at(-2);
    if (inSurface(one) && cssOf(one) && parent && !inSurface(parent) && !parent.firstRun && inFirstRun(parent)) restarts.add(parent);
  }
  const restartName = (page) => {
    const notes = screens.filter((one) => chainOf(one).at(-2) === page && inSurface(one) && cssOf(one)).map((one) => titleOf(one).match(/\(([\p{L} ]+)\)$/u)?.[1]?.toLowerCase());
    const tab = plain(tabOf(page)) || app;
    return notes.length > 1 && notes.every((note) => note && note === notes[0]) ? `${notes[0].charAt(0).toUpperCase()}${notes[0].slice(1)} ${tab.toLowerCase()}` : `${tab} after the first run`;
  };

  const tabbed = screens.some((one) => one.tab);
  const areas = new Map();
  /* Where a chain of presses first shows a tab's page: the page an app that opens on a welcome reaches after its first run. */
  const firstTabAt = (chain) => chain.findIndex((step) => Boolean(tabOf(step)));
  const areaOf = (one) => {
    if (areas.has(one)) return areas.get(one);
    let area;
    const chain = chainOf(one);
    if (pressedSomewhere && perDevice.get(deviceOf(one)) === 1) area = { key: `alone ${deviceOf(one)}`, name: app, alone: true, single: true };
    /* An empty start: the app shows no tab yet, while its other states do (a welcome before any data). It is the first run. */
    else if (!inFirstRun(one) && !tabOf(one) && tabbed) area = { key: "first run", name: FIRST_RUN, firstRun: true };
    else if (inFirstRun(one)) {
      /* The example data's own states: its page and what its rows open. A sheet one of its buttons opens (the first income) is the first run's. */
      const at = chain.findIndex((step) => restarts.has(step));
      const own = at !== -1 && (at === chain.length - 1 || !inSurface(chain[at + 1]) || cssOf(chain[at + 1]));
      area = own ? { key: `restart ${chain[at].id}`, name: restartName(chain[at]), restart: chain[at], single: true } : { key: "first run", name: FIRST_RUN, firstRun: true, single: true };
    } else {
      let door = null;
      for (let at = 1; at < chain.length; at += 1) {
        if (tabPressed(chain[at])) door = null;
        /* A door is pressed in the app's frame from the page the app opens on, or, for an app that opens on a welcome first, from
           the first tab page its first run leads to, with nothing open over it. A press on another tab's own page stays that tab's. */
        else if (chain[at].frame && inSurface(chain[at]) && (at === 1 || (at - 1 === firstTabAt(chain) && !inSurface(chain[at - 1])))) door = chain[at];
      }
      /* A door's sheets are the door's; the page a press in them closes back to is its tab's. */
      if (door && inSurface(one)) {
        const name = plain(pressOf(door)) || titleOf(door);
        area = { key: `door ${name}`, name, door };
      } else {
        const tab = plain(tabOf(one)) || app;
        area = { key: `tab ${tab}`, name: tab, tab: true };
      }
    }
    areas.set(one, area);
    return area;
  };

  /* Each state's section, before kinds and sets are gathered. */
  const decks = new Set(screens.filter((one) => inSurface(one) && tapped(one)).map((one) => `${areaOf(one).key}|${titleOf(one)}`));
  /* A story is named by its feature, its period or record left out: each period's story is the same one shown once. */
  /* A choice made on a card of a story shown once in another instance's place: its way in is the other instance's, so it has no
     door of its own; it belongs to the story the surface's doors name. */
  const midStory = (one) => openerOf(one) === one && (tapped(one) || (one.steps ?? []).slice(0, -1).some((step) => ["dialog", "alertdialog"].includes(step.role)));
  const doorName = (one) => {
    const door = plain(pressOf(openerOf(one))).split(/\s*[,;·]\s*/)[0];
    return dataOut(door) || door || titleOf(one);
  };
  const deckName = (one) => {
    if (!midStory(openerOf(one))) return doorName(one);
    const other = screens.find((state) => state !== one && inSurface(state) && titleOf(state) === titleOf(one) && openerOf(state) === state && !midStory(state) && tabOf(state) === tabOf(one));
    return other ? doorName(other) : doorName(one);
  };
  /* A story's card is named by what it shows: its heading, its data left out ("Stayed on budget", "In short"). */
  const cardName = (one) => {
    const label = plain(one.label);
    const heading = label && label !== plain(titleOf(one)) ? label : plain((one.expect ?? []).find((line) => worded(line) && !MONEY.test(line)) ?? "");
    return dataOut(heading).toLowerCase();
  };
  const plan = screens.map((one) => {
    const area = areaOf(one);
    if (area.alone || !inSurface(one) || (area.door && titleOf(one) === titleOf(area.door))) return { key: area.key, name: area.name, area };
    const title = titleOf(one);
    /* A story's door names it, its state left out ("October wrapped, not watched yet" is October wrapped). */
    if (decks.has(`${area.key}|${title}`)) return { key: `deck ${area.key}|${deckName(one)}`, name: deckName(one), area, deck: true };
    return { key: `surface ${area.key}|${title}`, name: title, area, kind: one.stateKind, title };
  });

  /* The states that opened one surface, by its title in its tab: two or more are told apart by their door. */
  const surfaceKey = (one) => `${areaOf(one).key}|${titleOf(one)}`;
  const openersBy = new Map();
  for (const one of screens) {
    if (!inSurface(one) || openerOf(one) !== one) continue;
    if (!openersBy.has(surfaceKey(one))) openersBy.set(surfaceKey(one), []);
    openersBy.get(surfaceKey(one)).push(one);
  }
  /*
   * Kinds of sheet: the sheets one list's rows open, under one heading (`group`) or one selector, and saying one line alike (a
   * keypad's Settings button); the confirmations one verb asks. A kind of two or more sheets is one section, each sheet's versions
   * in it, named by the list's heading, else by the verb ("Remove confirmations"), else by its first sheet ("Groceries and 5 more").
   */
  const masked = (line) => plain(line).replace(/\d+([.,]\d+)*/g, "#");
  const kindOf = (title, area) => {
    const opener = (openersBy.get(`${area.key}|${title}`) ?? [])[0];
    if (!opener) return null;
    const verb = plain(pressOf(opener)).match(DESTRUCTIVE)?.[1];
    if (verb && /\?$/.test(title)) return { key: `confirm ${verb.toLowerCase()}`, name: `${verb.charAt(0).toUpperCase()}${verb.slice(1).toLowerCase()} confirmations`, alike: null };
    const css = cssOf(opener);
    if (!css && !opener.group) return null;
    /* Under one heading in one place (the page's rows and its goal card under Goals; the categories sheet's are another place). */
    const place = String(css ?? "").replace(/^css=/, "").split(/\s*>\s*/)[0];
    return { key: opener.group ? `group ${deviceOf(opener)}|${place}|${opener.group}` : `list ${deviceOf(opener)}|${listOf(css)}`, name: opener.group ?? null, alike: new Set((opener.expect ?? []).map(masked)) };
  };
  const families = new Map();
  for (const p of plan) if (p.title && !families.has(p.key)) families.set(p.key, { title: p.title, area: p.area, kind: kindOf(p.title, p.area) });
  const kinds = new Map();
  for (const [key, family] of families) {
    if (!family.kind) continue;
    const id = `kind ${family.area.key}|${family.kind.key}`;
    if (!kinds.has(id)) kinds.set(id, { ...family.kind, members: [] });
    kinds.get(id).members.push(key);
  }
  for (const [id, kind] of kinds) {
    if (kind.members.length < 2) continue;
    /* Sheets one list opens are of one kind when they say a line alike; a list of unlike pages (a menu of settings) is no kind. */
    const alike = kind.alike ? [...kind.alike].filter((line) => kind.members.every((key) => kindOf(families.get(key).title, families.get(key).area).alike.has(line))) : [true];
    if (alike.length === 0) continue;
    const name = kind.name ?? `${families.get(kind.members[0]).title} and ${kind.members.length - 1} more`;
    for (const p of plan) if (kind.members.includes(p.key)) Object.assign(p, { key: id, name, kindOf: true, kind: undefined });
  }
  const size = new Map();
  for (const one of plan) size.set(one.key, (size.get(one.key) ?? 0) + 1);
  /*
   * A section never holds one screen: a surface shown once joins the section of what it opened over, the sheet it was opened
   * from when that sheet has a section of its own, else the page.
   */
  const planAt = new Map(screens.map((one, at) => [one, at]));
  plan.forEach((one, at) => {
    if (!one.kind || size.get(one.key) >= 2) return;
    const parent = chainOf(openerOf(screens[at])).at(-2);
    const up = parent ? plan[planAt.get(parent)] : null;
    const into = up && up.area === one.area && inSurface(parent) && up.kind && size.get(up.key) >= 2 ? up : null;
    Object.assign(one, into ? { key: into.key, name: into.name, kind: into.kind, title: into.title } : { key: one.area.key, name: one.area.name, kind: undefined, title: undefined });
  });

  /* The sections in order: the device's own page, the page at rest's tab, the other tabs, the doors, the first run and its example
     data; in each, the tab first, then its kinds and surfaces as met, then the sets. */
  const firstAt = new Map();
  plan.forEach((one, at) => {
    if (!firstAt.has(one.key)) firstAt.set(one.key, at);
    if (!firstAt.has(one.area.key)) firstAt.set(one.area.key, at);
  });
  const isRoot = (one) => chainOf(one).length === 1 && !one.network && !areaOf(one).alone && !areaOf(one).firstRun && !areaOf(one).restart;
  const byPresses = [...screens].sort((a, b) => (a.steps ?? []).length - (b.steps ?? []).length);
  const rootArea = areaOf(screens.find(isRoot) ?? byPresses.find((one) => areaOf(one).tab) ?? byPresses.find((one) => !areaOf(one).alone) ?? screens[0]).key;
  /*
   * Canvases, in the order a person meets them: the first run (its example data with it), the page at rest's tab, the other tabs
   * as the navigation shows them, then the doors beside them (settings and the rest). The page a device shows alone (a phone-only
   * app's desktop) belongs to the page at rest's canvas.
   */
  const canvasKeyOf = (area) => (area.alone ? rootArea : area.firstRun || area.restart ? FIRST_RUN : area.key);
  const canvasRank = (area) => (area.firstRun || area.restart ? 0 : canvasKeyOf(area) === rootArea ? 1 : area.tab ? 2 : 3);
  plan.forEach((one) => {
    if (!firstAt.has(`canvas ${canvasKeyOf(one.area)}`)) firstAt.set(`canvas ${canvasKeyOf(one.area)}`, firstAt.get(one.area.key));
  });
  const areaRank = (area) => (area.alone || area.firstRun ? 0 : area.restart ? 2 : 1);
  const keyRank = (one) => (one.key === one.area.key ? 0 : 1);
  const keys = [...new Map(plan.map((one) => [one.key, one])).values()].sort(
    (a, b) =>
      canvasRank(a.area) - canvasRank(b.area) ||
      firstAt.get(`canvas ${canvasKeyOf(a.area)}`) - firstAt.get(`canvas ${canvasKeyOf(b.area)}`) ||
      areaRank(a.area) - areaRank(b.area) ||
      firstAt.get(a.area.key) - firstAt.get(b.area.key) ||
      keyRank(a) - keyRank(b) ||
      firstAt.get(a.key) - firstAt.get(b.key),
  );
  /* One name a section in its canvas: a surface named like a tab or another tab's surface takes its tab's name after it. */
  const nameOf = new Map();
  const used = new Map();
  const inCanvas = (one, name) => `${canvasKeyOf(one.area)}\n${name}`;
  for (const one of keys) if (one.key === one.area.key) used.set(inCanvas(one, one.name), one.key);
  for (const one of keys) {
    let name = one.name;
    if (used.has(inCanvas(one, name)) && used.get(inCanvas(one, name)) !== one.key) name = `${one.name} in ${one.area.name}`;
    for (let n = 2, base = name; used.has(inCanvas(one, name)) && used.get(inCanvas(one, name)) !== one.key; n += 1) name = `${base} ${n}`;
    used.set(inCanvas(one, name), one.key);
    nameOf.set(one.key, name);
  }
  const belongs = (one) => {
    if (one.area.alone) return `${app} as this device first shows it`;
    if (one.area.firstRun) return `${app}'s first run, once everything is erased`;
    if (one.area.restart) return `${one.name}: the app the first run opens, and what its rows open`;
    if (one.key === one.area.key) return one.area.door ? `${one.name} and its pages` : `${one.name} at rest, with a choice made, a filter or what a press changed`;
    if (one.kindOf) return `${one.name}: sheets of one kind, each in its versions`;
    if (one.deck) return `${one.name}, card by card`;
    if (one.set) return `The other ${one.set.toLowerCase()} of ${one.area.name}, each shown once`;
    return `${one.name} in each of its versions`;
  };

  /* ------------------------------------------------ names */
  const subjectOf = (one, p) => {
    if (p.area.firstRun) return inSurface(one) ? titleOf(one) : FIRST_RUN;
    if (p.area.restart) return inSurface(one) ? titleOf(one) : p.area.name;
    if (p.deck) return p.name;
    if (p.key === p.area.key && !inSurface(one)) return p.area.name;
    return titleOf(one);
  };
  /* The first line a state adds, its title aside, when it says what happened ("Enter your income.", "Updated."). */
  const firstLine = (one, subject) => (one.expect ?? []).map(plain).find((text) => text !== subject) ?? "";
  const saying = (one, subject) => {
    const line = firstLine(one, subject);
    return line && worded(line) && /[.!]$/.test(line) && !MONEY.test(line) ? line : "";
  };
  /* A message a press inside a sheet put up ("Type an amount first"), four words or more: what the frame shows, more than the press. */
  const message = (one, subject) => {
    const line = firstLine(one, subject);
    return MESSAGE.test(line) && words(line).length >= 4 ? line : "";
  };
  /* A short line the state adds ("1 selected"), for a press named by its data. */
  const shortLine = (one, subject) => (one.expect ?? []).map(plain).find((line) => worded(line) && line !== subject && words(line).length <= 4 && !MONEY.test(line));
  /* The presses made since `from`, read from the steps, since a state met again on the way is not kept as one of its own. */
  const stepsSince = (one, from) => (one.steps ?? []).slice(from ? (from.steps ?? []).length : 0);
  const typedSince = (one, from) => stepsSince(one, from).filter((step) => keyPress(String(Object.values(step)[0] ?? ""))).length;
  const typed = (one, from) => {
    const amount = (one.expect ?? []).map(plain).find((line) => AMOUNT_LINE.test(line));
    if (amount) return `${amount} typed`;
    const n = Math.max(1, typedSince(one, from));
    return `${n} digit${n === 1 ? "" : "s"} typed`;
  };
  /* What a sheet is about, said short: its title, or, for one title of several doors (Edit), what its door was ("Health"). */
  const aboutOf = (sheet) => {
    if (decks.has(surfaceKey(sheet))) return deckName(sheet);
    const opener = openerOf(sheet);
    const openers = openersBy.get(surfaceKey(sheet)) ?? [];
    if (openers.length < 2) return titleOf(sheet);
    const parent = chainOf(opener).at(-2);
    return parent && inSurface(parent) ? titleOf(parent) : rowLike(pressOf(opener)) ? rowName(pressOf(opener)) : titleOf(sheet);
  };
  /* How many sheets' presses lead to a page: one, or several that all leave it alike. */
  const sheetsInto = (one) => new Set(reachedFrom(one).filter(inSurface).map((sheet) => aboutOf(sheet))).size;
  const openerDifference = (one, p, subject) => {
    const openers = openersBy.get(surfaceKey(one)) ?? [];
    if (openers.length < 2 || p.key === p.area.key) return "";
    const chain = chainOf(one);
    const parent = chain.at(-2) ?? null;
    const press = pressOf(one);
    const said = saying(one, subject);
    if (said) return lowered(sentence(said));
    if (keyPress(press)) return typed(one, parent);
    /* Back to a sheet it came through: after an action (Categories, after an Edit's Save), or with a choice made in the sheet between
       (Edit, with a type or a date picked). */
    if (parent && inSurface(parent) && chain.slice(0, -2).some((step) => inSurface(step) && titleOf(step) === subject)) {
      const choice = rowLike(press) || /\?$/.test(titleOf(parent));
      return choice ? `${rowLike(press) ? rowName(press, { phrase: true }) : plain(press)} picked` : `after ${plain(press)}`;
    }
    /* The page's own button to it, the first of its doors, needs nothing more: the other doors say which they are. */
    if (parent && !inSurface(parent) && !cssOf(one) && !rowLike(press) && openers[0] === one) return "";
    /* The heading of the list its button sits in ("New category, Everyday spending"), when the doors' headings differ. */
    const groups = new Set(openers.map((other) => other.group ?? ""));
    if (groups.size > 1 && openers.every((other) => plain(pressOf(other)) === plain(press))) return one.group ?? "";
    if (rowLike(press)) return rowName(press, { phrase: inSurface(parent ?? {}) });
    const fromParent = parent && inSurface(parent) ? `from ${titleOf(parent)}` : "";
    const shared = openers.filter((other) => {
      const up = chainOf(other).at(-2);
      return up && inSurface(up) && `from ${titleOf(up)}` === fromParent;
    }).length;
    return fromParent && shared < 2 ? fromParent : lowered(plain(press));
  };
  const differenceOf = (one, p, subject) => {
    const chain = chainOf(one);
    const parent = chain.at(-2) ?? null;
    const press = pressOf(one);
    const pressed = plain(press);
    /* A choice made on a card shows that card with the choice selected. */
    if (p.deck && !tapped(one) && (openerOf(one) !== one || midStory(one))) return "selected";
    if (p.deck) return cardName(one) || `card ${1 + stepsSince(one, openerOf(one)).filter((step) => ["dialog", "alertdialog"].includes(step.role)).length}`;
    if (one.network) return lowered(plain(String(one.label ?? "").replace(String(chain[0]?.label ?? ""), "")));
    if (inSurface(one) && openerOf(one) === one) return openerDifference(one, p, subject);
    const rest = chain.length === 1 || (tabPressed(one) && stepsSince(one, chain[0]).length === 1) || one.firstRun || p.area.restart === one;
    if (rest) return "";
    if (keyPress(press)) return typed(one, openerOf(one));
    const said = saying(one, subject);
    if (said) return lowered(sentence(said));
    if (pressed.toLowerCase() === subject.toLowerCase()) return parent && inSurface(parent) ? `from ${titleOf(parent)}` : "";
    /* A page after a press in a sheet, or a tab pressed after one ("Budget, after Save", "Trends, after October wrapped"). */
    if (tabPressed(one) && parent) {
      /* The states between were not kept (the same look again): the press before says what was done. */
      if (stepsSince(one, parent).length > 1) return pressBefore(one) ? `after ${pressBefore(one)}` : "";
      if (inSurface(parent)) return `after ${aboutOf(parent)}`;
      const before = differences[indexOf.get(parent)] ?? "";
      return before.startsWith("after ") ? before.replace(/ in .*$/, "") : `after ${plain(pressOf(parent)) || titleOf(parent)}`;
    }
    /* Which sheet it closed from is said when the name stays short ("Budget, after Add in Car"). */
    if (!inSurface(one) && parent && inSurface(parent)) {
      if (tapped(one)) return `after ${aboutOf(parent)}`;
      /* One page that several sheets' presses lead to (the Budget after any category's Save) names none of them. */
      if (sheetsInto(one) > 1) return `after ${pressed}`;
      const full = `after ${pressed} in ${aboutOf(parent)}`;
      return words(`${subject} ${full}`).length <= 6 ? full : `after ${pressed}`;
    }
    if (inSurface(one) && message(one, subject) && !rowLike(press)) return lowered(message(one, subject));
    if (!pressed || pressed === "Icon" || !worded(pressed) || datedText(press) || (!inSurface(one) && rowLike(press))) {
      const line = shortLine(one, subject);
      if (line) return lowered(line);
    }
    /* A row pressed inside a surface (an entry's category, a type card) is named by its name alone, as pressed. */
    if (inSurface(one) && pictured(press) && rowName(press, { phrase: true })) return `${rowName(press, { phrase: true })} pressed`;
    return rowLike(press) ? rowName(press) : lowered(pressed);
  };
  const subjects = screens.map((one, at) => (plan[at].area.alone ? app : subjectOf(one, plan[at])));
  const indexOf = new Map(screens.map((one, index) => [one, index]));
  const differences = [];
  const differenceAt = (at) => {
    if (differences[at] === undefined) {
      differences[at] = "";
      const parent = chainOf(screens[at]).at(-2);
      if (parent) differenceAt(indexOf.get(parent));
      differences[at] = plan[at].area.alone ? "" : without(differenceOf(screens[at], plan[at], subjects[at]), subjects[at]);
    }
    return differences[at];
  };
  screens.forEach((_, at) => differenceAt(at));
  const labels = screens.map((one, at) => {
    if (plan[at].area.alone) return plain((one.expect ?? []).find(worded)) || app;
    return differences[at] ? `${subjects[at]}, ${differences[at]}` : subjects[at];
  });

  /*
   * The state a state is shown reached from: the one its steps come through, unless no arrow is drawn from it, when the arrows into
   * it are all made elsewhere (the explorer met it again from another state by fewer presses): then the first of those.
   */
  const fromOf = (one) => {
    const parent = chainOf(one).at(-2) ?? null;
    const ins = edges.filter((edge) => edge.to === one.id && edge.from !== one.id && screenById.has(edge.from));
    return ins.length === 0 || ins.some((edge) => edge.from === parent?.id) ? parent : screenById.get(ins[0].from);
  };
  /*
   * A name met twice in one section takes the one thing that tells them apart: which sheet it was in, which of a sheet's doors it
   * is about, the day a control names, what it was reached from, a line it shows. Never a number while words can tell them apart.
   */
  const extras = [
    /* The sheet a press in it closed back to the page from ("Budget, after Save in Health"): said in the same phrase. */
    (one) => {
      const parent = chainOf(one).at(-2);
      return !inSurface(one) && parent && inSurface(parent) && !tapped(one) && sheetsInto(one) < 2 ? ` in ${aboutOf(parent)}` : "";
    },
    /* Which of a sheet's doors a state inside it is about ("Entry, today, Eating out Pizza"). */
    (one) => {
      if (!inSurface(one) || openerOf(one) === one) return "";
      const opener = openerOf(one);
      return differences[indexOf.get(opener)] || "";
    },
    (one) => {
      const parent = fromOf(one);
      return parent && inSurface(parent) && titleOf(parent) !== titleOf(one) ? `from ${titleOf(parent)}` : "";
    },
    (one) => pressOf(one).match(DATE_PHRASE)?.[0] ?? "",
    /* A tap on a story turns its card: the card's number already says so. */
    (one) => (tapped(one) ? "" : rowLike(pressOf(one)) ? rowName(pressOf(one)) : lowered(plain(pressOf(one)))),
    /* A sheet's row's amount, when its name is all another row says too ("Entry, Groceries, −$57.39"). */
    (one) => (inSurface(one) && openerOf(one) === one && rowLike(pressOf(one)) ? amountIn(pressOf(one)) : ""),
    /* The amount of the row that opened its sheet, for a version of that sheet ("Entry, Groceries pressed, −$57.39"). */
    (one) => (inSurface(one) && openerOf(one) !== one && rowLike(pressOf(openerOf(one))) ? amountIn(pressOf(openerOf(one))) : ""),
    /* The last thing that sets the page state it was reached from apart ("History, select entries, from Groceries"), unless that
       is only the press that made that state. */
    (one) => {
      const parent = fromOf(one);
      if (!parent || inSurface(parent) || inSurface(one)) return "";
      const label = labels[indexOf.get(parent)];
      const subject = subjects[indexOf.get(parent)];
      const part = label.startsWith(`${subject}, `) ? label.split(", ").at(-1) : "";
      return part.toLowerCase() === plain(pressOf(parent)).toLowerCase() ? "" : part;
    },
    (one) => lowered(plain((one.expect ?? []).find((line) => worded(line) && !MONEY.test(line) && words(line).length <= 5 && plain(line) !== titleOf(one)) ?? "")),
  ];
  const sectionOf = plan.map((p) => nameOf.get(p.key));
  const groupsOf = () => {
    const groups = new Map();
    labels.forEach((label, at) => {
      const key = `${sectionOf[at]}\n${label}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(at);
    });
    return [...groups.values()].filter((group) => group.length > 1);
  };
  for (const extra of extras)
    for (const group of groupsOf()) {
      const added = group.map((at) => {
        const said = extra(screens[at]);
        const word = said.startsWith(" ") ? said : without(said, labels[at]);
        return word && !labels[at].toLowerCase().includes(word.toLowerCase()) ? word : "";
      });
      if (new Set(added).size < 2) continue;
      group.forEach((at, n) => {
        if (added[n]) labels[at] = added[n].startsWith(" ") ? `${labels[at]}${added[n]}` : `${labels[at]}, ${added[n]}`;
      });
    }
  /* Nothing in words tells them apart (two states alike but for their data): the later ones say which they are, in words. */
  const ORDINALS = ["second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"];
  for (const group of groupsOf()) group.forEach((at, n) => (labels[at] = n === 0 ? labels[at] : `${labels[at]}, ${ORDINALS[n - 1] ?? `number ${n + 1}`}`));

  /*
   * Frame names, state first, never saying the section's name again: the section's own surface at rest is Default, its other
   * states say what differs ("Filled", "After Save", "Card 2"); a surface shown once inside another one's section keeps its own
   * title ("Password"). What caused a state is said only when two of a section's names would read the same ("Filled, $12"),
   * and a message keeps the product's own words, an error led by "Error". The long names above stay the journeys' words.
   */
  const ownOf = (p) => (p.key === p.area.key ? (p.area.door ? titleOf(p.area.door) : p.area.name) : p.deck || p.kindOf ? p.name : (p.title ?? p.name));
  const capital = (text) => (text ? `${text.charAt(0).toUpperCase()}${text.slice(1)}` : text);
  const restOf = (at) => {
    const label = labels[at];
    const subject = subjects[at];
    return label === subject ? "" : label.startsWith(`${subject}, `) ? label.slice(subject.length + 2) : label.startsWith(`${subject} `) ? label.slice(subject.length + 1) : null;
  };
  /* Where each tab or door is entered: its page state reached by the fewest presses, which is its Default. */
  const entryOf = new Map();
  for (const one of screens) {
    const p = plan[planAt.get(one)];
    if (inSurface(one) || one.network || p.key !== p.area.key) continue;
    const held = entryOf.get(p.area.key);
    if (!held || (one.steps ?? []).length < (held.steps ?? []).length) entryOf.set(p.area.key, one);
  }
  const differsFrom = (one, rest) => {
    const had = new Set((rest?.expect ?? []).map((line) => plain(line).toLowerCase()));
    const line = (one.expect ?? []).find((text) => worded(text) && !had.has(plain(text).toLowerCase()) && dataOut(text));
    return line ? `${dataOut(line).charAt(0)}${dataOut(line).slice(1).toLowerCase()}` : "";
  };
  const stated = screens.map((one, at) => {
    const p = plan[at];
    const rest = restOf(at);
    if (p.area.alone || rest === null || plain(subjects[at]).toLowerCase() !== plain(ownOf(p)).toLowerCase()) return { bare: labels[at], full: labels[at] };
    /* A surface opened by its first door, as it opens: its Default, whatever its door says. */
    const firstDoor = (inSurface(one) && openerOf(one) === one && (openersBy.get(surfaceKey(one)) ?? [])[0] === one) || entryOf.get(p.area.key) === one;
    if (rest && p.deck) return { bare: capital(rest), full: capital(rest) };
    if (!rest || (firstDoor && !p.kindOf)) return { bare: "Default", full: rest ? capital(rest) : "Default" };
    /* Left by a press (closed back from a sheet, a tab pressed after one): never named by the press. The notice it shows, else the
       first line it shows that the place at rest does not. */
    if (/^(?:in|after) /.test(rest)) {
      const named = one.notice ? plain(one.notice) : differsFrom(one, entryOf.get(p.area.key)) || "Success";
      /* The cause is added only to tell two apart ("Success, copy backup"). */
      return { bare: named, full: `${named}, ${rest.replace(/^(?:in|after) /, "").toLowerCase()}` };
    }
    const typedRun = rest.match(/^(.+?) typed\b(.*)$/);
    if (typedRun) return { bare: "Filled", full: `Filled, ${typedRun[1]}${typedRun[2]}` };
    const full = capital(rest);
    if (familyOf(full) === "errors" && !/^error\b/i.test(full)) return { bare: `Error: ${rest}`, full: `Error: ${rest}` };
    return { bare: full, full };
  });
  const names = stated.map((one) => one.bare);
  {
    const seen = new Map();
    names.forEach((name, at) => {
      const key = `${sectionOf[at]}\n${name}`;
      seen.set(key, (seen.get(key) ?? 0) + 1);
    });
    names.forEach((name, at) => {
      if (seen.get(`${sectionOf[at]}\n${name}`) > 1) names[at] = stated[at].full;
    });
  }
  const familyAt = names.map((name) => familyOf(name));

  /*
   * Journeys, for the User Flows: each tab, each door beside the tabs and the first run is one, followed from where it starts. A state
   * belongs to the nearest state on its way in that is of its own tab or door (the History a category's sheet opens is History's), a
   * page a sheet's press left behind to that sheet's journey (the Budget after a backup is the backup's result). A journey over
   * `JOURNEY_MOST` states splits at its next branching press: each press from where it starts that leads to more than a few states
   * starts a journey of its own, the ones that open sheets of one title (every entry's Entry) or leave the page alike together, and
   * so on down; the few-state presses stay in the journey they start from. A journey is one task and never a few screens alone: the
   * few-state presses of one kind that no longer fit share a journey, any others stay where they start, and a start left with a few
   * states joins what it goes on to or goes back to where it was pressed.
   */
  const versionOnly = (one) => Boolean(one.network);
  const members = screens.filter((one) => !versionOnly(one));
  const journeyArea = new Map();
  const journeyAreaOf = (one) => {
    if (!journeyArea.has(one)) {
      const parent = chainOf(one).at(-2);
      /* A page a press left behind, or a tab pressed after something done elsewhere (the Budget after a story is closed), is the
         result of that press: it stays with the journey the press was made in. */
      const result = parent && !inSurface(one) && !one.firstRun && (tabPressed(one) ? parent !== chainOf(one)[0] : inSurface(parent));
      /* The first run's sheets opened from its example data (the first income) are the example's journey. */
      const example = !result && areaOf(one).firstRun ? chainOf(one).find((step) => restarts.has(step)) : null;
      journeyArea.set(one, result ? journeyAreaOf(parent) : example ? areaOf(example).key : areaOf(one).key);
    }
    return journeyArea.get(one);
  };
  const homeOf = (one) => {
    const chain = chainOf(one);
    for (let at = chain.length - 2; at >= 0; at -= 1) if (journeyAreaOf(chain[at]) === journeyAreaOf(one) && !versionOnly(chain[at])) return chain[at];
    return null;
  };
  const byArea = new Map();
  for (const one of members) {
    if (!byArea.has(journeyAreaOf(one))) byArea.set(journeyAreaOf(one), []);
    byArea.get(journeyAreaOf(one)).push(one);
  }
  const children = new Map();
  const tops = [];
  for (const list of byArea.values()) {
    /* Where a tab or door starts: its state with no way in from its own states, reached by the fewest presses. Its other such
       states (the History a category's sheet opens) hang from the state their press is made on, so every state of a journey is
       reached by a press within it. */
    const loose = list.filter((one) => !homeOf(one));
    const start = [...loose].sort((a, b) => (a.steps ?? []).length - (b.steps ?? []).length || indexOf.get(a) - indexOf.get(b))[0];
    tops.push(start);
    for (const one of list) {
      const pressedOn = chainOf(one).slice(0, -1).reverse().find((step) => !versionOnly(step));
      const home = homeOf(one) ?? (one === start ? null : pressedOn ?? start);
      if (!home) continue;
      if (!children.has(home)) children.set(home, []);
      children.get(home).push(one);
    }
  }
  const sizes = new Map();
  const sizeOf = (one) => {
    if (!sizes.has(one)) sizes.set(one, 1 + (children.get(one) ?? []).reduce((sum, kid) => sum + sizeOf(kid), 0));
    return sizes.get(one);
  };
  const below = (one) => [one, ...(children.get(one) ?? []).flatMap(below)];
  /* What a journey that starts at a state is called: the story it opens, the surface it opens, else the page as its press leaves it
     ("History, select entries"), in the frames' own words. */
  const journeyName = (one) => {
    const p = plan[indexOf.get(one)];
    if (p.area.door === one || p.area.alone || one.firstRun || p.area.restart === one) return p.area.name;
    if (tabPressed(one) && !inSurface(one) && (one.steps ?? []).length - (chainOf(one)[0].steps ?? []).length === 1) return p.area.name;
    if (p.deck) return p.name;
    if (inSurface(one)) return titleOf(one);
    return labels[indexOf.get(one)];
  };
  /*
   * How many rows a journey's diagram takes, roughly: a row for each branch that ends (a leaf of its presses) and one for each
   * screen of another journey a press comes into it from (its ways in). Over `JOURNEY_ROWS`, a fan of presses (ten entries opened
   * from one list) stands as a column of frames, so it splits too.
   */
  const comesFrom = new Map();
  for (const edge of edges) {
    if (!comesFrom.has(edge.to)) comesFrom.set(edge.to, new Set());
    comesFrom.get(edge.to).add(edge.from);
  }
  const leadsTo = new Map();
  for (const edge of edges) {
    if (!leadsTo.has(edge.from)) leadsTo.set(edge.from, new Set());
    leadsTo.get(edge.from).add(edge.to);
  }
  const topIds = new Set(tops.map((one) => one.id));
  /*
   * How many frames tall a journey's diagram stands, roughly: a row for each branch that ends (a leaf of its presses, or a press
   * ending on a screen of another journey, shown again here), and one for each two ways in from a tab or door at rest.
   */
  const rowsOf = (list) => {
    const ids = new Set(list.map((one) => one.id));
    const results = new Set(
      list
        .filter((one) => !topIds.has(one.id))
        .flatMap((one) => [...(leadsTo.get(one.id) ?? [])].filter((to) => !ids.has(to) && !topIds.has(to) && !(children.get(one) ?? []).some((kid) => kid.id === to))),
    );
    const leaves = list.filter((one) => !(children.get(one) ?? []).some((kid) => ids.has(kid.id))).length + results.size;
    const ways = new Set(list.flatMap((one) => [...(comesFrom.get(one.id) ?? [])].filter((from) => !ids.has(from) && topIds.has(from))));
    return Math.max(leaves, Math.ceil(ways.size / 2));
  };
  const fits = (list) => list.length <= JOURNEY_MOST && rowsOf(list) <= JOURNEY_ROWS;
  const journeys = [];
  const split = (start, name, area, from = null) => {
    const journey = { name, area, members: [start] };
    journeys.push(journey);
    const before = journeys.length;
    if (fits(below(start))) {
      journey.members = below(start);
      return;
    }
    const kids = children.get(start) ?? [];
    const groups = new Map();
    for (const kid of kids) {
      /* Sheets of one title opened side by side are one journey, and so are pages one press leaves alike (two Select entries). */
      const key = plan[indexOf.get(kid)].deck ? `deck ${plan[indexOf.get(kid)].name}` : inSurface(kid) ? `surface ${titleOf(kid)}` : `press ${journeyName(kid)}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(kid);
    }
    /*
     * Presses leading to a few states each that no longer fit where they start share one journey, named by what they open, when
     * they open one kind of thing (the sheets of one section of Grouped Screens): a journey is one task. A few states that share
     * with nothing stay in the journey they continue, which then stands taller.
     */
    const rests = new Map();
    for (const group of groups.values()) {
      const list = group.flatMap(below);
      if (list.length <= JOURNEY_FEW && fits([...journey.members, ...list])) journey.members.push(...list);
      else if (list.length <= JOURNEY_FEW) {
        const kind = plan[indexOf.get(group[0])].key;
        let rest = rests.get(kind)?.at(-1);
        if (!rest || !fits([...rest.members, ...list])) {
          rest = { name: "", area, members: [], starts: [] };
          journeys.push(rest);
          rests.set(kind, [...(rests.get(kind) ?? []), rest]);
        }
        rest.members.push(...list);
        rest.starts.push(journeyName(group[0]));
        rest.name = rest.starts.length === 1 ? rest.starts[0] : rest.starts.length === 2 ? rest.starts.join(" and ") : `${rest.starts[0]}, ${rest.starts[1]} and ${rest.starts.length - 2} more`;
      } else if (group.length === 1) split(group[0], journeyName(group[0]), area, journey);
      else {
        /* Sheets of one title, as few journeys as fit: the ones that fit together share one, a sheet too big alone splits on. */
        let part = null;
        for (const kid of group) {
          if (!fits(below(kid))) {
            split(kid, journeyName(kid), area, journey);
            continue;
          }
          if (!part || !fits([...part.members, ...below(kid)])) {
            /* The first keeps the sheet's name; each other one is named by the frame it starts with ("Entry, Groceries Aldi"). */
            const named = journeyName(group[0]);
            part = { name: part || named === journey.name ? labels[indexOf.get(kid)] : named, area, members: [] };
            journeys.push(part);
          }
          part.members.push(...below(kid));
        }
      }
    }
    for (const rest of [...rests.values()].flat())
      if (rest.members.length <= JOURNEY_FEW) {
        journey.members.push(...rest.members);
        journeys.splice(journeys.indexOf(rest), 1);
      }
    /*
     * A start whose every press went to journeys of their own would stand alone, and a few states alone are no journey. The one of
     * them that goes on in the same sheet or page joins it back (the first that fits, else the first); with none, the start goes
     * back to the journey its press is made in; a tab's start, made in no journey, takes the first of them.
     */
    if (journey.members.length <= JOURNEY_FEW) {
      const kids = children.get(start) ?? [];
      const mine = journeys.slice(before).filter((other) => other.members.some((one) => kids.includes(one)));
      const goesOn = mine.filter((other) => other.members.some((one) => kids.includes(one) && samePlace(one, start)));
      const own = goesOn.find((other) => fits([...journey.members, ...other.members])) ?? goesOn[0] ?? (from ? null : mine[0]);
      if (own) {
        journey.members.push(...own.members);
        journeys.splice(journeys.indexOf(own), 1);
      } else if (from) {
        from.members.push(...journey.members);
        journeys.splice(journeys.indexOf(journey), 1);
      }
    }
  };
  /* Each tab, door and first run starts its journeys, in the order the sections show them. */
  const areaOrder = [...new Set(keys.map((one) => one.area.key))];
  tops.sort((a, b) => areaOrder.indexOf(areaOf(a).key) - areaOrder.indexOf(areaOf(b).key) || indexOf.get(a) - indexOf.get(b));
  for (const top of tops) split(top, journeyName(top), areaOf(top));
  /* Where a journey starts: its states that hang from no state of its own. */
  const beginsOf = (journey) => {
    const own = new Set(journey.members);
    return journey.members.filter((one) => ![...children].some(([home, kids]) => own.has(home) && kids.includes(one)));
  };
  for (const journey of journeys) journey.begins = new Set(beginsOf(journey));
  const journeyWith = () => new Map(journeys.flatMap((journey) => journey.members.map((one) => [one.id, journey])));
  /*
   * A state of a journey that no press within it leads to, past where it begins, goes to the journey a press to it is made in: a
   * journey is one chain from where it begins. (A state the explorer reached by a shorter way than the presses it was met by hangs
   * from its own tab, while every press to it is made elsewhere.)
   */
  {
    const begins = new Set(journeys.flatMap((journey) => [...journey.begins]));
    const holder = journeyWith();
    for (let pass = 0, moved = true; moved && pass < 20; pass += 1) {
      moved = false;
      for (const journey of journeys)
        for (const one of [...journey.members]) {
          if (begins.has(one)) continue;
          const ins = edges.filter((edge) => edge.to === one.id && holder.has(edge.from) && edge.from !== one.id);
          if (ins.length === 0 || ins.some((edge) => holder.get(edge.from) === journey)) continue;
          const to = holder.get(ins[0].from);
          journey.members.splice(journey.members.indexOf(one), 1);
          to.members.push(one);
          holder.set(one.id, to);
          moved = true;
        }
    }
  }
  /*
   * A few states are no journey. A journey that small whose press leads to where another one begins is that one's beginning (the
   * first run's, into its example budget): the two are one. Else, a piece of a tab or door is part of the journey a press into it
   * is made in. Only a whole door or tab that small (Spend) stays a journey of its own: a task of its own.
   */
  const joined = (into, from) => {
    into.members.push(...from.members);
    for (const one of from.begins) into.begins.add(one);
    journeys.splice(journeys.indexOf(from), 1);
  };
  for (const journey of [...journeys]) {
    if (journey.area.alone || journey.members.length > JOURNEY_FEW || !journeys.includes(journey)) continue;
    const holder = journeyWith();
    const ids = new Set(journey.members.map((one) => one.id));
    const out = edges.filter((edge) => ids.has(edge.from) && !ids.has(edge.to)).map((edge) => holder.get(edge.to));
    const next = out.find((other) => other && !other.area.alone && edges.some((edge) => ids.has(edge.from) && other.begins.has(screenById.get(edge.to))));
    if (next) {
      joined(journey, next);
      continue;
    }
    if (!journeys.some((other) => other !== journey && other.area.key === journey.area.key)) continue;
    const from = edges.filter((edge) => [...journey.begins].some((one) => one.id === edge.to) && !ids.has(edge.from)).map((edge) => holder.get(edge.from)).find((other) => other && !other.area.alone);
    if (from) joined(from, journey);
  }
  /* Two journeys of one name take the tab or door they are in ("Edit in Settings"). */
  const named = new Map();
  for (const journey of journeys) named.set(journey.name, [...(named.get(journey.name) ?? []), journey]);
  const ORDINAL = ["second", "third", "fourth", "fifth", "sixth"];
  for (const list of named.values())
    list.slice(1).forEach((journey, n) => {
      const where = journey.area.key !== list[0].area.key && journey.name !== journey.area.name ? ` in ${journey.area.name}` : "";
      journey.name = where ? `${journey.name}${where}` : `${journey.name}, ${ORDINAL[n] ?? "another"}`;
    });
  const versions = screens.filter(versionOnly);

  const canvasTitle = (key) => (key === FIRST_RUN ? FIRST_RUN : (keys.find((one) => one.area.key === key)?.area.name ?? app));
  return {
    sections: sectionOf,
    labels: names,
    journeyLabels: labels,
    families: familyAt,
    subjects,
    order: keys.map((one) => ({ id: nameOf.get(one.key), whatBelongs: belongs(one), canvas: canvasKeyOf(one.area) })),
    canvases: [...new Set(keys.map((one) => canvasKeyOf(one.area)))].map((key) => ({ key, title: canvasTitle(key), root: key === rootArea })),
    canvasOf: plan.map((p) => canvasKeyOf(p.area)),
    journeys: journeys.map((journey) => ({
      name: journey.name,
      canvas: canvasKeyOf(journey.area),
      members: journey.members.map((one) => indexOf.get(one)).sort((a, b) => a - b),
      begins: [...journey.begins].map((one) => one.id),
      ...(journey.area.alone ? { alone: true } : {}),
    })),
    /* Where each tab, door and first run starts: the only screens a journey's way in shows again. */
    starts: tops.map((one) => one.id),
    versions: versions.map((one) => indexOf.get(one)),
    /* The presses the journeys draw: every recorded one but those onto a look-alike (`lookAlike`). */
    edges,
  };
}

/** A part of an address that is data, not a word: an id, a number, a token. The explorer's own rule (`pageIdOf`). */
const DATA_PART = /^[0-9a-f-]{12,}$|^\d{4,}$|^[A-Za-z0-9_-]{20,}$/i;

const wordsOf = (text) => String(text ?? "").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
const capitalized = (words) => words.map((one) => one.charAt(0).toUpperCase() + one.slice(1)).join(" ");
const singular = (word) => (/ies$/.test(word) ? word.replace(/ies$/, "y") : /[^s]s$/.test(word) ? word.slice(0, -1) : word);

/** The address's parts, query left out: a hash route's own path (`/#/settings`, `/#!/help`) is part of it, any other hash is not. */
const partsOf = (route) => {
  const [address, hash = ""] = String(route ?? "/").split("#");
  const routed = /^!?\//.test(hash) ? hash.replace(/^!/, "").split("?")[0] : "";
  return [...address.split("?")[0].split("/"), ...routed.split("/")].filter(Boolean);
};
/** The state a device address sets up (`/?canvas=signed-in` is "signed in"), in words, or null. */
const stateOfAddress = (route) => {
  const state = new URLSearchParams(String(route ?? "").split("#")[0].split("?")[1] ?? "").get("canvas");
  return state ? wordsOf(state).join(" ") || null : null;
};
/** A hash route (`/#/settings`): a page of its own in an app that switches pages on the hash, never the app's one page. */
const hashRouted = (route) => /#!?\/./.test(String(route ?? ""));

/**
 * The address's own words for the page, and the words before them for when two pages share a name. `/` is Home; an address
 * that ends in data names one item of the list before it.
 */
function addressName(route) {
  const parts = partsOf(route);
  if (parts.length === 0) return { words: ["home"], before: [] };
  const last = parts.length - 1;
  const lastWord = parts.findLastIndex((part) => !DATA_PART.test(part));
  if (lastWord === -1) return { words: ["home"], before: [] };
  const words = wordsOf(parts[lastWord]);
  const named = lastWord < last ? [...words.slice(0, -1), singular(words.at(-1))] : words;
  const before = parts.slice(0, lastWord).filter((part) => !DATA_PART.test(part)).flatMap(wordsOf);
  return { words: named, before };
}

/** The page's name: its heading when the heading says what the address says, else the address's words. */
export function pageName(route, heading) {
  const { words } = addressName(route);
  const said = wordsOf(heading);
  const sameWords = words.every((word) => said.includes(word) || said.includes(singular(word)) || said.some((one) => singular(one) === word));
  const text = String(heading ?? "").replace(/\s+/g, " ").trim();
  if (text && sameWords && said.length <= words.length + 2) return text.charAt(0).toUpperCase() + text.slice(1);
  return capitalized(words);
}

export const slugOf = (name) => wordsOf(name).join("-").slice(0, 48).replace(/-+$/, "") || "page";

/** The explored device sizes a page's own screens use, as `{ devices }`, or nothing when the page is desktop only. */
const devicesOfPage = (devices, screens) => {
  const used = Object.entries(devices ?? {}).filter(([device]) => screens.some((one) => one.device === device));
  return used.length > 0 ? { devices: Object.fromEntries(used) } : {};
};

/**
 * The explored pages, keyed, in the order the explorer met them: `Map<key, { route, byPresses, screens }>`. A page is its address
 * (`route`), as the web explorer records it. On a phone whose driver reads no route, the device explorer reaches some pages by
 * presses from an address and records every state of such a page at that address: each such page is a flow of its own, or, with
 * one state, one screen of the "pages" flow. Where several of those share an address, the one whose first state is reached by
 * the fewest presses is the page at the address and keys by it; each other one is a page of its own (`byPresses`), keyed by its
 * flow, or by its one screen, so it is never merged into the page at that address.
 */
function pageUnits(explored) {
  const units = [];
  for (const flow of explored.flows ?? []) {
    const screens = flow.screens ?? [];
    /* The "pages" flow holds pages of one state each, side by side. */
    const groups = flow.id === "pages" ? screens.map((one) => [one]) : [screens];
    for (const group of groups) {
      const byRoute = new Map();
      for (const screen of group) {
        const route = screen.route ?? "/";
        if (!byRoute.has(route)) byRoute.set(route, []);
        byRoute.get(route).push(screen);
      }
      for (const [route, list] of byRoute) units.push({ own: flow.id === "pages" ? `screen ${list[0].id}` : `flow ${flow.id}`, route, screens: list });
    }
  }
  const presses = (unit) => (unit.screens[0]?.steps ?? []).length;
  const fewest = new Map();
  for (const unit of units) fewest.set(unit.route, Math.min(fewest.get(unit.route) ?? Infinity, presses(unit)));
  const out = new Map();
  for (const unit of units) {
    const byPresses = unit.screens[0]?.stateKind === "page" && presses(unit) > fewest.get(unit.route);
    const key = byPresses ? unit.own : unit.route;
    if (!out.has(key)) out.set(key, { route: unit.route, byPresses, screens: [] });
    out.get(key).screens.push(...unit.screens);
  }
  return out;
}

/**
 * Explored pages to canvases. `explored` is the explorer's output (`{ generatedAt, appUrl, pages, kinds, flows }`); each state names
 * its page (`route`). Returns one entry per page, in the order the explorer met them:
 *   `{ slug, title, route, explored }`, `explored` in the explorer's own shape, so a page canvas's declaration reads it unchanged.
 * `taken` holds slugs that are not free (the Design System canvas, the explorer's own run file); `single` names the canvas
 * when the run explored exactly one page under a name the person gave.
 */
export function pageCanvases(explored, { taken = [], single = null } = {}) {
  /* A canvas named on a rerun that the explored pages already make, as one of a one-page app's places: that canvas, under its own
     slug and in its own place, as the whole run makes it. Naming it never moves the app's root onto its slug, which would give
     the place it names another one ("<slug>-2"). */
  if (single) {
    const whole = everyCanvas(explored, { taken: taken.filter((one) => one !== single), single: null });
    const named = whole.filter((one) => one.slug === single);
    if (whole.length > 1 && named.length === 1) return named;
  }
  return everyCanvas(explored, { taken, single });
}

function everyCanvas(explored, { taken, single }) {
  const byRoute = new Map();
  for (const [key, unit] of pageUnits(explored))
    for (const screen of unit.screens) {
      if (!byRoute.has(key)) byRoute.set(key, { route: unit.route, byPresses: unit.byPresses, screens: [], edges: [], pressed: false });
      byRoute.get(key).screens.push(screen);
    }
  for (const flow of explored.flows ?? [])
    for (const edge of flow.edges ?? []) {
      const from = [...byRoute.values()].find((page) => page.screens.some((one) => one.id === edge.from));
      if (!from || !from.screens.some((one) => one.id === edge.to)) continue;
      from.edges.push(edge);
      if (!String(edge.label ?? "").startsWith("When")) from.pressed = true;
    }
  /* One detail page per item (`/websites/<id>`, another id) is one template: the first one met stands for all of them. */
  const templateOf = (page) => (page.byPresses ? null : partsOf(page.route).map((part) => (DATA_PART.test(part) ? ":id" : part)).join("/"));
  const seenTemplates = new Set();
  const pages = [...byRoute.values()].filter((page) => {
    const template = templateOf(page);
    if (!template || !template.includes(":id")) return true;
    if (seenTemplates.has(template)) return false;
    seenTemplates.add(template);
    return true;
  });
  /* The page's first state is its page at rest: the one reached by no press. */
  const headingOf = (page) => (page.screens.find((one) => (one.steps ?? []).length === 0 && !one.network) ?? page.screens[0])?.label ?? "";
  /* A page reached by presses shares its address with the page it was reached from, so its own heading names it. */
  /* A one-page app is named after the app; a page on a hash route of that app is named after its route or heading, as a page on
     its own path is. */
  const apps = pages.map((page) => appOf(page.screens));
  /* A phone or tablet page at the app's start (`/`, any state the address sets up) has no words of its own in its address: the
     screen the app shows names it, as the explorer read it (its title, or its selected tab). */
  const deviceStart = (page) => partsOf(page.route).length === 0 && page.screens.length > 0 && page.screens.every((one) => one.device) && headingOf(page).trim();
  const own = pages.map((page, at) => (hashRouted(page.route) ? null : apps[at]) ?? ((page.byPresses || deviceStart(page)) && headingOf(page).trim() ? headingOf(page).trim() : pageName(page.route, headingOf(page))));
  /* Pages with one name each take the words before it in their address, one more word at a time, until they differ. */
  const names = [...own];
  for (const name of new Set(own)) {
    const twins = own.flatMap((other, index) => (other === name ? [index] : []));
    if (twins.length < 2) continue;
    /* Device pages at the app's start that show the same screen differ by the state their address sets up ("Records, signed in"). */
    if (twins.every((index) => deviceStart(pages[index]) && stateOfAddress(pages[index].route))) {
      for (const index of twins) names[index] = `${name}, ${stateOfAddress(pages[index].route)}`;
      if (new Set(twins.map((index) => names[index])).size === twins.length) continue;
    }
    const longest = Math.max(...twins.map((index) => addressName(pages[index].route).before.length));
    for (let words = 1; words <= longest; words += 1) {
      for (const index of twins) {
        const { before } = addressName(pages[index].route);
        names[index] = before.length > 0 ? `${capitalized(before.slice(-words))} ${name}` : name;
      }
      if (new Set(twins.map((index) => names[index])).size === twins.length) break;
    }
  }
  const used = new Set(taken);
  /* `order` is each canvas's place in the list of canvases: a one-page app's First run first, then its navigation in its order, its
     doors last (`onePage`); pages in the order the explorer met them. */
  const numbered = (canvases) => canvases.map((one, n) => ({ ...one, order: n }));
  return numbered(pages.flatMap((page, at) => {
    const title = names[at];
    /* A one-page app's canvas keeps the address its page had, so its comments and links stay where they are. */
    let slug = single && pages.length === 1 ? single : slugOf(apps[at] && !hashRouted(page.route) ? pageName(page.route, headingOf(page)) : title);
    if (!(single && pages.length === 1)) for (let n = 2, base = slug; used.has(slug); n += 1) slug = `${base}-${n}`;
    used.add(slug);
    if (apps[at]) return onePageCanvases(explored, page, { slug, title, app: apps[at], used });
    const found = sectionsOf(page.screens, title);
    const sets = found.sets;
    /* A section over the cap splits by state family (tool/section-cap.mjs); a split set's parts stay one set. */
    const sections = capSections(found.sections, page.screens.map((one) => familyOf(one.label)), page.screens.map((one) => one.device ?? "desktop"));
    for (const name of sections) if (!found.sections.includes(name) && sets.has(name.replace(/: (?:messages|errors)$/, ""))) sets.add(name);
    const size = new Map();
    for (const name of sections) size.set(name, (size.get(name) ?? 0) + 1);
    /* The page first, then each surface in its versions, the sets of the rest last. */
    const whole = (name) => name.replace(/: (?:messages|errors)$/, "");
    const rank = (name) => (whole(name) === title ? 0 : sets.has(name) ? 2 : 1);
    const order = page.screens.map((_, index) => index).sort((a, b) => rank(sections[a]) - rank(sections[b]) || a - b);
    const screens = order.map((index) => page.screens[index]).map((one, at) => [one, sections[order[at]]]).map(([one, section]) => {
      const { soloKind, stateKind, surface, ...rest } = one;
      /* A section of one screen stands alone on purpose: the page with nothing else, a set with one dialog. */
      return { ...rest, kind: section, ...(size.get(section) === 1 ? { soloKind: true } : {}) };
    });
    const whatBelongs = (id) =>
      whole(id) === title ? `${title} at rest, with its data, a choice made or another tab` : SET_BELONGS[whole(id)] ?? `${whole(id)} in each of its versions`;
    const kinds = [...new Set(screens.map((one) => one.kind))].map((id) => ({ id, whatBelongs: whatBelongs(id) }));
    const flow = {
      id: `page-${slug}`,
      title,
      note: page.byPresses ? `What the ${title} page shows and what pressing its controls opens` : `What ${page.route} shows and what pressing its controls opens`,
      screens,
      ...(page.pressed ? { edges: closingTaps(page.screens, page.edges) } : { edges: [], groupedOnly: true }),
    };
    return {
      slug,
      title,
      route: page.route,
      explored: {
        generatedAt: explored.generatedAt ?? null,
        appUrl: explored.appUrl ?? null,
        pages: [page.route],
        /* A page with tablet or phone screens keeps those devices' sizes, which its canvas lays them out at. */
        ...devicesOfPage(explored.devices, screens),
        kinds,
        flows: [flow],
      },
    };
  }));
}

/** A journey of the User Flows is split at its next branching press past this many states; a press leading to this few stays in it. */
const JOURNEY_MOST = 20;
const JOURNEY_FEW = 3;
const JOURNEY_ROWS = 7;

/**
 * A tap that closes what it was made on. The explorer records a tap on an open surface itself (a story turned card by card) as a
 * press named by the surface's own name ("Presses Review"), which no control on it says. Card to card the arrow keeps that label;
 * the tap after which the surface is gone reads "Close". A tap is told by the step that makes it: a press of that name on the
 * surface's own role, made right on the state the arrow leaves.
 */
export function closingTaps(screens, edges) {
  const byId = new Map(screens.map((one) => [one.id, one]));
  const taps = new Set(
    screens.flatMap((one) => {
      const last = (one.steps ?? []).at(-1);
      return last && ["dialog", "alertdialog"].includes(last.role) ? [`${one.device ?? ""}|${JSON.stringify((one.steps ?? []).slice(0, -1))}|${Object.values(last)[0]}`] : [];
    }),
  );
  return edges.map((edge) => {
    const from = byId.get(edge.from);
    const to = byId.get(edge.to);
    if (!from || !to || !SET_OF[from.stateKind] || SET_OF[to.stateKind]) return edge;
    const name = pressSaid(edge);
    const tap = name && name === String(from.surface ?? "").trim() && taps.has(`${from.device ?? ""}|${JSON.stringify(from.steps ?? [])}|${name}`);
    return tap ? { ...edge, label: "Close" } : edge;
  });
}

/** The fields the explorer records for grouping alone: the canvas reads the section (`kind`) and the name (`label`) made of them. */
const GROUPING_ONLY = ["soloKind", "stateKind", "surface", "appName", "tab", "frame", "firstRun", "group", "notice"];

/**
 * A one-page app's canvases: one per place its navigation leads (`onePage` canvases), its states in the sections `onePage` gives
 * them, in their order, each named by it. Screens that repeat one template with other data are shown once (`collapseTemplates`).
 * The page at rest's canvas keeps the run's address, so its comments and links stay where they are.
 */
function onePageCanvases(explored, rawPage, { slug, title, app, used }) {
  const returned = mergeReturns(rawPage.screens, rawPage.edges);
  const page = { ...rawPage, ...collapseTemplates(returned.screens, returned.edges) };
  const laid = onePage(page.screens, app, page.edges);
  const { labels, subjects, journeys, versions, edges: kept } = laid;
  /* A section over the cap splits by state family (tool/section-cap.mjs); each part ranks where the section did. */
  const sections = capSections(laid.sections, laid.families, page.screens.map((one) => one.device ?? "desktop"));
  const order = laid.order.flatMap((one) => {
    const parts = [...new Set(sections.filter((name, at) => laid.sections[at] === one.id && name !== one.id))];
    return [one, ...parts.map((id) => ({ ...one, id }))].filter((part) => sections.includes(part.id));
  });
  const drawn = closingTaps(page.screens, kept);
  const rank = new Map(order.map((one, at) => [one.id, at]));
  /* In a section, the versions of one thing side by side: a surface's states together (the first run's sheets), as first met. */
  const firstOf = new Map();
  sections.forEach((name, at) => {
    if (!firstOf.has(`${name}\n${subjects[at]}`)) firstOf.set(`${name}\n${subjects[at]}`, at);
  });
  const subjectAt = (at) => firstOf.get(`${sections[at]}\n${subjects[at]}`);
  /* In a section: the surface at rest first, then its other states, then messages, then errors. */
  const stateRank = (at) => (labels[at] === "Default" ? 0 : laid.families[at] === "messages" ? 2 : laid.families[at] === "errors" ? 3 : 1);
  const ownFirst = (at) => (/^(?:Default|Filled|Error|After|Card)\b/.test(labels[at]) || !labels[at].startsWith(subjects[at]) ? 0 : 1);
  const indexes = page.screens
    .map((_, at) => at)
    .sort((a, b) => rank.get(sections[a]) - rank.get(sections[b]) || ownFirst(a) - ownFirst(b) || subjectAt(a) - subjectAt(b) || stateRank(a) - stateRank(b) || a - b);
  /* Sections are counted per canvas: two canvases may each have a section of one name. */
  const sectionKey = (at) => `${laid.canvasOf[at]}\n${sections[at]}`;
  const size = new Map();
  sections.forEach((_, at) => size.set(sectionKey(at), (size.get(sectionKey(at)) ?? 0) + 1));
  const screenAt = (at) => {
    const rest = Object.fromEntries(Object.entries(page.screens[at]).filter(([key]) => !GROUPING_ONLY.includes(key)));
    /* A section of one screen stands alone on purpose: the desktop's one page, a set with one dialog. */
    return { ...rest, label: labels[at], kind: sections[at], ...(size.get(sectionKey(at)) === 1 ? { soloKind: true } : {}) };
  };
  /* Each frame's place in its section, in the order above, so Grouped Screens shows a section in that order (`stateRank`). */
  const placeIn = new Map();
  const screens = indexes.map((at) => {
    const place = placeIn.get(sections[at]) ?? 0;
    placeIn.set(sections[at], place + 1);
    return { ...screenAt(at), stateRank: place };
  });
  /* A page with no press is a set to compare, as any page's is. */
  if (!page.pressed)
    return [pageCanvas(explored, page, { slug, title, screens, kinds: order, flows: [{ id: `page-${slug}`, title, note: `What ${app} shows`, screens, edges: [], groupedOnly: true }] })];
  /*
   * One flow a journey (`onePage`), its screens in the order the sections show them. A press into a journey from a screen of another
   * one is drawn from that screen shown again at the journey's way in (`repeats`, in the flows only), so every press is an arrow of
   * the journey it leads into, and none is drawn twice.
   */
  const place = new Map(indexes.map((at, n) => [at, n]));
  const ofId = new Map(page.screens.map((one, at) => [one.id, at]));
  const journeyOf = new Map();
  journeys.forEach((journey, n) => journey.members.forEach((at) => journeyOf.set(page.screens[at].id, n)));
  const begins = new Set(journeys.flatMap((journey) => journey.begins));
  const firstRunAt = new Set(page.screens.filter((one) => one.firstRun).map((one) => one.id));
  /*
   * Where each recorded press is drawn. A press into where another journey begins is that journey's way in: drawn there, from the
   * screen it is made on shown again. Any other press is drawn in the journey it is made in, its result shown again there when that
   * belongs to another journey (each category's Save ends in its own journey, on the one Budget it leads to). The first run begins
   * at its own first screen: erasing leads into it from where the erase is made.
   */
  const placed = journeys.map(() => []);
  for (const edge of drawn) {
    const a = journeyOf.get(edge.from);
    const b = journeyOf.get(edge.to);
    if (a === undefined || b === undefined) continue;
    if (a === b) placed[a].push({ edge });
    else if (begins.has(edge.to) && !firstRunAt.has(edge.to)) placed[b].push({ edge, again: "from" });
    else placed[a].push({ edge, again: "to" });
  }
  /*
   * A key pressed again and again in one sheet (a code typed digit by digit) is one step: the run's first and last screens and one
   * arrow saying what was typed; a screen between, reached by the key and left by the key alone, is compared in Grouped Screens. The
   * last key may open another screen (a code's fourth digit moving on to confirm it): the run ends there, so a code reads as one
   * typed run however it ends.
   */
  const surfaceAt = (id) => page.screens[ofId.get(id)]?.surface ?? null;
  const keyEdge = (edge) => /^Presses \S$|^Presses \d{1,2}$/.test(String(edge.label ?? "").trim());
  const into = new Map();
  const outOf = new Map();
  for (const edge of drawn) {
    into.set(edge.to, [...(into.get(edge.to) ?? []), edge]);
    outOf.set(edge.from, [...(outOf.get(edge.from) ?? []), edge]);
  }
  const between = new Set(
    page.screens
      .filter((one) => {
        const ins = into.get(one.id) ?? [];
        const outs = outOf.get(one.id) ?? [];
        return ins.length === 1 && outs.length === 1 && keyEdge(ins[0]) && keyEdge(outs[0]) && journeyOf.get(ins[0].from) === journeyOf.get(one.id) && journeyOf.get(outs[0].to) === journeyOf.get(one.id) && surfaceAt(ins[0].from) === surfaceAt(one.id);
      })
      .map((one) => one.id),
  );
  const typedRuns = placed.map((list) =>
    list.flatMap(({ edge }) => {
      if (between.has(edge.from) || !between.has(edge.to)) return [];
      let last = edge.to;
      let keys = 1;
      while (between.has(last)) {
        last = outOf.get(last)[0].to;
        keys += 1;
      }
      return [{ edge: { from: edge.from, to: last, label: `Types ${keys} digits`, ...(edge.origin ? { origin: edge.origin } : {}) } }];
    }),
  );
  const slugs = new Set();
  const first = journeys.findIndex((journey) => !journey.alone);
  const flows = journeys.map((journey, n) => {
    let part = slugOf(journey.name);
    for (let k = 2, base = part; slugs.has(part); k += 1) part = `${base}-${k}`;
    slugs.add(part);
    const shownAgain = new Map();
    const again = (id) => {
      if (!shownAgain.has(id)) {
        const of = screenAt(ofId.get(id));
        const device = of.device ? `--${of.device}` : "";
        const { twin, soloKind, ...rest } = of;
        shownAgain.set(id, { ...rest, id: `${id.slice(0, id.length - device.length)}-in-${part}${device}`, repeats: id, flowOnly: true });
      }
      return shownAgain.get(id).id;
    };
    const edges = [
      ...placed[n].filter(({ edge }) => !between.has(edge.from) && !between.has(edge.to)),
      ...typedRuns[n],
    ].map(({ edge, again: which }) => (which === "from" ? { ...edge, from: again(edge.from) } : which === "to" ? { ...edge, to: again(edge.to) } : edge));
    const members = [...journey.members].filter((at) => !between.has(page.screens[at].id)).sort((a, b) => place.get(a) - place.get(b)).map((at) => screens[place.get(at)]);
    /* The page a phone-only app shows a desktop visitor is compared in Grouped Screens, never followed. */
    if (journey.alone) return { id: `page-${slug}-${part}`, title: journey.name, note: `${app} as this device first shows it`, screens: members, edges: [], groupedOnly: true };
    return {
      id: n === first ? `page-${slug}` : `page-${slug}-${part}`,
      title: journey.name,
      note: n === first ? `What ${app} shows at rest and what pressing its controls opens` : `${journey.name} in ${app}: where it starts and what each press opens`,
      screens: [...[...shownAgain.values()].filter((one) => edges.some((edge) => edge.from === one.id)), ...members, ...[...shownAgain.values()].filter((one) => !edges.some((edge) => edge.from === one.id))],
      edges,
      journey: true,
    };
  });
  const betweenAt = page.screens.map((one, at) => (between.has(one.id) ? at : -1)).filter((at) => at >= 0);
  if (betweenAt.length > 0) {
    const list = betweenAt.sort((a, b) => place.get(a) - place.get(b)).map((at) => screens[place.get(at)]);
    flows.push({ id: `page-${slug}-typed`, title: `${title}, keys typed`, note: "Screens between the first and last key of a code typed key by key", screens: list, edges: [], groupedOnly: true });
  }
  /* Versions of a page no press leads to (its loading, empty and failed data) are compared in Grouped Screens, not followed. */
  if (versions.length > 0) {
    const list = [...versions].sort((a, b) => place.get(a) - place.get(b)).map((at) => screens[place.get(at)]);
    flows.push({ id: `page-${slug}-versions`, title: `${title} versions`, note: `${title} with other data`, screens: list, edges: [], groupedOnly: true });
  }
  return splitCanvases(explored, page, { slug, app, used, laid, sections, order, screens, indexes, flows });
}

/**
 * A journey's frames in the order the User Flows diagram places them best: a frame that leads on to more frames first. The
 * diagram gives each column's frames their rows in the order the flow lists them, the first nearest the frame it is pressed from,
 * so a press that opens more screens takes the middle rows and its own branches have room around it, while a fan of single
 * screens fills the edges. Ties keep their order. Only the diagram reads this order: Grouped Screens orders a section by
 * `stateRank`.
 */
export function branchOrder(screens, edges) {
  const next = new Map();
  for (const edge of edges) next.set(edge.from, [...(next.get(edge.from) ?? []), edge.to]);
  const reach = (id) => {
    const seen = new Set([id]);
    for (const queue = [id]; queue.length > 0; ) for (const to of next.get(queue.shift()) ?? []) if (!seen.has(to)) seen.add(to) && queue.push(to);
    return seen.size - 1;
  };
  const size = new Map(screens.map((one) => [one.id, reach(one.id)]));
  return screens.map((one, at) => ({ one, at })).sort((a, b) => size.get(b.one.id) - size.get(a.one.id) || a.at - b.at).map(({ one }) => one);
}

/** Each journey's frames in `branchOrder`; sets to compare keep theirs. */
const diagramOrder = (flows) => flows.map((flow) => (flow.groupedOnly ? flow : { ...flow, screens: branchOrder(flow.screens, flow.edges) }));

/**
 * The one-page app's flows and sections, taken apart into one canvas per place (`laid.canvases`). A flow goes to the canvas its
 * journey starts in; a frame of another canvas in it is drawn as one boundary card per canvas it continues in, whose Open Canvas
 * goes there. A frame no flow of its own canvas holds is compared in that canvas's Grouped Screens.
 */
function splitCanvases(explored, page, { slug, app, used, laid, sections, order, screens, indexes, flows }) {
  const places = laid.canvases;
  /* Only one place: the app's one canvas, as before. */
  if (places.length <= 1) return [pageCanvas(explored, page, { slug, title: app, screens, kinds: order, flows: diagramOrder(flows) })];
  const slugOfPlace = new Map();
  for (const place of places) {
    let own = place.root ? slug : slugOf(place.title);
    for (let n = 2, base = own; used.has(own) && !place.root; n += 1) own = `${base}-${n}`;
    used.add(own);
    slugOfPlace.set(place.key, own);
  }
  const placeOfId = new Map(indexes.map((at) => [page.screens[at].id, laid.canvasOf[at]]));
  const titleOfPlace = new Map(places.map((place) => [place.key, place.title]));
  /* A flow's home is the canvas its journey starts in when frames of its own are there (shown again frames aside), else the
     canvas holding most of them. */
  const flowPlace = (flow) => {
    const counts = new Map();
    for (const one of flow.screens) {
      const place = placeOfId.get(one.repeats ?? one.id);
      if (place && !one.repeats) counts.set(place, (counts.get(place) ?? 0) + 1);
    }
    const start = laid.journeys.find((one) => one.name === flow.title)?.canvas;
    if (start && counts.has(start)) return start;
    return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? start ?? places[0].key;
  };
  const byPlace = new Map(places.map((place) => [place.key, []]));
  /* One name a journey in a canvas: a part named like a journey already there joins it, one boundary card a canvas. */
  const addFlow = (part, flow) => {
    const held = byPlace.get(part).find((one) => !one.groupedOnly && one.title === flow.title);
    if (!held) return byPlace.get(part).push(flow);
    const same = new Map();
    for (const one of flow.screens) {
      const card = one.explain && held.screens.find((other) => other.explainKind === one.explainKind && other.device === one.device);
      if (card) same.set(one.id, card.id);
      else if (!held.screens.some((other) => other.id === one.id)) held.screens.push(one);
    }
    for (const edge of flow.edges) {
      const moved = { ...edge, from: same.get(edge.from) ?? edge.from, to: same.get(edge.to) ?? edge.to };
      if (!held.edges.some((other) => other.from === moved.from && other.to === moved.to)) held.edges.push(moved);
    }
  };
  for (const flow of flows) {
    const home = flowPlace(flow);
    /* Grouped-only flows (versions, keys typed) split by where each frame belongs. */
    if (flow.groupedOnly) {
      for (const place of places) {
        const own = flow.screens.filter((one) => placeOfId.get(one.id) === place.key);
        if (own.length > 0) byPlace.get(place.key).push({ ...flow, id: place.key === home ? flow.id : `${flow.id}-${slugOfPlace.get(place.key)}`, screens: own });
      }
      continue;
    }
    /*
     * A journey that crosses canvases is drawn in each canvas holding frames of its own: there it keeps those frames, and the
     * frames of each other canvas become one boundary card for that canvas. The part in its home canvas keeps the journey's
     * name; a part in another canvas is named by that canvas and the journey it continues ("History, from Rent"). A part with
     * no frame of its own is no journey: the parts it connects to already draw the way across.
     */
    const parts = [home, ...places.map((place) => place.key).filter((key) => key !== home)];
    for (const part of parts) {
      const swap = new Map();
      const boundaries = new Map();
      for (const one of flow.screens) {
        const place = placeOfId.get(one.repeats ?? one.id);
        if (!place || place === part) continue;
        if (!boundaries.has(place)) {
          const target = slugOfPlace.get(place);
          const name = titleOfPlace.get(place);
          boundaries.set(place, {
            id: `${flow.id}${part === home ? "" : `-${slugOfPlace.get(part)}`}-to-${target}${one.device ? `--${one.device}` : ""}`,
            label: name,
            note: `Carries on in the ${name} canvas`,
            explain: `This step carries on in the ${name} canvas`,
            explainKind: `canvas:${target}`,
            ...(one.device ? { device: one.device } : {}),
          });
        }
        swap.set(one.id, boundaries.get(place).id);
      }
      const kept = flow.screens.filter((one) => !swap.has(one.id));
      if (!kept.some((one) => !one.repeats)) continue;
      const edges = flow.edges
        .map((edge) => ({ ...edge, from: swap.get(edge.from) ?? edge.from, to: swap.get(edge.to) ?? edge.to }))
        .filter((edge, at, all) => edge.from !== edge.to && all.findIndex((other) => other.from === edge.from && other.to === edge.to) === at);
      const named = part === home ? {} : { id: `${flow.id}-${slugOfPlace.get(part)}`, title: `${titleOfPlace.get(part)}, from ${flow.title}` };
      addFlow(part, { ...flow, ...named, screens: [...kept, ...boundaries.values()], edges });
    }
  }
  /* A canvas's flows in the order their frames show in its sections, so each section starts with its surface at rest. */
  const shownAt = new Map(screens.map((one, at) => [one.id, at]));
  const firstShown = (flow) => Math.min(...flow.screens.filter((one) => !one.repeats && !one.explain).map((one) => shownAt.get(one.id) ?? Infinity));
  return places.map((place, n) => {
    const own = screens.filter((one) => placeOfId.get(one.id) === place.key);
    const placeFlows = byPlace.get(place.key).sort((a, b) => Number(Boolean(a.groupedOnly)) - Number(Boolean(b.groupedOnly)) || firstShown(a) - firstShown(b));
    const shown = new Set(placeFlows.flatMap((flow) => flow.screens.map((one) => one.id)));
    const left = own.filter((one) => !shown.has(one.id));
    const placeSlug = slugOfPlace.get(place.key);
    if (left.length > 0) placeFlows.push({ id: `page-${placeSlug}-other`, title: `${place.title}, other states`, note: `${place.title} states no journey of this canvas reaches`, screens: left, edges: [], groupedOnly: true });
    /* The first flow of each canvas carries the canvas's own flow id. */
    const first = placeFlows.findIndex((flow) => !flow.groupedOnly);
    if (first >= 0) {
      const id = `page-${placeSlug}`;
      const holder = placeFlows.findIndex((flow, at) => at !== first && flow.id === id);
      if (holder >= 0) placeFlows[holder] = { ...placeFlows[holder], id: placeFlows[first].id };
      placeFlows[first] = { ...placeFlows[first], id };
    }
    const kinds = order.filter((one) => one.canvas === place.key && own.some((screen) => screen.kind === one.id)).map(({ canvas, ...one }) => one);
    return { ...pageCanvas(explored, page, { slug: placeSlug, title: place.title, screens: own, kinds, flows: diagramOrder(placeFlows) }), order: n };
  });
}

/* ------------------------------------------------------------------ one template, other data */

/** A surface's lines with their numbers masked: what two instances of one template share. */
const maskedLines = (one) => new Set((one.expect ?? []).map((line) => plain(line).replace(/\d+([.,]\d+)*/g, "#")).filter(Boolean));
/** A surface's layout, line by line: an amount, a number or words, whatever the words say. */
const shapeOf = (one) => (one.expect ?? []).map((line) => (MONEY.test(line) || AMOUNT_LINE.test(plain(line)) ? "amount" : /^[\d\s.,%+−-]+$/.test(plain(line)) ? "number" : "words")).join(" ");
const overlap = (a, b) => {
  const union = new Set([...a, ...b]).size;
  return union === 0 ? 1 : [...a].filter((line) => b.has(line)).length / union;
};
/** Data in a name: a date, a number. */
const unData = (text) => plain(text).toLowerCase().replace(DATE_PHRASE, "#date").replace(/\d+([.,]\d+)*/g, "#");
/** Two names of one pattern: the same words but one (a month, an item's name, a period), dates and numbers aside. */
const titlePattern = (a, b) => {
  const x = words(unData(a));
  const y = words(unData(b));
  return x.length === y.length && x.filter((word, at) => word !== y[at]).length <= 1 && (x.length > 1 || x[0] === y[0]);
};
/** How much two instances must share, line by line, to be one template. */
const SAME_TEMPLATE = 0.6;

/**
 * Screens that are one template filled with other data (a recap per month, a detail sheet per row, one row selected after
 * another) are shown once. An instance is a surface opened from a page or another surface, or a page state a row's press made,
 * with every state reached through it. Two instances are one template when they open from the same place on one device as one
 * kind of state, by presses on one list's rows or under names of one pattern, and share their layout: most of their lines alike
 * with numbers masked, or, under one title, the same lines of the same kinds (words, amounts, numbers). The first one met stays;
 * another one stays where it shows something the kept one does not: a different layout, or nothing in it while the kept one has
 * data. The structure decides, never the words a title holds.
 */
export function collapseTemplates(screens, edges = []) {
  const key = (one, steps) => `${one.device ?? "desktop"}|${JSON.stringify(steps)}`;
  const bySteps = new Map(screens.map((one) => [key(one, one.steps ?? []), one]));
  const parentOf = (one) => {
    const steps = one.steps ?? [];
    for (let n = steps.length - 1; n >= 0; n -= 1) {
      const hit = bySteps.get(key(one, steps.slice(0, n)));
      if (hit && hit !== one) return hit;
    }
    return null;
  };
  const surfaced = (one) => Boolean(SET_OF[one?.stateKind]);
  const placeOf = (one) => (one ? `${one.tab ?? ""}|${surfaced(one) ? plain(one.surface) : "page"}` : "");
  const openers = screens.filter((one) => {
    if (one.network || (one.steps ?? []).length === 0) return false;
    const parent = parentOf(one);
    if (!surfaced(one)) return Boolean(parent && !surfaced(parent) && one.stateKind === parent.stateKind && one.tab && one.tab === parent.tab);
    return !(parent && surfaced(parent) && plain(parent.surface) === plain(one.surface));
  });
  const zero = (one) => {
    const amounts = (one.expect ?? []).join(" ").match(/\d+(?:[.,]\d+)*/g) ?? [];
    return amounts.length > 0 && amounts.every((number) => Number(number.replace(/,/g, "")) === 0);
  };
  /* Rows of one list: the press that opened each was made on one list's rows, by place. */
  const sameList = (a, b) => {
    const [x, y] = [cssOf(a), cssOf(b)];
    return Boolean(x && y && listOf(x) === listOf(y) && x !== y);
  };
  const named = (one) => (surfaced(one) ? one.surface : pressNamed(one));
  const alike = (a, b) => {
    const [x, y] = [maskedLines(a), maskedLines(b)];
    if (overlap(x, y) >= SAME_TEMPLATE && [...x].filter((line) => y.has(line)).length >= 2) return true;
    return surfaced(a) && plain(a.surface) === plain(b.surface) && (a.expect ?? []).length > 0 && shapeOf(a) === shapeOf(b);
  };
  const kept = new Map();
  const dropped = [];
  for (const one of openers) {
    const parent = parentOf(one);
    const group = `${one.device ?? "desktop"}|${one.stateKind}|${surfaced(one) ? placeOf(parent) : parent.id}`;
    const reps = kept.get(group) ?? [];
    /* One feature by its door: the same surface opened by doors whose names differ by their data alone ("July wrapped", "Q3 wrapped"). */
    const doorOf = (state) => dataOut(plain(pressNamed(state)).split(/\s*[,;·]\s*/)[0]);
    const sameDoor = (rep) => surfaced(one) && plain(rep.surface) === plain(one.surface) && Boolean(doorOf(rep)) && doorOf(rep) === doorOf(one);
    const same = reps.find((rep) => (((sameList(rep, one) || titlePattern(named(rep), named(one))) && alike(rep, one)) || sameDoor(rep)) && zero(rep) === zero(one));
    if (same) dropped.push([one, same]);
    else kept.set(group, [...reps, one]);
  }
  if (dropped.length === 0) return { screens, edges };
  const prefixOf = (one, of) => (one.device ?? "desktop") === (of.device ?? "desktop") && JSON.stringify((one.steps ?? []).slice(0, (of.steps ?? []).length)) === JSON.stringify(of.steps ?? []) && (one.steps ?? []).length >= (of.steps ?? []).length;
  const within = (of) => screens.filter((one) => prefixOf(one, of));
  /* A card's heading with its data out ("A few things about July" and "about Jul – Sept" are one heading). */
  const headOf = (one) => dataOut((one.expect ?? []).find((line) => worded(line) && !MONEY.test(line)) ?? "");
  /* One state of the template: the same kind of state under one title, laid out alike. */
  const sameState = (a, b, [rep, one]) =>
    a.stateKind === b.stateKind &&
    (plain(a.surface ?? "") === plain(b.surface ?? "") || titlePattern(a.surface ?? "", b.surface ?? "") || (plain(a.surface ?? "") === plain(rep.surface ?? "") && plain(b.surface ?? "") === plain(one.surface ?? ""))) &&
    (overlap(maskedLines(a), maskedLines(b)) >= SAME_TEMPLATE || shapeOf(a) === shapeOf(b) || (Boolean(headOf(a)) && headOf(a) === headOf(b)));
  const gone = new Set();
  /* What a state's own controls lead to, one press deeper and not a tap on the surface (a card's Raise and Keep): by the press's
     name, data out. */
  const childOf = new Map();
  for (const one of screens) {
    const steps = one.steps ?? [];
    if (steps.length === 0 || tapped(one)) continue;
    const parent = bySteps.get(key(one, steps.slice(0, -1)));
    if (!parent || parent === one) continue;
    if (!childOf.has(parent.id)) childOf.set(parent.id, new Set());
    childOf.get(parent.id).add(dataOut(plain(pressNamed(one))));
  }
  const buttonsOf = (one) => [...(childOf.get(one.id) ?? [])].sort().join("\n");
  /* In a story, a card on the way to one the kept story never showed, that the kept one shows too (its first card), is drawn as the
     kept one's: its presses lead there, and it is not shown twice. Never a card whose own controls lead elsewhere than the kept
     one's (a card with Raise and Keep drawn as a card with none): it stays itself, so each press is drawn from the card that holds it. */
  const reused = new Map();
  for (const [one, rep] of dropped) {
    const shown = within(rep);
    const mine = within(one);
    /* A state the kept instance never showed stays, with the states on its way; the rest goes. The page a story's last tap closes
       back to is no state of the story: it is the page again, never a reason to keep that story. */
    const closedBack = (other) => mine.some((step) => !surfaced(step) && tapped(step) && prefixOf(other, step));
    const story = mine.some(tapped);
    /* A story's first card is the kept story's first card, whatever its period says. */
    const fresh = mine.filter((other) => !(story && other === one) && !(surfaced(one) && !surfaced(other) && closedBack(other)) && !shown.some((state) => sameState(state, other, [rep, one])));
    const needed = new Set(fresh.flatMap((other) => mine.filter((step) => prefixOf(other, step))).map((other) => other.id));
    for (const other of mine) {
      if (!needed.has(other.id)) gone.add(other.id);
      else if (!fresh.includes(other) && story) {
        const twin = other === one ? rep : shown.find((state) => sameState(state, other, [rep, one]));
        if (twin && buttonsOf(twin) === buttonsOf(other)) reused.set(other.id, twin.id);
      }
    }
  }
  const final = (id) => reused.get(id) ?? id;
  const drawnEdges = edges
    .filter((edge) => !gone.has(edge.from) && !gone.has(edge.to))
    .map((edge) => ({ ...edge, from: final(edge.from), to: final(edge.to) }))
    .filter((edge, at, all) => edge.from !== edge.to && all.findIndex((other) => other.from === edge.from && other.to === edge.to) === at);
  return { screens: screens.filter((one) => !gone.has(one.id) && !reused.has(one.id)), edges: drawnEdges, collapsed: dropped.length };
}

/**
 * A page a press left behind is no state of its own unless it shows something to name. A page state reached by a press made in a
 * sheet, dialog or story (its Save, its Close, its last card), or a tab pressed after one, differs from the page it went back to by
 * its data alone, or by a mark moved (a story now watched): it is that page, and every press into it leads there. One that shows a
 * notice (`notice`, the explorer's record of a toast or banner) stays, named by the notice.
 */
/** A control that only puts a surface away: what it leaves is the page it came from. */
const DISMISS = /^(?:close|done|cancel|back|dismiss|not now|later|maybe later|skip|ok|okay|got it|no thanks)$/i;
export function mergeReturns(screens, edges = []) {
  const key = (one, steps) => `${one.device ?? "desktop"}|${JSON.stringify(steps)}`;
  const bySteps = new Map(screens.map((one) => [key(one, one.steps ?? []), one]));
  const parentOf = (one) => {
    const steps = one.steps ?? [];
    for (let n = steps.length - 1; n >= 0; n -= 1) {
      const hit = bySteps.get(key(one, steps.slice(0, n)));
      if (hit && hit !== one) return hit;
    }
    return null;
  };
  const surfaced = (one) => Boolean(SET_OF[one?.stateKind]);
  const into = new Map();
  for (const one of screens) {
    /* Something passing over it (a toast's timer) is a message it shows, even where an older record kept no words for it. */
    if (one.notice || one.fleeting || one.network || (one.steps ?? []).length === 0) continue;
    const parent = parentOf(one);
    if (!parent) continue;
    let target = null;
    if (surfaced(one)) continue;
    if (surfaced(parent)) {
      for (let at = parent; at && !target; at = parentOf(at)) if (!surfaced(at)) target = at;
    } else if ((one.steps ?? []).at(-1)?.role === "tab") {
      const ancestors = [];
      for (let at = parent; at; at = parentOf(at)) ancestors.push(at);
      if (ancestors.some(surfaced)) {
        const last = (one.steps ?? []).at(-1);
        const rest = screens.filter((other) => !surfaced(other) && other.tab === one.tab && (other.device ?? "desktop") === (one.device ?? "desktop")).sort((a, b) => (a.steps ?? []).length - (b.steps ?? []).length)[0];
        target = bySteps.get(key(one, [last])) ?? rest ?? null;
      }
    }
    /* Only back onto the same page: a press in a sheet that opens another tab (a category's History) leads somewhere new. */
    /* It must read as that page does (most of its lines alike, numbers aside), and never across the first run's own pages. */
    /* The last tap of a story only closes it: nothing on the page can have changed but the story's own mark. */
    const reads = target && (tapped(one) || DISMISS.test(plain(pressNamed(one))) || overlap(maskedLines(one), maskedLines(target)) >= SAME_TEMPLATE);
    if (target && target !== one && reads && !one.firstRun && !target.firstRun && (target.tab ?? null) === (one.tab ?? null)) into.set(one.id, target.id);
  }
  if (into.size === 0) return { screens, edges };
  const final = (id) => {
    for (let n = 0; into.has(id) && n < 20; n += 1) id = into.get(id);
    return id;
  };
  /* A press back onto a place already shown draws no arrow, as the explorer records none for a press back to where it came from. */
  const moved = edges
    .filter((edge) => !into.has(edge.to))
    .map((edge) => ({ ...edge, from: final(edge.from), to: final(edge.to) }))
    .filter((edge, at, all) => edge.from !== edge.to && all.findIndex((other) => other.from === edge.from && other.to === edge.to) === at);
  return { screens: screens.filter((one) => !into.has(one.id)), edges: moved, merged: into.size };
}

/** A page's canvas in the explorer's own shape, as `pageCanvases` returns it. */
function pageCanvas(explored, page, { slug, title, screens, kinds, flows }) {
  return {
    slug,
    title,
    route: page.route,
    explored: {
      generatedAt: explored.generatedAt ?? null,
      appUrl: explored.appUrl ?? null,
      pages: [page.route],
      ...devicesOfPage(explored.devices, screens),
      kinds,
      flows,
    },
  };
}
