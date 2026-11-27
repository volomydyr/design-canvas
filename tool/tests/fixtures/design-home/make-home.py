"""
The canvases home page's fixture for the design test: an invented store back office with up to 100 canvases, each with a
cover in both themes (or, for a few, only its first screen's picture, as a canvas shows before its first cover is taken),
all drawn here as plain shapes, so the locked home page never holds a real product screen.

    python3 tool/tests/fixtures/design-home/make-home.py

Writes, beside this file:
  canvases.json   the canvases in the order the home states take them (the first 1, 8, 33 or 100), each one's declaration
                  as the page receives it, and what `/api/design-canvas/shots?home=1` answers for it
  covers/         <design>-dark.png and <design>-light.png, a canvas in small as tool/canvas-cover.mjs draws one
  screens/        <design>.png, a first screen's picture for a canvas that has no cover yet
The output is committed; rerun only after changing what is drawn or listed here. Deterministic with the same Pillow.
"""
import hashlib
import json
import os

from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
COVER = (640, 400)
SCREEN = (720, 450)

# (title, the first screen's address or None, screens)
CANVASES = [
    ("Orders", "/orders", 14),
    ("Inventory", "/inventory", 22),
    ("Customers", "/customers", 9),
    ("Checkout", "/checkout", 6),
    ("Sign in", "/sign-in", 4),
    ("Reports", "/reports", 31),
    ("Settings", "/settings", 12),
    ("Order details", "/orders/1042", 1),
    ("Orders export", "/orders/export", 3),
    ("Order returns", "/orders/returns", 7),
    ("Orders drafts", "/orders/drafts", 5),
    ("Inventory item", "/inventory/item", 11),
    ("Inventory stock count", "/inventory/count", 8),
    ("Inventory transfers", "/inventory/transfers", 6),
    ("Customer profile", "/customers/882", 13),
    ("Customers import", "/customers/import", 4),
    ("Customer notes", "/customers/notes", 2),
    ("Checkout payment", "/checkout/payment", 10),
    ("Checkout receipt", "/checkout/receipt", 3),
    ("Reports sales", "/reports/sales", 18),
    ("Reports taxes", "/reports/taxes", 5),
    ("Settings billing", "/settings/billing", 7),
    ("Settings team", "/settings/team", 6),
    ("Settings security", "/settings/security", 4),
    ("Products", "/products", 16),
    ("Products editor", "/products/edit", 21),
    ("Products bulk edit", "/products/bulk", 5),
    ("Shipping", "/shipping", 8),
    ("Shipping labels", "/shipping/labels", 3),
    ("Help center", "/help", 6),
    ("Onboarding", "/onboarding", 12),
    ("Notifications", "/notifications", 4),
    ("Email templates", None, 9),
    ("Settings billing invoices", "/settings/billing/invoices", 5),
    ("Settings billing plans", "/settings/billing/plans", 4),
    ("Settings team invites", "/settings/team/invites", 3),
    ("Settings team roles", "/settings/team/roles", 6),
    ("Settings security sessions", "/settings/security/sessions", 2),
    ("Settings notifications", "/settings/notifications", 5),
    ("Settings notifications email", "/settings/notifications/email", 3),
    ("Settings profile", "/settings/profile", 4),
    ("Settings integrations", "/settings/integrations", 9),
    ("Orders refunds", "/orders/refunds", 6),
    ("Orders fulfillment", "/orders/fulfillment", 11),
    ("Orders tracking", "/orders/tracking", 4),
    ("Orders invoices", "/orders/invoices", 5),
    ("Order notes", "/orders/1042/notes", 2),
    ("Orders search", "/orders/search", 7),
    ("Orders bulk actions", "/orders/bulk", 3),
    ("Inventory locations", "/inventory/locations", 5),
    ("Inventory suppliers", "/inventory/suppliers", 8),
    ("Inventory purchase orders", "/inventory/purchase-orders", 12),
    ("Inventory low stock", "/inventory/low-stock", 3),
    ("Inventory history", "/inventory/history", 4),
    ("Inventory labels", "/inventory/labels", 2),
    ("Customer groups", "/customers/groups", 5),
    ("Customer wishlists", "/customers/wishlists", 3),
    ("Customer messages", "/customers/messages", 10),
    ("Customer addresses", "/customers/addresses", 4),
    ("Customer merge", "/customers/merge", 3),
    ("Customers export", "/customers/export", 2),
    ("Reports inventory", "/reports/inventory", 9),
    ("Reports customers", "/reports/customers", 7),
    ("Reports staff", "/reports/staff", 5),
    ("Reports daily close", "/reports/daily-close", 6),
    ("Reports trends", "/reports/trends", 8),
    ("Reports export", "/reports/export", 2),
    ("Products categories", "/products/categories", 6),
    ("Products collections", "/products/collections", 5),
    ("Products pricing", "/products/pricing", 7),
    ("Products photos", "/products/photos", 9),
    ("Products variants", "/products/variants", 4),
    ("Checkout gift card", "/checkout/gift-card", 3),
    ("Checkout discounts", "/checkout/discounts", 5),
    ("Checkout split payment", "/checkout/split", 4),
    ("Shipping rates", "/shipping/rates", 6),
    ("Shipping pickups", "/shipping/pickups", 3),
    ("Shipping zones", "/shipping/zones", 4),
    ("Marketing", "/marketing", 10),
    ("Marketing campaigns", "/marketing/campaigns", 8),
    ("Marketing coupons", "/marketing/coupons", 5),
    ("Marketing email", "/marketing/email", 7),
    ("Marketing audiences", "/marketing/audiences", 4),
    ("Marketing calendar", "/marketing/calendar", 3),
    ("Staff", "/staff", 6),
    ("Staff schedule", "/staff/schedule", 9),
    ("Staff time clock", "/staff/time-clock", 4),
    ("Staff permissions", "/staff/permissions", 5),
    ("Staff payroll", "/staff/payroll", 3),
    ("Appointments", "/appointments", 7),
    ("Appointments calendar", "/appointments/calendar", 6),
    ("Appointments booking", "/appointments/booking", 8),
    ("Appointments reminders", "/appointments/reminders", 3),
    ("Dashboard", "/dashboard", 15),
    ("Account", "/account", 5),
    ("Store front", "/store", 11),
    ("Point of sale", "/pos", 24),
    ("Repairs", "/repairs", 7),
    ("Import wizard", None, 6),
    ("Print layouts", None, 4),
]

COVER_DESIGNS = 6
SCREEN_DESIGNS = 3
# The cover's version as `?home=1` reports it (a cover file's time in milliseconds), fixed so the addresses never change.
COVER_VERSION = 1764158400000

DARK = {"ground": (29, 35, 37), "panel": (46, 50, 50), "ink": (236, 237, 237), "muted": (120, 126, 127), "chip": (61, 67, 68)}
LIGHT = {"ground": (234, 239, 239), "panel": (255, 255, 255), "ink": (24, 28, 28), "muted": (150, 156, 156), "chip": (222, 226, 226)}
ACCENTS = [(46, 112, 196), (32, 140, 150), (58, 140, 92), (196, 140, 40), (120, 92, 190), (190, 80, 110)]
PAGE = (247, 248, 250)
CARD = (255, 255, 255)
LINE = (226, 230, 236)
BAR = (208, 213, 220)


def slug_of(title):
    return "-".join(title.lower().split())


def page(draw, box, accent, kind):
    """A plain page in small: its header, a side list on some, and rows or cards."""
    x0, y0, x1, y1 = box
    w, h = x1 - x0, y1 - y0
    draw.rectangle(box, fill=PAGE)
    head = max(4, round(h * 0.11))
    draw.rectangle([x0, y0, x1, y0 + head], fill=CARD)
    draw.rectangle([x0 + round(w * 0.03), y0 + round(head * 0.3), x0 + round(w * 0.03) + round(head * 0.4), y0 + round(head * 0.7)], fill=accent)
    left = x0 + round(w * 0.04)
    if kind % 2 == 0:
        side = x0 + round(w * 0.2)
        draw.rectangle([x0, y0 + head + 1, side, y1], fill=CARD)
        for n in range(4):
            y = y0 + head + round(h * (0.08 + n * 0.09))
            draw.rectangle([x0 + round(w * 0.03), y, side - round(w * 0.04), y + max(1, round(h * 0.03))], fill=accent if n == 1 else BAR)
        left = side + round(w * 0.04)
    right = x1 - round(w * 0.04)
    top = y0 + head + round(h * 0.08)
    draw.rectangle([left, top, left + round((right - left) * 0.4), top + max(2, round(h * 0.05))], fill=(60, 66, 78))
    if kind % 3 == 0:
        cols = 3
        gap = round(w * 0.03)
        cw = (right - left - gap * (cols - 1)) // cols
        for c in range(cols):
            cx = left + c * (cw + gap)
            draw.rectangle([cx, top + round(h * 0.12), cx + cw, y1 - round(h * 0.1)], fill=CARD, outline=LINE)
            draw.rectangle([cx + round(cw * 0.1), top + round(h * 0.18), cx + round(cw * 0.7), top + round(h * 0.18) + max(1, round(h * 0.03))], fill=accent if c == 0 else BAR)
    else:
        for n in range(5):
            y = top + round(h * (0.12 + n * 0.13))
            if y + round(h * 0.09) > y1:
                break
            draw.rectangle([left, y, right, y + round(h * 0.09)], fill=CARD, outline=LINE)
            draw.rectangle([left + round(w * 0.02), y + round(h * 0.03), left + round((right - left) * 0.35), y + round(h * 0.05)], fill=BAR)
            if n == 0:
                draw.rectangle([right - round(w * 0.12), y + round(h * 0.025), right - round(w * 0.02), y + round(h * 0.065)], fill=accent)


def cover(design, look):
    """A canvas in small: the ground, a panel per group with its title, and its screens with their names and button rows."""
    image = Image.new("RGB", COVER, look["ground"])
    draw = ImageDraw.Draw(image)
    accent = ACCENTS[design % len(ACCENTS)]
    groups = [[2, 3], [3], [2, 2], [1, 3], [4], [3, 2]][design]
    sw, sh = 116, 72
    y = 28
    for g, count in enumerate(groups):
        panel_w = 24 + count * (sw + 18) + 6
        panel_h = 30 + sh + 40
        x = 28
        draw.rounded_rectangle([x, y, x + panel_w, y + panel_h], radius=10, fill=look["panel"])
        draw.rectangle([x + 14, y + 12, x + 14 + 60 + g * 12, y + 19], fill=look["ink"])
        for n in range(count):
            sx = x + 14 + n * (sw + 18)
            sy = y + 36
            draw.rectangle([sx, sy - 9, sx + 34 + (n * 9) % 22, sy - 5], fill=look["muted"])
            page(draw, [sx, sy, sx + sw, sy + sh], accent, design + n)
            draw.rounded_rectangle([sx, sy + sh + 6, sx + 30, sy + sh + 16], radius=5, fill=look["chip"])
        y += panel_h + 22
        if y > COVER[1] - 60:
            break
    return image


def screen(design):
    image = Image.new("RGB", SCREEN, PAGE)
    page(ImageDraw.Draw(image), [0, 0, SCREEN[0] - 1, SCREEN[1] - 1], ACCENTS[(design * 2 + 1) % len(ACCENTS)], design)
    return image


def main():
    os.makedirs(os.path.join(HERE, "covers"), exist_ok=True)
    os.makedirs(os.path.join(HERE, "screens"), exist_ok=True)
    for design in range(COVER_DESIGNS):
        cover(design, DARK).save(os.path.join(HERE, "covers", f"{design}-dark.png"), optimize=True)
        cover(design, LIGHT).save(os.path.join(HERE, "covers", f"{design}-light.png"), optimize=True)
    for design in range(SCREEN_DESIGNS):
        screen(design).save(os.path.join(HERE, "screens", f"{design}.png"), optimize=True)

    order, registry, home, pictures = [], {}, {}, {}
    for i, (title, route, count) in enumerate(CANVASES):
        slug = slug_of(title)
        assert slug not in registry, slug
        order.append(slug)
        screens = [
            {"id": f"screen-{n + 1}", "label": f"Screen {n + 1}", **({"route": route} if route else {}), "kind": "Pages"}
            for n in range(count)
        ]
        registry[slug] = {
            "title": title,
            "viewport": {"w": 1440, "h": 900},
            "frameScale": 0.8,
            "kinds": [{"id": "Pages", "whatBelongs": "Whole pages a person lands on"}],
            "flows": [{"id": "pages", "title": title, "screens": screens, "edges": []}],
        }
        # Every ninth canvas from the fifth on has no cover yet: its card shows its first screen's picture instead.
        covered = i % 9 != 4
        hash_ = hashlib.sha1(slug.encode()).hexdigest()[:16]
        home[slug] = {
            "shots": [{"screenId": "screen-1", "w": SCREEN[0], "h": SCREEN[1], "hash": hash_}],
            "cover": {"dark": COVER_VERSION, "light": COVER_VERSION} if covered else {},
            "comments": [],
            # Every eleventh canvas from the third on has a new screen waiting, so its card carries the waiting dot.
            "waiting": {"screen-1": "new"} if i % 11 == 2 else {},
        }
        pictures[slug] = {"cover": i % COVER_DESIGNS if covered else None, "screen": i % SCREEN_DESIGNS}
    with open(os.path.join(HERE, "canvases.json"), "w") as out:
        json.dump({"order": order, "registry": registry, "home": home, "pictures": pictures}, out, indent=1)
        out.write("\n")


if __name__ == "__main__":
    main()
