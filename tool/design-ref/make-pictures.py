"""
The sample canvas's pictures, drawn rather than captured: every frame of tool/tests/fixtures/design-sample is a plain
synthetic page (bars, rows and a few neutral words), so the design reference never holds a real product screen.

    python3 tool/design-ref/make-pictures.py

Writes design-canvas/shots/sample/<id>.webp (lossless), its manifest.json, and the annotated picture of each note
under design-canvas/comments/sample/. The output is committed; rerun only after changing what is drawn here. Needs
Pillow with WebP support. Deterministic: the same Pillow gives the same bytes.
"""
import hashlib
import json
import os

from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
CANVAS = os.path.join(HERE, "..", "tests", "fixtures", "design-sample", "design-canvas")
SHOTS = os.path.join(CANVAS, "shots", "sample")
NOTES = os.path.join(CANVAS, "comments", "sample")
BASE = "http://localhost:4100"
AT = "2026-09-23T12:00:00.000Z"

INK = (28, 34, 44)
MUTED = (110, 118, 130)
LINE = (226, 230, 236)
PAGE = (247, 248, 250)
CARD = (255, 255, 255)
ACCENT = (46, 112, 196)
RED = (200, 52, 52)


def font(size):
    return ImageFont.load_default(size=size)


def shell(w, h, title, nav=True):
    image = Image.new("RGB", (w, h), PAGE)
    draw = ImageDraw.Draw(image)
    draw.rectangle([0, 0, w, 64], fill=CARD)
    draw.line([0, 64, w, 64], fill=LINE, width=1)
    draw.rounded_rectangle([24, 18, 52, 46], radius=8, fill=ACCENT)
    draw.text((66, 20), "Sample", font=font(22), fill=INK)
    left = 32
    if nav:
        draw.rectangle([0, 65, 240, h], fill=CARD)
        draw.line([240, 65, 240, h], fill=LINE, width=1)
        for i, word in enumerate(["Home", "Items", "Settings"]):
            y = 96 + i * 48
            if word == title.split(":")[0]:
                draw.rounded_rectangle([16, y - 8, 224, y + 30], radius=8, fill=(232, 240, 250))
            draw.text((32, y), word, font=font(18), fill=INK)
        left = 280
    draw.text((left, 100), title, font=font(34), fill=INK)
    return image, draw, left


def button(draw, x, y, label, primary=True, w=None):
    w = w or 40 + len(label) * 11
    draw.rounded_rectangle([x, y, x + w, y + 44], radius=10, fill=ACCENT if primary else CARD, outline=None if primary else LINE)
    draw.text((x + 20, y + 11), label, font=font(18), fill=(255, 255, 255) if primary else INK)
    return w


def rows(draw, left, top, width, count, height=72):
    for i in range(count):
        y = top + i * (height + 12)
        draw.rounded_rectangle([left, y, left + width, y + height], radius=12, fill=CARD, outline=LINE)
        draw.rounded_rectangle([left + 16, y + 14, left + 60, y + height - 14], radius=8, fill=(222, 230, 240))
        draw.text((left + 80, y + 14), f"Item {['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'][i % 8]}", font=font(18), fill=INK)
        draw.text((left + 80, y + 40), "Added last week", font=font(15), fill=MUTED)


def field(draw, x, y, w, label, value="", error=None):
    draw.text((x, y), label, font=font(16), fill=MUTED)
    draw.rounded_rectangle([x, y + 26, x + w, y + 74], radius=10, fill=CARD, outline=RED if error else LINE, width=2 if error else 1)
    if value:
        draw.text((x + 16, y + 40), value, font=font(18), fill=INK)
    if error:
        draw.text((x, y + 84), error, font=font(15), fill=RED)


def welcome():
    image, draw, left = shell(1440, 900, "Welcome back", nav=False)
    draw.text((left, 160), "Keep your items in one place", font=font(22), fill=MUTED)
    draw.rounded_rectangle([left, 240, 1408, 760], radius=20, fill=CARD, outline=LINE)
    draw.rounded_rectangle([left + 40, 280, 760, 720], radius=16, fill=(228, 236, 246))
    draw.text((820, 320), "Everything you add", font=font(26), fill=INK)
    draw.text((820, 364), "stays in order", font=font(26), fill=INK)
    button(draw, 820, 440, "Sign in", w=160)
    button(draw, 1000, 440, "Learn more", primary=False, w=170)
    return image


def sign_in(error=False):
    image, draw, left = shell(1440, 900, "Sign in", nav=False)
    draw.rounded_rectangle([470, 180, 970, 700 if error else 660], radius=20, fill=CARD, outline=LINE)
    field(draw, 510, 220, 420, "Email", "person@example.com")
    field(draw, 510, 330, 420, "Password", "********", "That password is not right" if error else None)
    button(draw, 510, 480 if error else 450, "Continue", w=420)
    draw.text((510, 560 if error else 530), "Email me a link instead", font=font(16), fill=ACCENT)
    return image


def home():
    image, draw, left = shell(1440, 900, "Home")
    draw.text((left, 150), "Good morning", font=font(20), fill=MUTED)
    for i, (word, number) in enumerate([("Items", "24"), ("Added this week", "3"), ("Shared", "5")]):
        x = left + i * 370
        draw.rounded_rectangle([x, 200, x + 350, 320], radius=16, fill=CARD, outline=LINE)
        draw.text((x + 24, 222), word, font=font(17), fill=MUTED)
        draw.text((x + 24, 254), number, font=font(36), fill=INK)
    draw.text((left, 356), "Recent", font=font(22), fill=INK)
    rows(draw, left, 400, 1100, 5)
    return image


def item_list(empty=False, cards=False):
    image, draw, left = shell(1440, 900, "Items")
    button(draw, 1260, 96, "Add item", w=148)
    if empty:
        draw.rounded_rectangle([left, 200, 1408, 700], radius=20, fill=CARD, outline=LINE)
        draw.text((left + 420, 400), "No items yet", font=font(28), fill=INK)
        draw.text((left + 370, 446), "Add the first one to get started", font=font(18), fill=MUTED)
        return image
    if cards:
        for i in range(8):
            x = left + (i % 4) * 285
            y = 200 + (i // 4) * 330
            draw.rounded_rectangle([x, y, x + 265, y + 310], radius=16, fill=CARD, outline=LINE)
            draw.rounded_rectangle([x + 16, y + 16, x + 249, y + 200], radius=12, fill=(222, 230, 240))
            draw.text((x + 16, y + 220), f"Item {['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'][i]}", font=font(18), fill=INK)
            draw.text((x + 16, y + 250), "Added last week", font=font(15), fill=MUTED)
        return image
    rows(draw, left, 200, 1128, 8)
    return image


def item_detail():
    image, draw, left = shell(1440, 1200, "Item one")
    button(draw, 1300, 96, "Edit", primary=False, w=108)
    draw.rounded_rectangle([left, 180, 860, 700], radius=20, fill=(222, 230, 240))
    draw.rounded_rectangle([900, 180, 1408, 700], radius=20, fill=CARD, outline=LINE)
    draw.text((932, 210), "Details", font=font(22), fill=INK)
    for i, (word, value) in enumerate([("Name", "Item one"), ("Added", "Last week"), ("Shared with", "Two people"), ("Notes", "None yet")]):
        y = 264 + i * 70
        draw.text((932, y), word, font=font(16), fill=MUTED)
        draw.text((932, y + 26), value, font=font(18), fill=INK)
    draw.text((left, 750), "History", font=font(22), fill=INK)
    rows(draw, left, 800, 1128, 4)
    return image


def item_edit():
    image, draw, left = shell(1440, 900, "Edit item")
    draw.rounded_rectangle([left, 180, 980, 760], radius=20, fill=CARD, outline=LINE)
    field(draw, left + 40, 220, 620, "Name", "Item one")
    field(draw, left + 40, 330, 620, "Notes")
    draw.rounded_rectangle([left + 40, 356, left + 660, 560], radius=10, fill=CARD, outline=LINE)
    button(draw, left + 40, 640, "Save changes", w=190)
    button(draw, left + 250, 640, "Cancel", primary=False, w=120)
    return image


def item_list_phone():
    image = Image.new("RGB", (390, 844), PAGE)
    draw = ImageDraw.Draw(image)
    draw.rectangle([0, 0, 390, 60], fill=CARD)
    draw.text((20, 18), "Items", font=font(22), fill=INK)
    draw.rounded_rectangle([300, 12, 370, 48], radius=10, fill=ACCENT)
    draw.text((318, 20), "Add", font=font(16), fill=(255, 255, 255))
    rows(draw, 16, 80, 358, 8, height=76)
    return image


def list_compact():
    image, draw, left = shell(1440, 900, "Items")
    button(draw, 1260, 96, "Add item", w=148)
    for i in range(12):
        y = 196 + i * 54
        draw.rounded_rectangle([left, y, 1408, y + 46], radius=8, fill=CARD, outline=LINE)
        draw.text((left + 16, y + 13), f"Item {['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'][i % 8]}", font=font(17), fill=INK)
        draw.text((left + 300, y + 14), "Added last week", font=font(15), fill=MUTED)
        for x, word in ((1228, "Open"), (1312, "Share")):
            draw.rounded_rectangle([x, y + 8, x + 76, y + 38], radius=8, fill=CARD, outline=LINE)
            draw.text((x + 14, y + 14), word, font=font(15), fill=INK)
    return image


SCREENS = [
    ("welcome", "/welcome", welcome),
    ("sign-in", "/sign-in", lambda: sign_in(False)),
    ("sign-in-error", "/sign-in?canvas=error", lambda: sign_in(True)),
    ("home", "/home", home),
    ("item-list", "/items", item_list),
    ("item-list-empty", "/items?canvas=empty", lambda: item_list(empty=True)),
    ("item-detail", "/items/1", item_detail),
    ("item-edit", "/items/1/edit", item_edit),
    ("item-list-phone", "/items", item_list_phone),
    ("list-cards", "/items?canvas=cards", lambda: item_list(cards=True)),
    ("list-compact", "/items?canvas=compact", list_compact),
]

# Where the welcome page's Sign in press happens, in the picture's own pixels: drawn above by button(820, 440).
ORIGINS = {"welcome": [{"to": "sign-in", "origin": "Sign in", "x": 820, "y": 440, "w": 160, "h": 44}]}
# The empty list's capture missed its claim, so the frame wears the failed ring and badge.
CLAIMS = {"item-list-empty": [{"claim": "No items yet", "met": False}]}


def main():
    os.makedirs(SHOTS, exist_ok=True)
    os.makedirs(NOTES, exist_ok=True)
    shots = []
    pictures = {}
    for screen_id, route, draw in SCREENS:
        image = draw()
        pictures[screen_id] = image
        path = os.path.join(SHOTS, f"{screen_id}.webp")
        image.save(path, format="WEBP", lossless=True, quality=100, method=6)
        data = open(path, "rb").read()
        shot = {
            "screenId": screen_id,
            "url": route if route.startswith("http") else BASE + route,
            "file": f"design-canvas/shots/sample/{screen_id}.webp",
            "w": image.width,
            "h": image.height,
            "bytes": len(data),
            "capturedAt": AT,
            "claims": CLAIMS.get(screen_id, [{"claim": "the page drew", "met": True}]),
            "stable": True,
            "tries": 1,
            "hash": hashlib.sha256(data).hexdigest()[:16],
        }
        if image.height > 900:
            shot["wholePage"] = True
        if screen_id in ORIGINS:
            shot["origins"] = ORIGINS[screen_id]
        shots.append(shot)
    manifest = {"contract": "design-canvas/shots@1", "capturedAt": AT, "viewport": {"w": 1440, "h": 900}, "shots": shots}
    with open(os.path.join(SHOTS, "manifest.json"), "w") as out:
        json.dump(manifest, out, indent=2)
        out.write("\n")

    comments = json.load(open(os.path.join(CANVAS, "comments", "sample.json")))
    for n, comment in enumerate([one for one in comments["comments"] if one.get("kind", "note") == "note"], start=1):
        image = pictures[comment["screenId"]].copy()
        draw = ImageDraw.Draw(image)
        r = comment["region"]
        x, y = r["xPct"] / 100 * image.width, r["yPct"] / 100 * image.height
        w, h = r["wPct"] / 100 * image.width, r["hPct"] / 100 * image.height
        draw.rectangle([x, y, x + w, y + h], outline=(225, 29, 72), width=4)
        draw.rectangle([x, max(0, y - 30), x + 34, max(30, y)], fill=(225, 29, 72))
        draw.text((x + 8, max(4, y - 26)), str(n), font=font(20), fill=(255, 255, 255))
        image.save(os.path.join(CANVAS, comment["image"].removeprefix("design-canvas/")), format="PNG", optimize=True)


if __name__ == "__main__":
    main()
