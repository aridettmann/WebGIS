"""Makes the Web GIS app icon (owner, 3 Dec 2026: "can you make a cool icon for it").

    python tools/qgis_python.py tools/coworker/icon/make_icon.py

A white wind turbine on a teal-to-blue map tile with faint contour lines, standing on an amber map-pin ring. The shape is
defined once here and written both as SVG (the source, webgis.svg; webgis-small.svg is the simplified 16-32 px version:
thicker blades, no contours) and as pixels (drawn 4x larger with Pillow and scaled down), so the two always match.

Writes, next to this file:
    webgis.svg, webgis-small.svg   the sources
    webgis.ico                     16, 24, 32, 48, 64, 128, 256 px (32-bit; 256 px as PNG inside the .ico)
    webgis-256.png                 the large icon as a picture
    webgis-preview.png             every size on light and dark backgrounds, plus 16 and 32 px enlarged, to look at
Needs Pillow (QGIS's Python has it; the ordinary Python here does not), hence tools/qgis_python.py.
"""
import io
import math
import struct
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw

HERE = Path(__file__).resolve().parent
SIZES = [16, 24, 32, 48, 64, 128, 256]
SMALL_UP_TO = 32  # sizes up to this use the simplified drawing

TOP = (13, 148, 136)  # teal
BOTTOM = (30, 58, 138)  # deep blue
WHITE = (255, 255, 255)
AMBER = (251, 191, 36)
CONTOUR = (255, 255, 255, 64)


def design(small):
    """The icon on a 256 x 256 grid: a list of shapes (kind, data, style)."""
    hub = (128.0, 104.0)
    blade_len = 84.0 if not small else 88.0
    shapes = []
    if not small:
        # Contour lines of a hill, low on the tile.
        for k, (y0, amp) in enumerate([(150, 10), (178, 13), (206, 15)]):
            pts = [(x, y0 + amp * math.sin((x / 256) * 2 * math.pi * 1.1 + k * 0.9)) for x in range(-4, 261, 6)]
            shapes.append(("line", pts, {"color": CONTOUR, "width": 5}))
    # The map-pin ring the turbine stands on.
    shapes.append(("ellipse", (128, 214, 46 if not small else 54, 13 if not small else 17), {"outline": AMBER, "width": 9 if not small else 14}))
    # Tower: tapered.
    top_w, base_w = (7, 14) if not small else (12, 22)
    shapes.append(("poly", [(128 - top_w / 2, hub[1]), (128 + top_w / 2, hub[1]), (128 + base_w / 2, 214), (128 - base_w / 2, 214)], {"fill": WHITE}))
    # Three blades, turned a little so it looks like it is moving.
    for i in range(3):
        a = math.radians(-90 + 12 + i * 120)
        d = (math.cos(a), math.sin(a))
        n = (-d[1], d[0])
        L = blade_len
        w = 1.0 if not small else 1.6
        prof = [(9, -5 * w), (0.3 * L, -10 * w), (L, -2 * w), (L + 1, 1 * w), (0.3 * L, 3 * w), (9, 5 * w)]
        pts = [(hub[0] + r * d[0] + o * n[0], hub[1] + r * d[1] + o * n[1]) for r, o in prof]
        shapes.append(("poly", pts, {"fill": WHITE}))
    shapes.append(("circle", (hub[0], hub[1], 12 if not small else 17), {"fill": WHITE}))
    shapes.append(("circle", (hub[0], hub[1], 5 if not small else 7), {"fill": BOTTOM}))
    return shapes


RADIUS = 56


def rgba(c):
    return f"rgba({c[0]},{c[1]},{c[2]},{c[3] / 255:.2f})" if len(c) == 4 else f"#{c[0]:02x}{c[1]:02x}{c[2]:02x}"


def svg(small):
    out = [
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="256" height="256">',
        "<title>Web GIS</title>",
        f'<defs><linearGradient id="g" x1="0" y1="0" x2="0.6" y2="1"><stop offset="0" stop-color="{rgba(TOP)}"/>'
        f'<stop offset="1" stop-color="{rgba(BOTTOM)}"/></linearGradient>'
        f'<clipPath id="c"><rect width="256" height="256" rx="{RADIUS}"/></clipPath></defs>',
        f'<rect width="256" height="256" rx="{RADIUS}" fill="url(#g)"/>',
        '<g clip-path="url(#c)">',
    ]
    f = lambda v: f"{v:.1f}".rstrip("0").rstrip(".")
    for kind, data, st in design(small):
        if kind == "line":
            out.append(f'<polyline points="{" ".join(f"{f(x)},{f(y)}" for x, y in data)}" fill="none" stroke="{rgba(st["color"])}" stroke-width="{st["width"]}" stroke-linecap="round"/>')
        elif kind == "poly":
            out.append(f'<polygon points="{" ".join(f"{f(x)},{f(y)}" for x, y in data)}" fill="{rgba(st["fill"])}"/>')
        elif kind == "circle":
            out.append(f'<circle cx="{f(data[0])}" cy="{f(data[1])}" r="{f(data[2])}" fill="{rgba(st["fill"])}"/>')
        elif kind == "ellipse":
            out.append(f'<ellipse cx="{f(data[0])}" cy="{f(data[1])}" rx="{f(data[2])}" ry="{f(data[3])}" fill="none" stroke="{rgba(st["outline"])}" stroke-width="{st["width"]}"/>')
    out.append("</g></svg>")
    return "\n".join(out) + "\n"


def render(size, small):
    """Draws at 4x (at least 1024 px) and scales down: smooth edges at every size."""
    big = max(1024, size * 4)
    s = big / 256
    # Background: the gradient, cut to a rounded square.
    grad = Image.new("RGBA", (big, big))
    gd = ImageDraw.Draw(grad)
    for y in range(big):
        t = min(1.0, max(0.0, y / big))
        gd.line([(0, y), (big, y)], fill=tuple(round(TOP[i] + (BOTTOM[i] - TOP[i]) * t) for i in range(3)) + (255,))
    mask = Image.new("L", (big, big), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, big - 1, big - 1], radius=RADIUS * s, fill=255)
    img = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    img.paste(grad, (0, 0), mask)
    layer = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    for kind, data, st in design(small):
        if kind == "line":
            d.line([(x * s, y * s) for x, y in data], fill=st["color"], width=round(st["width"] * s), joint="curve")
        elif kind == "poly":
            d.polygon([(x * s, y * s) for x, y in data], fill=st["fill"])
        elif kind == "circle":
            cx, cy, r = (v * s for v in data)
            d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=st["fill"])
        elif kind == "ellipse":
            cx, cy, rx, ry = (v * s for v in data)
            d.ellipse([cx - rx, cy - ry, cx + rx, cy + ry], outline=st["outline"], width=round(st["width"] * s))
    layer.putalpha(ImageChops.multiply(layer.getchannel("A"), mask))  # cut to the rounded square
    img = Image.alpha_composite(img, layer)
    return img.resize((size, size), Image.LANCZOS)


def dib(img):
    """A 32-bit BMP entry for an .ico (bottom-up BGRA plus an all-zero AND mask)."""
    w, h = img.size
    px = img.tobytes("raw", "BGRA")
    rows = [px[y * w * 4:(y + 1) * w * 4] for y in range(h)]
    mask_row = ((w + 31) // 32) * 4
    header = struct.pack("<IiiHHIIiiII", 40, w, h * 2, 1, 32, 0, w * h * 4 + mask_row * h, 0, 0, 0, 0)
    return header + b"".join(reversed(rows)) + b"\0" * (mask_row * h)


def ico(images):
    entries, blobs = [], []
    offset = 6 + 16 * len(images)
    for img in images:
        w = img.size[0]
        if w >= 256:
            buf = io.BytesIO()
            img.save(buf, "PNG", optimize=True)
            blob = buf.getvalue()
        else:
            blob = dib(img)
        entries.append(struct.pack("<BBBBHHII", w % 256, w % 256, 0, 0, 1, 32, len(blob), offset))
        blobs.append(blob)
        offset += len(blob)
    return struct.pack("<HHH", 0, 1, len(images)) + b"".join(entries) + b"".join(blobs)


def preview(images):
    pad = 24
    zoom = [(16, 8), (32, 4)]
    width = pad + sum(i.size[0] + pad for i in images) + sum(z * f + pad for z, f in zoom)
    height = pad * 2 + 256
    sheet = Image.new("RGBA", (width, height * 2), (0, 0, 0, 0))
    for row, bg in enumerate([(246, 246, 246, 255), (32, 32, 32, 255)]):
        band = Image.new("RGBA", (width, height), bg)
        x = pad
        for img in images:
            band.alpha_composite(img, (x, pad + 256 - img.size[0]))
            x += img.size[0] + pad
        for size, factor in zoom:
            img = next(i for i in images if i.size[0] == size).resize((size * factor, size * factor), Image.NEAREST)
            band.alpha_composite(img, (x, pad + 256 - img.size[0]))
            x += img.size[0] + pad
        sheet.paste(band, (0, row * height))
    return sheet


def main():
    (HERE / "webgis.svg").write_text(svg(False), encoding="utf-8")
    (HERE / "webgis-small.svg").write_text(svg(True), encoding="utf-8")
    images = [render(n, n <= SMALL_UP_TO) for n in SIZES]
    (HERE / "webgis.ico").write_bytes(ico(images))
    images[-1].save(HERE / "webgis-256.png", optimize=True)
    preview(images).save(HERE / "webgis-preview.png", optimize=True)
    for name in ("webgis.ico", "webgis-256.png", "webgis-preview.png", "webgis.svg", "webgis-small.svg"):
        print(f"{name}: {(HERE / name).stat().st_size:,} bytes")


if __name__ == "__main__":
    main()
