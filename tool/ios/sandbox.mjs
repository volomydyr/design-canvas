/**
 * design-canvas: an iPhone app's local data, copied aside before a run and put back after any frame that pressed something, so a
 * press on Delete never changes the next frame and the explorer can press freely. The person's own sign-in, made once in the
 * canvas's simulator, lives on in the copy.
 *
 *   snapshotData({ root, device, appId })   the app stopped, its data container and app group containers copied
 *   restoreData({ root, device, appId })    the app stopped, each container emptied and filled from the copy, its preferences
 *                                           handed to the phone's preferences service again
 *   hasSnapshot({ root, udid, appId })      whether a copy exists for this app on this phone
 *
 * The copy lives in the project (`design-canvas/.build/ios/sandbox/<udid>/<bundle id>/`), never in a system temp folder, so it
 * survives a restart and every run of the canvas uses the same one. The keychain is the phone's, not the app's container, so a
 * signed-in session stays on the phone either way.
 *
 * Preferences: the phone's preferences service keeps its own copy of an app's UserDefaults, writes it to disk when it likes and
 * writes it back over a replaced file. So the snapshot takes each domain from the service (`defaults export` on the phone, the
 * app's own domain included even before its file exists), and the restore hands each one back (`defaults import`) after the
 * files are put back, deleting a domain the run created. A domain is named by its file in the app's container (the path without
 * `.plist`): `defaults` on the phone runs outside the app, where a bare name means the phone's own preferences.
 *
 * Nothing is deleted outside a path simctl names as the app's data or group container, and only when that path has the shape
 * of one.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

const DATA_SHAPE = /\/Containers\/Data\/Application\/[0-9A-F-]{36}\/?$/i;
const GROUP_SHAPE = /\/Containers\/Shared\/AppGroup\/[0-9A-F-]{36}\/?$/i;

export function sandboxPaths(root, udid, appId) {
  const dir = path.join(root, "design-canvas", ".build", "ios", "sandbox", udid, appId);
  return { dir, data: path.join(dir, "data"), groups: path.join(dir, "groups"), meta: path.join(dir, "meta.json") };
}

export function hasSnapshot({ root, udid, appId }) {
  return existsSync(sandboxPaths(root, udid, appId).meta);
}

/** The app's containers on the phone: `{ ok, data, groups: [{ id, dir }] }`. */
async function containersOf(device, appId) {
  const data = await device.on(["get_app_container"], [appId, "data"], { timeout: 30_000 });
  if (!data.ok) return { ok: false, why: `${appId} has no data container on this phone (is it installed?): ${data.why}` };
  const dir = data.stdout.trim();
  if (!DATA_SHAPE.test(dir)) return { ok: false, why: `${dir} is not an app data container: nothing was touched` };
  const listed = await device.on(["get_app_container"], [appId, "groups"], { timeout: 30_000 });
  const groups = (listed.ok ? listed.stdout : "")
    .split("\n")
    .map((line) => line.trim().split(/\t+|\s{2,}/))
    .filter((parts) => parts.length >= 2 && GROUP_SHAPE.test(parts.at(-1)))
    .map((parts) => ({ id: parts[0], dir: parts.at(-1) }));
  return { ok: true, data: dir, groups };
}

/** A preferences domain as `defaults` on the phone must name it: its file in the container, without `.plist`. */
const domainAt = (container, domain) => path.join(container, "Library", "Preferences", domain);

const domainsIn = (dir) => {
  const prefs = path.join(dir, "Library", "Preferences");
  return existsSync(prefs) ? readdirSync(prefs).filter((name) => name.endsWith(".plist")).map((name) => name.slice(0, -".plist".length)) : [];
};

/** A container emptied and filled from its copy; links kept as links. */
function refill(container, copy) {
  for (const entry of readdirSync(container)) rmSync(path.join(container, entry), { recursive: true, force: true });
  if (existsSync(copy)) cpSync(copy, container, { recursive: true, verbatimSymlinks: true });
}

/** Copies the app's data aside, replacing an earlier copy. `{ ok, dir, containers, why? }`. */
export async function snapshotData({ root, device, appId }) {
  if (!appId) return { ok: false, why: 'the data snapshot needs the app\'s bundle id ("simulator": { "bundleId": "<app id>" })' };
  const phone = await device.target();
  if (!phone.ok) return phone;
  await device.terminate(appId);
  const found = await containersOf(device, appId);
  if (!found.ok) return found;
  const paths = sandboxPaths(root, phone.id, appId);
  rmSync(paths.dir, { recursive: true, force: true });
  mkdirSync(paths.dir, { recursive: true });
  cpSync(found.data, paths.data, { recursive: true, verbatimSymlinks: true });
  for (const group of found.groups) cpSync(group.dir, path.join(paths.groups, group.id), { recursive: true, verbatimSymlinks: true });
  const prefs = path.join(paths.data, "Library", "Preferences");
  mkdirSync(prefs, { recursive: true });
  for (const domain of new Set([appId, ...domainsIn(found.data)])) {
    const file = path.join(prefs, `${domain}.plist`);
    const exported = await device.on(["spawn"], ["defaults", "export", domainAt(found.data, domain), file], { timeout: 30_000 });
    /* A domain the app never wrote has nothing to export: the snapshot then has none, and a restore deletes one made later. */
    if (!exported.ok && domain === appId && !domainsIn(found.data).includes(domain)) rmSync(file, { force: true });
  }
  const containers = [{ kind: "data", source: found.data }, ...found.groups.map((group) => ({ kind: `group:${group.id}`, source: group.dir }))];
  writeFileSync(paths.meta, `${JSON.stringify({ takenAt: new Date().toISOString(), appId, udid: phone.id, containers }, null, 2)}\n`);
  return { ok: true, dir: paths.dir, containers };
}

/** Puts the copy back whole. `{ ok, why? }`. */
export async function restoreData({ root, device, appId }) {
  if (!appId) return { ok: false, why: 'restoring the app\'s data needs its bundle id ("simulator": { "bundleId": "<app id>" })' };
  const phone = await device.target();
  if (!phone.ok) return phone;
  const paths = sandboxPaths(root, phone.id, appId);
  if (!existsSync(paths.meta)) return { ok: false, why: `there is no snapshot of ${appId} on this phone to put back` };
  await device.terminate(appId);
  const found = await containersOf(device, appId);
  if (!found.ok) return found;
  const before = new Set(domainsIn(found.data));
  refill(found.data, paths.data);
  for (const group of found.groups) refill(group.dir, path.join(paths.groups, group.id));
  const kept = domainsIn(paths.data);
  for (const domain of before) {
    if (kept.includes(domain)) continue;
    await device.on(["spawn"], ["defaults", "delete", domainAt(found.data, domain)], { timeout: 30_000 });
  }
  for (const domain of kept) {
    const told = await device.on(["spawn"], ["defaults", "import", domainAt(found.data, domain), path.join(paths.data, "Library", "Preferences", `${domain}.plist`)], { timeout: 30_000 });
    if (!told.ok) return { ok: false, why: `the app's preferences (${domain}) could not be handed back to the phone: ${told.why}` };
  }
  return { ok: true };
}
