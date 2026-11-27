/**
 * How the canvases home page orders the project's canvases, worked out on every load from the canvases themselves, so it
 * needs no upkeep as canvases are added: a page canvas belongs to the product area its page's address starts with.
 *
 * A few canvases are one plain grid. From `HEADINGS_FROM` canvases the areas get headings; an area holding one canvas gets
 * no heading of its own and joins `OTHER`; an area larger than `SPLIT_OVER` splits one level deeper when that gives at least
 * two parts of two or more. Everything is sorted by name, so a new canvas takes its place without moving the others.
 */

import { byCanvasOrder } from "./types";

export const HEADINGS_FROM = 9;
export const SPLIT_OVER = 12;
export const CHIPS_OVER = 5;
export const OTHER = "Other pages";

export type HomeCanvas = { slug: string; title: string; address: string | null };
export type HomeCard = HomeCanvas & { name: string };
export type HomeGroup = { area: string | null; cards: HomeCard[] };

/** A part of an address that names one record rather than a place: a number, a uuid, a long hash, a route's [param]. */
const RECORD = /^(?:\d+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{16,}|\[[^\]]+\]|:[^/]+)$/i;

/** The place parts of an address, without its query, hash and record ids. */
export function placeOf(address: string | null): string[] {
  if (!address) return [];
  const path = address.split(/[?#]/)[0] ?? "";
  return path
    .split("/")
    .filter(Boolean)
    .filter((part) => !RECORD.test(part))
    .map((part) => decodeURIComponent(part).toLowerCase());
}

/** A place part as a heading: "api-keys" reads "Api keys", the first letter up. */
export function areaName(part: string): string {
  const words = part.replace(/[-_]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const byName = (a: { title: string }, b: { title: string }) =>
  a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: "base" });

/** The card's name under its heading: the heading's words at the start of the title are not said twice. */
export function nameUnder(title: string, area: string | null): string {
  if (!area) return title;
  const words = area.split(/\s*·\s*|\s+/).filter(Boolean);
  let rest = title.trim();
  for (const word of words) {
    const at = rest.toLowerCase().startsWith(`${word.toLowerCase()} `) ? word.length + 1 : -1;
    if (at < 0) break;
    rest = rest.slice(at).trimStart();
  }
  return rest.length > 0 && rest !== title.trim() ? rest.charAt(0).toUpperCase() + rest.slice(1) : title;
}

export function homeGroups(canvases: HomeCanvas[]): HomeGroup[] {
  const sorted = [...canvases].sort(byName);
  if (sorted.length < HEADINGS_FROM) return sorted.length ? [{ area: null, cards: sorted.map((one) => ({ ...one, name: one.title })) }] : [];
  const buckets = new Map<string, HomeCanvas[]>();
  const other: HomeCanvas[] = [];
  for (const one of sorted) {
    const first = placeOf(one.address)[0];
    if (!first) other.push(one);
    else buckets.set(first, [...(buckets.get(first) ?? []), one]);
  }
  const groups: HomeGroup[] = [];
  for (const [first, members] of buckets) {
    if (members.length < 2) {
      other.push(...members);
      continue;
    }
    const area = areaName(first);
    if (members.length > SPLIT_OVER) {
      const deeper = new Map<string, HomeCanvas[]>();
      for (const one of members) {
        const second = placeOf(one.address)[1] ?? "";
        deeper.set(second, [...(deeper.get(second) ?? []), one]);
      }
      const parts = [...deeper.entries()].filter(([second, list]) => second && list.length >= 2);
      if (parts.length >= 2) {
        const kept = new Set(parts.flatMap(([, list]) => list.map((one) => one.slug)));
        const rest = members.filter((one) => !kept.has(one.slug));
        if (rest.length) groups.push({ area, cards: rest.map((one) => ({ ...one, name: nameUnder(one.title, area) })) });
        for (const [second, list] of parts) {
          const sub = `${area} · ${areaName(second)}`;
          groups.push({ area: sub, cards: list.map((one) => ({ ...one, name: nameUnder(one.title, sub) })) });
        }
        continue;
      }
    }
    groups.push({ area, cards: members.map((one) => ({ ...one, name: nameUnder(one.title, area) })) });
  }
  groups.sort((a, b) => (a.area ?? "").localeCompare(b.area ?? "", undefined, { sensitivity: "base" }));
  if (other.length) groups.push({ area: OTHER, cards: other.sort(byName).map((one) => ({ ...one, name: one.title })) });
  return groups;
}

/**
 * The home page's groups in the project's one canvas order (`byCanvasOrder`, the canvas switcher's too): the canvases with an
 * `order` first, under no heading, then the rest as `homeGroups` sorts and groups them (A to Z, into areas once there are many).
 */
export function listedGroups(pages: Array<{ slug: string; title: string; address: string | null; order?: number }>): HomeGroup[] {
  const ordered = pages.filter((one) => typeof one.order === "number" && Number.isFinite(one.order)).sort(byCanvasOrder);
  const rest = homeGroups(pages.filter((one) => !ordered.includes(one)));
  if (ordered.length === 0) return rest;
  const cards = ordered.map((one) => ({ slug: one.slug, title: one.title, address: one.address, name: one.title }));
  if (rest[0]?.area === null) return [{ area: null, cards: [...cards, ...rest[0].cards] }, ...rest.slice(1)];
  return [{ area: null, cards }, ...rest];
}
