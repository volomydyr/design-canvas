"""
The pictures the cover states of the design test serve on top of the sample (tool/design-ref/current.mjs, `COVER`): two reference
pictures of an invented other product, one at the frames' own pixel size and one at twice it (so the canvas's width cap on a
reference applies), and two pictures attached to a comment. Drawn, never captured, so no real product screen is held.

    python3 tool/design-ref/make-cover-sample.py

Writes tool/design-ref/cover-sample/*.png. The output is committed; rerun only after changing what is drawn here.
"""
import os

from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "cover-sample")

INK = (24, 30, 38)
MUTED = (104, 112, 124)
LINE = (222, 226, 232)
PAGE = (250, 246, 240)
CARD = (255, 255, 255)
ACCENT = (186, 92, 40)


def font(size):
    return ImageFont.load_default(size=size)


def board(scale):
    """Another product's list page: a top bar, a filter row and a grid of cards, drawn at `scale` times 1440 by 900."""
    s = lambda n: round(n * scale)
    image = Image.new("RGB", (s(1440), s(900)), PAGE)
    draw = ImageDraw.Draw(image)
    draw.rectangle([0, 0, s(1440), s(72)], fill=INK)
    draw.text((s(32), s(22)), "Other product", font=font(s(24)), fill=CARD)
    for i, word in enumerate(["Overview", "Boards", "People"]):
        draw.text((s(320 + i * 140), s(26)), word, font=font(s(18)), fill=(200, 204, 210))
    draw.text((s(48), s(112)), "Boards", font=font(s(36)), fill=INK)
    for i, word in enumerate(["All", "Mine", "Shared", "Archived"]):
        x = s(48 + i * 130)
        draw.rounded_rectangle([x, s(176), x + s(116), s(214)], radius=s(19), fill=ACCENT if i == 0 else CARD, outline=None if i == 0 else LINE)
        draw.text((x + s(20), s(186)), word, font=font(s(16)), fill=CARD if i == 0 else INK)
    for row in range(2):
        for col in range(4):
            x = s(48 + col * 340)
            y = s(250 + row * 310)
            draw.rounded_rectangle([x, y, x + s(316), y + s(286)], radius=s(14), fill=CARD, outline=LINE)
            draw.rounded_rectangle([x + s(16), y + s(16), x + s(300), y + s(176)], radius=s(10), fill=(240, 226, 212))
            draw.text((x + s(16), y + s(196)), f"Board {row * 4 + col + 1}", font=font(s(20)), fill=INK)
            draw.text((x + s(16), y + s(230)), "Updated today", font=font(s(15)), fill=MUTED)
    return image


def attachment(w, h, hue):
    """A picture a reviewer pasted into a comment: a plain mock with a few blocks."""
    image = Image.new("RGB", (w, h), (246, 247, 249))
    draw = ImageDraw.Draw(image)
    draw.rectangle([0, 0, w, 56], fill=hue)
    draw.text((24, 16), "Example", font=font(22), fill=CARD)
    for i in range(4):
        y = 88 + i * 92
        if y + 72 > h:
            break
        draw.rounded_rectangle([24, y, w - 24, y + 72], radius=12, fill=CARD, outline=LINE)
        draw.rounded_rectangle([40, y + 14, 84, y + 58], radius=8, fill=hue)
        draw.text((104, y + 24), f"Row {i + 1}", font=font(18), fill=INK)
    return image


if __name__ == "__main__":
    os.makedirs(OUT, exist_ok=True)
    board(1).save(os.path.join(OUT, "reference-board.png"), optimize=True)
    board(2).save(os.path.join(OUT, "reference-board-dense.png"), optimize=True)
    attachment(800, 600, (46, 112, 196)).save(os.path.join(OUT, "attachment-wide.png"), optimize=True)
    attachment(480, 720, (40, 140, 96)).save(os.path.join(OUT, "attachment-tall.png"), optimize=True)
    print(sorted(os.listdir(OUT)))
