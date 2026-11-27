/**
 * Open on a React Native frame: which phones are in view, read from the simulator windows' own arguments, so the link goes
 * where the reviewer looks. No simulator needed.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { linkFor, phonesInWindows } from "../server/simulator.mjs";

const window = (udid) =>
  `/Applications/Xcode.app/Contents/Applications/DeviceHub.app/Contents/MacOS/DeviceHub -ApplePersistenceIgnoreState YES -lastSelectedDeviceIdentifier <${Buffer.from(`"${udid}"`).toString("hex")}> -NSWindow Frame x`;

test("each simulator window names its phone, so the link goes to the phones in view, each once", () => {
  const small = "F7D85533-A010-4D38-A6ED-F8EA09851DED";
  const large = "A6856179-3DD7-4D61-8044-63477433A9B7";
  const ps = [window(small), "/usr/bin/node serve.mjs", window(large), window(small)].join("\n");
  assert.deepEqual(phonesInWindows(ps), [small, large]);
  assert.deepEqual(phonesInWindows("/Applications/Xcode.app/Contents/Applications/DeviceHub.app/Contents/MacOS/DeviceHub\n"), [], "a window that names no phone: the named phone is used");
  assert.deepEqual(phonesInWindows(""), []);
});

test("every Open press sends its own link, so a second press on the same frame starts the pinned screen again", () => {
  assert.equal(linkFor("exp://127.0.0.1:8081/--", "/tasks/summary?canvas=menu", 7), "exp://127.0.0.1:8081/--/tasks/summary?canvas=menu&canvasOpen=7");
  assert.equal(linkFor("myapp://", "/home", 8), "myapp://home?canvasOpen=8");
  assert.notEqual(linkFor("myapp://", "/home", 1), linkFor("myapp://", "/home", 2));
});
