import { describe, expect, it } from "vitest";

import { drivenByTool } from "../comments-client";

describe("drivenByTool", () => {
  const store = () => {
    const kept = new Map<string, string>();
    return { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) };
  };
  it("an automated browser, or a page an agent's tools opened with ?agent=1, is no reviewer, for the whole visit", () => {
    expect(drivenByTool({ webdriver: true }, "", store())).toBe(true);
    expect(drivenByTool({ webdriver: false }, "", store())).toBe(false);
    const tab = store();
    expect(drivenByTool({}, "?canvas=main&agent=1", tab)).toBe(true);
    /* A later navigation inside the canvas, the parameter gone: still the agent's page. */
    expect(drivenByTool({}, "?canvas=main", tab)).toBe(true);
    expect(drivenByTool({}, "?canvas=main", store())).toBe(false);
  });
});
