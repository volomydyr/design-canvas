// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/* JSX compiles to `React.createElement` with nothing configured, so the module is loaded once React is global. */
(globalThis as { React?: typeof React }).React = React;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import type { CanvasAttachment } from "../types";

const { ONLY_PICTURES, PICTURE_TOO_LARGE, WAIT_FOR_SAVE, FieldPictures, OptionPictures, PictureWords, SavedPictures, usePictureDraft } = await import("../note-attachments");
type Draft = ReturnType<typeof usePictureDraft>;

/**
 * The pictures of a comment box, in a page without a server: the one line of thumbnails, their names, the keyboard, the lightbox
 * with Remove while writing and without it on a saved comment, several files at once with one refused, a save under way, and a
 * picture that could not be staged named in the line and not sent twice.
 */
/* jsdom's Blob may lack `arrayBuffer`, which the box reads a file's first bytes with in a browser. */
if (!Blob.prototype.arrayBuffer)
  Blob.prototype.arrayBuffer = function (this: Blob) {
    return new Promise<ArrayBuffer>((done) => {
      const reader = new FileReader();
      reader.onload = () => done(reader.result as ArrayBuffer);
      reader.readAsArrayBuffer(this);
    });
  };
/* Nor does it scroll: the line's moves are the browser test's to check. */
if (!Element.prototype.scrollTo) Element.prototype.scrollTo = () => {};
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 2, 0, 0, 0, 2]);
const picture = (name: string) => new File([PNG], name, { type: "image/png" });
const words = (name: string) => new File([new TextEncoder().encode("plain words, not a picture at all")], name, { type: "text/plain" });

describe("the pictures of a comment box", { timeout: 60_000 }, () => {
  let host: HTMLDivElement;
  let root: Root;
  let draft: Draft;
  let made = 0;
  beforeEach(() => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    made = 0;
    Object.assign(URL, { createObjectURL: () => `blob:picture-${(made += 1)}`, revokeObjectURL: () => {} });
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    document.body.innerHTML = "";
    vi.unstubAllGlobals();
  });

  function Writing({ saving = false }: { saving?: boolean }) {
    draft = usePictureDraft("trips", true, undefined, "one", saving);
    return createElement(
      "div",
      { "data-canvas-draft-box": "" },
      createElement("div", { "data-canvas-field": "" }, createElement(FieldPictures, { draft }), createElement("textarea", { ref: draft.fieldRef })),
      createElement(PictureWords, { draft }),
    );
  }
  const write = (saving = false) => act(() => root.render(createElement(Writing, { saving })));
  const paste = async (files: File[]) => {
    await act(async () => {
      const before = `${thumbs().length}|${line()}`;
      draft.onPaste({ clipboardData: { files }, preventDefault: () => {} } as unknown as React.ClipboardEvent);
      /* Each file's first bytes are read before it is added: wait until the line or its words change. */
      for (let waited = 0; waited < 10_000 && `${thumbs().length}|${line()}` === before; waited += 20) await new Promise((done) => setTimeout(done, 20));
    });
  };
  const thumbs = () => [...host.querySelectorAll<HTMLButtonElement>("[data-canvas-picture-open]")];
  const line = () => host.querySelector("[data-canvas-picture-words]")?.textContent ?? null;
  const lightbox = () => document.querySelector("[data-canvas-evidence-large]");
  const count = () => document.querySelector("[data-canvas-evidence-count]")?.textContent;

  it("shows any number of pictures as one line, each named by its place, with its own remove button", async () => {
    write();
    await paste(Array.from({ length: 12 }, (_, at) => picture(`shot-${at + 1}.png`)));
    expect(host.querySelectorAll("[data-canvas-picture-line]")).toHaveLength(1);
    expect(thumbs()).toHaveLength(12);
    expect(thumbs()[2].getAttribute("aria-label")).toBe("Picture 3 of 12");
    expect(host.querySelector('[data-canvas-picture-remove="3"]')?.getAttribute("aria-label")).toBe("Remove picture 3");
    expect(line()).toBeNull();
  });

  it("adds several files in order; one that is not a picture or is over 50 MB is named in the one line and the others are added", async () => {
    write();
    const large = picture("huge.png");
    Object.defineProperty(large, "size", { value: 50 * 1024 * 1024 + 1 });
    await paste([picture("a.png"), words("notes.txt"), large, picture("b.png")]);
    expect(thumbs().map((one) => one.querySelector("img")?.getAttribute("alt"))).toEqual(["a.png", "b.png"]);
    expect(line()).toBe("Not added: notes.txt (not a picture), huge.png (over 50 MB)");
    await paste([words("one.txt")]);
    expect(line()).toBe(ONLY_PICTURES);
    await paste([large]);
    expect(line()).toBe(PICTURE_TOO_LARGE);
    expect(PICTURE_TOO_LARGE).toBe("That picture is too large (50 MB at most)");
    expect(thumbs()).toHaveLength(2);
  });

  it("removes a focused thumbnail with Delete or Backspace, and the focus lands on the next one, then the field", async () => {
    write();
    await paste([picture("a.png"), picture("b.png"), picture("c.png")]);
    const press = (key: string) =>
      act(() => {
        (document.activeElement as HTMLElement).dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
      });
    act(() => thumbs()[1].focus());
    press("Delete");
    expect(thumbs().map((one) => one.querySelector("img")?.getAttribute("alt"))).toEqual(["a.png", "c.png"]);
    expect(document.activeElement).toBe(thumbs()[1]);
    expect(thumbs()[1].getAttribute("aria-label")).toBe("Picture 2 of 2");
    press("Backspace");
    expect(document.activeElement).toBe(thumbs()[0]);
    press("Delete");
    expect(thumbs()).toHaveLength(0);
    expect(document.activeElement).toBe(host.querySelector("textarea"));
  });

  it("opens a picture being written with large, steps with the arrows, and its Remove shows the next one, then closes", async () => {
    write();
    await paste([picture("a.png"), picture("b.png"), picture("c.png")]);
    act(() => thumbs()[1].click());
    expect(lightbox()).not.toBeNull();
    expect(count()).toBe("Attached pictures · 2 of 3");
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }));
    });
    expect(count()).toBe("Attached pictures · 3 of 3");
    /* Delete on the thumbnail behind the lightbox removes nothing. */
    act(() => {
      thumbs()[0].dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true }));
    });
    expect(thumbs()).toHaveLength(3);
    const remove = () => document.querySelector<HTMLButtonElement>("[data-canvas-lightbox-remove]")!;
    expect(remove().textContent).toBe("Remove");
    expect(remove().firstElementChild?.tagName.toLowerCase()).toBe("svg");
    act(() => remove().click());
    expect(thumbs().map((one) => one.querySelector("img")?.getAttribute("alt"))).toEqual(["a.png", "b.png"]);
    expect(count()).toBe("Attached pictures · 2 of 2");
    act(() => remove().click());
    act(() => remove().click());
    expect(thumbs()).toHaveLength(0);
    expect(lightbox()).toBeNull();
  });

  it("Escape closes only the lightbox: the draft keeps its pictures", async () => {
    write();
    await paste([picture("a.png"), picture("b.png")]);
    act(() => thumbs()[0].click());
    let seen = false;
    const after = () => (seen = true);
    window.addEventListener("keydown", after);
    act(() => {
      thumbs()[0].dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    window.removeEventListener("keydown", after);
    expect(lightbox()).toBeNull();
    expect(seen).toBe(false);
    expect(thumbs()).toHaveLength(2);
  });

  it("a saved comment's pictures open large with no Remove, and have no remove buttons", () => {
    const saved: CanvasAttachment[] = ["a", "b", "c"].map((name, at) => ({ file: `design-canvas/comments/trips/c1-a${at + 1}.png`, name: `${name}.png`, width: 40, height: 30, bytes: 100 }));
    act(() => root.render(createElement(SavedPictures, { canvas: "trips", list: saved })));
    expect(thumbs()).toHaveLength(3);
    expect(host.querySelector("[data-canvas-picture-remove]")).toBeNull();
    expect(thumbs()[0].querySelector("img")?.getAttribute("src")).toBe("/api/design-canvas/comments?canvas=trips&attachment=c1-a1.png");
    act(() => thumbs()[2].click());
    expect(count()).toBe("Attached pictures · 3 of 3");
    expect(document.querySelector("[data-canvas-lightbox-remove]")).toBeNull();
  });

  it("an option's pictures plainly open: a pointer and a light ring on hover, and the big view's heading is one line with the full words as its title", () => {
    const words = "A floating card that sits a little below the top edge, with its own shadow and rounded corners on every side";
    const list: CanvasAttachment[] = ["a", "b", "c", "d"].map((name, at) => ({ file: `design-canvas/comments/trips/c1-a${at + 1}.png`, name: `${name}.png`, width: 40, height: 30, bytes: 100 }));
    act(() => root.render(createElement(OptionPictures, { canvas: "trips", list, heading: words })));
    const tiles = [...host.querySelectorAll<HTMLButtonElement>("[data-canvas-option-picture-open], [data-canvas-option-picture-more]")];
    expect(tiles.map((one) => one.textContent || one.getAttribute("aria-label"))).toEqual(["Picture 1 of 4", "Picture 2 of 4", "+2"]);
    for (const one of tiles) expect(one.className).toMatch(/cursor-pointer.*hover:ring-2 hover:ring-\[rgb\(182_183_183\)\]/);
    act(() => host.querySelector<HTMLButtonElement>("[data-canvas-option-picture-more]")!.click());
    const heading = document.querySelector<HTMLElement>("[data-canvas-evidence-count]")!;
    expect(heading.textContent).toBe(`${words} · 3 of 4`);
    expect(heading.getAttribute("title")).toBe(words);
    expect(heading.firstElementChild?.className).toContain("truncate");
    expect(document.querySelector("[data-canvas-lightbox-remove]")).toBeNull();
  });

  it("while its save runs, nothing is added or removed, and a paste says to wait", async () => {
    write();
    await paste([picture("a.png")]);
    write(true);
    await paste([picture("b.png")]);
    expect(thumbs()).toHaveLength(1);
    expect(line()).toBe(WAIT_FOR_SAVE);
    /* A wait, not a failure: a polite status in the quiet grey, never the refusals' red alert. */
    const wait = host.querySelector("[data-canvas-picture-words]")!;
    expect(wait.getAttribute("role")).toBe("status");
    expect(wait.className).toContain("text-[rgb(133_136_136)]");
    expect(wait.className).not.toContain("hsl(0_84.2%");
    act(() => host.querySelector<HTMLButtonElement>('[data-canvas-picture-remove="1"]')!.click());
    expect(thumbs()).toHaveLength(1);
  });

  it("names a picture that could not be staged, keeps the draft, and does not send the ones already staged again", async () => {
    const sent: string[] = [];
    let fail = true;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        const name = (init.body as File).name;
        sent.push(name);
        if (name === "b.png" && fail) return new Response("no", { status: 500 });
        return Response.json({ token: `${name === "a.png" ? "a" : "b"}`.repeat(32), width: 2, height: 2, bytes: 24 });
      }),
    );
    write();
    await paste([picture("a.png"), picture("b.png")]);
    let staged: Awaited<ReturnType<Draft["prepare"]>> = null;
    await act(async () => {
      staged = await draft.prepare();
    });
    expect(staged).toBeNull();
    expect(line()).toBe("b.png was not saved. Press Save to try again");
    expect(thumbs()).toHaveLength(2);
    fail = false;
    await act(async () => {
      staged = await draft.prepare();
    });
    expect(sent).toEqual(["a.png", "b.png", "b.png"]);
    expect(staged).toEqual({ refs: [{ token: "a".repeat(32), name: "a.png" }, { token: "b".repeat(32), name: "b.png" }], tokens: ["a".repeat(32), "b".repeat(32)] });
  });
});
