#!/usr/bin/env node
/**
 * design-canvas — capture in the iOS Simulator: the older name of `capture-device.mjs`, kept with every flag it had, so habits,
 * docs and the exploration round (`explore-round.mjs`) keep working. Everything it does is in capture-device.mjs.
 *
 *   node <skill>/tool/capture-sim.mjs --canvas <slug> [--only id,id]        with "simulator" in design-canvas/settings.json
 *   node <skill>/tool/capture-sim.mjs --canvas <slug> --scheme myapp [--only id,id] [--device <udid>] [--settle 2500] [--open]
 *
 * A React Native app's frames are opened by their deep links (the link driver: `simulator.linkBase` plus each route), exactly as
 * before; `--open` shows the phone's window afterwards through the device layer (DeviceHub from Xcode 27 on, Simulator.app before).
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { main } from "./capture-device.mjs";

process.exitCode = await main(process.argv.slice(2), { who: "capture-sim" });
