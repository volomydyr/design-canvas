"""
One contact sheet of the design reference's states, big, each with its label from styles.json.

    python3 tool/design-ref/sheet.py <reference dir> <out.png>
"""
import json
import os
import sys

from PIL import Image, ImageDraw, ImageFont

source, out = sys.argv[1], sys.argv[2]
data = json.load(open(os.path.join(source, "styles.json")))
names = list(data["states"].keys())
W, PAD, HEAD, COLS = 1600, 60, 90, 2
cells = []
for name in names:
    image = Image.open(os.path.join(source, f"{name}.png")).convert("RGB")
    if image.width != W:
        image = image.resize((W, round(image.height * W / image.width)), Image.LANCZOS)
    cells.append((data["states"][name]["label"], image))
rows = [cells[i:i + COLS] for i in range(0, len(cells), COLS)]
height = PAD + sum(HEAD + max(img.height for _, img in row) + PAD for row in rows)
sheet = Image.new("RGB", (PAD + COLS * (W + PAD), height), (245, 245, 243))
draw = ImageDraw.Draw(sheet)
font = ImageFont.load_default(size=44)
y = PAD
for row in rows:
    for col, (label, image) in enumerate(row):
        x = PAD + col * (W + PAD)
        draw.text((x, y + 18), label, font=font, fill=(30, 30, 30))
        sheet.paste(image, (x, y + HEAD))
        draw.rectangle([x - 1, y + HEAD - 1, x + image.width, y + HEAD + image.height], outline=(200, 200, 200))
    y += HEAD + max(img.height for _, img in row) + PAD
os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
sheet.save(out, optimize=True)
print(out, sheet.size)
