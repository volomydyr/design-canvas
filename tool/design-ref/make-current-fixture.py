"""
The sample canvas in the current schema: the same app, screens, pictures and comments as
tool/tests/fixtures/design-sample (the e5c39c8 schema the design reference reads), written the way today's tools
write a project's data, so the current canvas server draws it as it draws any project.

    python3 tool/design-ref/make-current-fixture.py

Writes tool/tests/fixtures/design-sample-current/design-canvas/ from the e5c39c8 fixture:
  project/flows.ts    the same declaration, typed against the core the way an install writes it
  project/states.ts   the pinned states the screens name (error, empty, cards, compact)
  shots/sample/       the same pictures, plus the quarter-scale copies in small/ that a capture writes beside them,
                      and the manifest with each copy's size and each exploration frame's switch to today's screen
  comments/           the same comments; the review file in its current shape (`waiting`, `viewedAt`, `maxId`, today's
                      contract, no `seen`), the annotated pictures unchanged
  shots/_system/      a small design system as system-capture.mjs writes one (a Button set, two variants by two states),
                      which the e5c39c8 viewer had no tab for: the feature test opens it, the design test leaves it out
The output is committed; rerun only after the e5c39c8 fixture changes. Deterministic with the same Pillow.
"""
import io
import json
import os
import re
import shutil
import subprocess

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
SKILL = os.path.abspath(os.path.join(HERE, "..", ".."))
OLD = os.path.join(SKILL, "tool", "tests", "fixtures", "design-sample", "design-canvas")
NEW = os.path.join(SKILL, "tool", "tests", "fixtures", "design-sample-current", "design-canvas")
SMALL_SCALE = 0.25

HEADER = '''/**
 * The sample canvas behind the design test (tool/tests/design-ui.test.mjs) and the feature test, in the current schema: the
 * same invented app, screens and comments as tool/tests/fixtures/design-sample, which the e5c39c8 reference reads. Written by
 * tool/design-ref/make-current-fixture.py; edit the e5c39c8 fixture and rerun it, never this file by hand.
 */
import type { CanvasDeclaration, CanvasRegistry } from "../core/types";

'''

STATES = '''/**
 * The pinned states the sample's screens name. The sample has no app of its own, so nothing here runs in a page: the screen
 * list and the checks read the names.
 */
export const CANVAS_STATES = ["error", "empty", "cards", "compact"] as const;

export function applyCanvasState(state: string | null) {
  return { state, known: state === null || (CANVAS_STATES as readonly string[]).includes(state) };
}
'''


def contract():
    out = subprocess.run(
        ["node", "--input-type=module", "-e",
         "const m = await import(process.argv[1]); process.stdout.write(m.CONTRACT);",
         os.path.join(SKILL, "core", "comment-file.mjs")],
        check=True, capture_output=True, text=True,
    )
    return out.stdout


def declaration():
    with open(os.path.join(OLD, "project", "flows.ts"), encoding="utf-8") as f:
        text = f.read()
    body = text[text.index("export const SAMPLE"):]
    body = body.replace("export const SAMPLE = {", "export const SAMPLE: CanvasDeclaration = {", 1)
    body = body.replace("export const NOTES = {", "export const NOTES: CanvasDeclaration = {", 1)
    body = body.replace("export const CANVASES = {", "export const CANVASES: CanvasRegistry = {", 1)
    for typed in ("SAMPLE: CanvasDeclaration", "NOTES: CanvasDeclaration", "CANVASES: CanvasRegistry"):
        assert typed in body, typed
    return HEADER + body


def main():
    if os.path.exists(NEW):
        shutil.rmtree(NEW)
    os.makedirs(os.path.join(NEW, "project"))
    with open(os.path.join(NEW, "project", "flows.ts"), "w", encoding="utf-8") as f:
        f.write(declaration())
    with open(os.path.join(NEW, "project", "states.ts"), "w", encoding="utf-8") as f:
        f.write(STATES)

    shots_old = os.path.join(OLD, "shots", "sample")
    shots_new = os.path.join(NEW, "shots", "sample")
    os.makedirs(os.path.join(shots_new, "small"))
    with open(os.path.join(shots_old, "manifest.json"), encoding="utf-8") as f:
        manifest = json.load(f)
    redesigns = dict(re.findall(r"\{[^{}]*?id: \"([a-z-]+)\"[^{}]*?redesigns: \"([a-z-]+)\"", declaration()))
    for shot in manifest["shots"]:
        name = os.path.basename(shot["file"])
        shutil.copyfile(os.path.join(shots_old, name), os.path.join(shots_new, name))
        image = Image.open(os.path.join(shots_old, name)).convert("RGB")
        w, h = round(image.width * SMALL_SCALE), round(image.height * SMALL_SCALE)
        buffer = io.BytesIO()
        image.resize((w, h), Image.LANCZOS).save(buffer, "WEBP", lossless=True, method=6)
        with open(os.path.join(shots_new, "small", name), "wb") as f:
            f.write(buffer.getvalue())
        shot["small"] = {"w": w, "h": h}
        if shot["screenId"] in redesigns:
            shot["today"] = redesigns[shot["screenId"]]
    with open(os.path.join(shots_new, "manifest.json"), "w", encoding="utf-8") as f:
        f.write(json.dumps(manifest, indent=2) + "\n")

    comments_old = os.path.join(OLD, "comments")
    comments_new = os.path.join(NEW, "comments")
    shutil.copytree(os.path.join(comments_old, "sample"), os.path.join(comments_new, "sample"))
    with open(os.path.join(comments_old, "sample.json"), encoding="utf-8") as f:
        review = json.load(f)
    current = {
        "contract": contract(),
        "updatedAt": review["updatedAt"],
        "comments": review["comments"],
        "waiting": review["waiting"],
        "viewedAt": review["viewedAt"],
        "maxId": review["maxId"],
    }
    with open(os.path.join(comments_new, "sample.json"), "w", encoding="utf-8") as f:
        f.write(json.dumps(current, indent=2, ensure_ascii=False) + "\n")
    design_system(os.path.join(NEW, "shots", "_system"))
    print(f"wrote {os.path.relpath(NEW, SKILL)}")


def design_system(folder):
    """A Button part drawn twice, primary and secondary, at rest and on hover, at the 2x scale the capture uses."""
    from PIL import ImageDraw

    os.makedirs(os.path.join(folder, "button"))
    rows = [{"id": "primary", "label": "Primary"}, {"id": "secondary", "label": "Secondary"}]
    columns = [{"id": "rest", "label": "Rest"}, {"id": "hover", "label": "Hover", "force": "hover"}]
    fills = {("primary", "rest"): (46, 112, 196), ("primary", "hover"): (36, 92, 166), ("secondary", "rest"): (255, 255, 255), ("secondary", "hover"): (238, 241, 245)}
    cells = {}
    for row in rows:
        for column in columns:
            w, h = 236, 88
            image = Image.new("RGB", (w, h), (255, 255, 255))
            draw = ImageDraw.Draw(image)
            fill = fills[(row["id"], column["id"])]
            draw.rounded_rectangle([18, 16, w - 18, h - 16], radius=14, fill=fill, outline=(214, 219, 226) if row["id"] == "secondary" else None, width=2)
            draw.rectangle([70, 40, w - 70, 48], fill=(255, 255, 255) if row["id"] == "primary" else (110, 118, 130))
            buffer = io.BytesIO()
            image.save(buffer, "PNG", optimize=True)
            data = buffer.getvalue()
            key = f"states/{row['id']}/{column['id']}"
            with open(os.path.join(folder, "button", key.replace("/", "--") + ".png"), "wb") as f:
                f.write(data)
            import hashlib
            cells[key] = {"w": w // 2, "h": h // 2, "hash": hashlib.sha256(data).hexdigest()[:12]}
    manifest = {
        "builtAt": "2026-09-23T12:00:00.000Z",
        "sets": [
            {
                "id": "button",
                "name": "Button",
                "level": "atoms",
                "group": "Actions",
                "source": "components/button.tsx",
                "blocks": [{"id": "states", "title": "Variants and states", "rows": rows, "columns": columns, "cells": cells}],
            }
        ],
    }
    with open(os.path.join(folder, "manifest.json"), "w", encoding="utf-8") as f:
        f.write(json.dumps(manifest, indent=2) + "\n")


if __name__ == "__main__":
    main()
