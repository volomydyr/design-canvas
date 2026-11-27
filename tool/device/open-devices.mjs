/**
 * The device Open pass across every phone a canvas was photographed on. Each manifest entry records the device its picture was
 * taken on (`device`, the simulator's or emulator's name); a frame is proved on that device, since another phone is another
 * size and often another state. The devices are taken in turn, one at a time, and their passes combined. A device that is not
 * booted, or that the app does not answer on, is named once with the frames waiting for it and the command that proves them:
 * those frames wait, neither failed nor passed.
 *
 *   openOnDevices({ screens, shotOf, layer, wanted, only, prove, release, command }) -> { clean, byId, failed, waiting, waitingIds, notes }
 *
 * `layer` is the settings' device layer (`list()`, `pick()`); `wanted` the settings' device (a UDID, an AVD name or "booted");
 * `only` the check's `--device`, when given; `prove(id, screens)` runs one device's pass and returns `deviceOpenPass`'s
 * `{ clean, byId, failed }`; `release(id)` stops the app on a device (each running copy takes the canvas's connection from the
 * other, so before a device's pass the app is stopped on the other devices of the run); `command(id)` is the check's command
 * line for that one device.
 */

/** Frames by the device whose picture they hold: `{ groups: [{ id, name, screens }], waiting: [line] }`. */
export async function devicePlan({ screens, shotOf, layer, wanted = null, only = null, command }) {
  const listed = typeof layer?.list === "function" ? await layer.list().catch(() => null) : null;
  /* No list to read: every frame on the settings' phone, as before. */
  if (!listed?.ok) return { groups: [{ id: only ?? wanted ?? null, name: null, screens }], waiting: [] };
  const devices = listed.devices ?? [];
  const home = typeof layer.pick === "function" ? await layer.pick(only ?? wanted ?? undefined, { firstBooted: true }).catch(() => null) : null;
  const homeDevice = home?.ok ? home.device : null;
  const byKey = new Map();
  const add = (key, entry, screen) => {
    if (!byKey.has(key)) byKey.set(key, { ...entry, screens: [] });
    byKey.get(key).screens.push(screen);
  };
  for (const screen of screens) {
    const name = shotOf.get(screen.id)?.device ?? null;
    /* A frame that records no device, or the settings' own, is the settings' phone's: its pass always runs, so a phone that is
       off fails a one-device canvas as before, and makes its frames wait beside other devices. */
    if (!name || (homeDevice && (name === homeDevice.name || name === homeDevice.id))) {
      add(homeDevice?.id ?? "home", { id: homeDevice?.id ?? only ?? wanted ?? null, name: homeDevice?.name ?? name, booted: true }, screen);
      continue;
    }
    const named = devices.filter((one) => one.name === name || one.id === name || (one.avd && one.avd === name));
    const booted = named.filter((one) => one.booted);
    const one = booted[0] ?? named[0] ?? null;
    add(one?.id ?? `missing:${name}`, { id: one?.id ?? null, name, booted: Boolean(booted[0]), missing: !one }, screen);
  }
  const groups = [];
  const waiting = [];
  const waitingIds = [];
  const kind = layer?.constructor?.name === "AndroidEmulator" ? "emulator" : "simulator";
  for (const group of byKey.values()) {
    const ids = group.screens.map((screen) => screen.id).join(", ");
    const count = `${group.screens.length} frame(s) photographed on ${group.name ?? "the settings' phone"}`;
    if (group.missing) waiting.push(`open: ${count} wait: no ${kind} of that name is on this machine (${ids})`);
    else if (only && group.id !== only && group.name !== only) waiting.push(`open: ${count} wait for the check on it, which proves them with ${command(group.id)} (${ids})`);
    else if (!group.booted) waiting.push(`open: ${count} wait: that ${kind} is not running. Start it and the app on it, then prove them with ${command(group.id)} (${ids})`);
    else groups.push(group);
    if (!groups.includes(group)) waitingIds.push(...group.screens.map((screen) => screen.id));
  }
  return { groups, waiting, waitingIds };
}

export async function openOnDevices({ screens, shotOf, layer, wanted = null, only = null, prove, release = null, command }) {
  const { groups, waiting, waitingIds } = await devicePlan({ screens, shotOf, layer, wanted, only, command });
  const clean = [];
  const byId = new Map();
  /* One device and nothing waiting: the pass as it always was, a pass that cannot start being a failure of the run's own phone. */
  if (groups.length === 1 && waiting.length === 0) {
    const pass = await prove(groups[0].id, groups[0].screens);
    return { clean: pass.clean, byId: pass.byId, failed: pass.failed, waiting, waitingIds, notes: [] };
  }
  const notes = [];
  if (release && groups.length > 1)
    notes.push(`open: the frames were proved one device at a time (${groups.map((group) => group.name ?? group.id).join(", ")}), the app stopped on the others meanwhile, since each running copy takes the canvas's connection from the other`);
  for (const group of groups) {
    if (release) for (const other of groups) if (other !== group && other.id) await release(other.id).catch(() => undefined);
    const pass = await prove(group.id, group.screens);
    if (pass.failed) {
      /* The app is not on this phone, or answers on another: these frames wait for a run where it is. */
      waiting.push(
        `open: ${group.screens.length} frame(s) photographed on ${group.name ?? group.id} wait: ${pass.failed.replace(/; the frames waiting for it keep waiting$/, "")}. ` +
          `With the app running there, prove them with ${command(group.id)} (${group.screens.map((screen) => screen.id).join(", ")})`,
      );
      waitingIds.push(...group.screens.map((screen) => screen.id));
      continue;
    }
    clean.push(...pass.clean);
    for (const [id, problems] of pass.byId) byId.set(id, problems);
  }
  return { clean, byId, failed: null, waiting, waitingIds, notes };
}
