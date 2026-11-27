import { describe, expect, it } from "vitest";

import { screenUrl } from "../shots-route";

/** `screenUrl` returns app-relative routes, with a pinned state as `?canvas=<state>`. */
describe("screenUrl", () => {
  it("does not change how an app route is addressed", () => {
    expect(screenUrl("/trips", undefined)).toBe("/trips");
    expect(screenUrl("/trips", "list-empty")).toBe("/trips?canvas=list-empty");
  });
});
