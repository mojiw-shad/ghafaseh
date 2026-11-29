"""Generate warm Ghafaseh PWA icons (SVG + PNG 192, 512, maskable-512, apple-touch-icon)."""
import os
import struct
import zlib

OUT_DIR = os.path.join(os.path.dirname(os.path.dirname(__file__)), "public", "icons")
os.makedirs(OUT_DIR, exist_ok=True)

SVG_ICON = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" rx="96" fill="#FBF4E6"/>
  <!-- Wooden Shelf Backdrop -->
  <rect x="76" y="108" width="360" height="276" rx="22" fill="#4A3022"/>
  <!-- Book Spines -->
  <rect x="104" y="152" width="48" height="206" rx="7" fill="#C0502F"/>
  <rect x="114" y="176" width="28" height="6" rx="3" fill="#FBF4E6" opacity="0.65"/>
  <rect x="158" y="132" width="54" height="226" rx="7" fill="#6E8B6F"/>
  <rect x="169" y="158" width="32" height="6" rx="3" fill="#FBF4E6" opacity="0.65"/>
  <rect x="218" y="164" width="46" height="194" rx="7" fill="#E0A33A"/>
  <rect x="228" y="186" width="26" height="6" rx="3" fill="#3B2A20" opacity="0.5"/>
  <rect x="270" y="142" width="52" height="216" rx="7" fill="#5B7C99"/>
  <rect x="280" y="168" width="32" height="6" rx="3" fill="#FBF4E6" opacity="0.65"/>
  <g transform="translate(334 156) rotate(-7 24 100)">
    <rect x="0" y="0" width="48" height="202" rx="7" fill="#A9714B"/>
    <rect x="10" y="24" width="28" height="6" rx="3" fill="#FBF4E6" opacity="0.65"/>
  </g>
  <!-- Shelf Plank -->
  <rect x="64" y="356" width="384" height="32" rx="10" fill="#8B5A3C"/>
  <rect x="68" y="356" width="376" height="6" rx="3" fill="#A9714B"/>
  <rect x="64" y="382" width="384" height="8" rx="4" fill="#6F4529"/>
</svg>
"""


def write_png(path: str, width: int, height: int, rgba_bytes: bytes) -> None:
    def chunk(tag: bytes, data: bytes) -> bytes:
        return (
            struct.pack("!I", len(data))
            + tag
            + data
            + struct.pack("!I", zlib.crc32(tag + data) & 0xFFFFFFFF)
        )

    raw = bytearray()
    stride = width * 4
    for y in range(height):
        raw.append(0)
        raw.extend(rgba_bytes[y * stride : (y + 1) * stride])

    ihdr = struct.pack("!IIBBBBB", width, height, 8, 6, 0, 0, 0)
    idat = zlib.compress(bytes(raw), 9)
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", idat) + chunk(b"IEND", b"")
    with open(path, "wb") as f:
        f.write(png)


def hex_rgba(h: str, a: int = 255) -> tuple[int, int, int, int]:
    h = h.lstrip("#")
    return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16), a)


def render_icon(size: int, maskable: bool = False) -> bytes:
    bg = hex_rgba("#FBF4E6")
    wood_bg = hex_rgba("#4A3022")
    wood_main = hex_rgba("#8B5A3C")
    wood_top = hex_rgba("#A9714B")
    wood_bot = hex_rgba("#6F4529")
    spines = [
        (0.20, 0.30, 0.095, 0.40, hex_rgba("#C0502F")),
        (0.31, 0.25, 0.105, 0.45, hex_rgba("#6E8B6F")),
        (0.43, 0.32, 0.090, 0.38, hex_rgba("#E0A33A")),
        (0.535, 0.27, 0.100, 0.43, hex_rgba("#5B7C99")),
        (0.65, 0.29, 0.095, 0.41, hex_rgba("#A84327")),
    ]
    stripe_light = hex_rgba("#FBF4E6")

    buf = bytearray(size * size * 4)
    # Fill cream background
    for i in range(0, len(buf), 4):
        buf[i : i + 4] = bytes(bg)

    scale = 0.76 if maskable else 1.0
    offset = (1.0 - scale) / 2.0

    def fill_rect(nx: float, ny: float, nw: float, nh: float, col: tuple[int, int, int, int]) -> None:
        x0 = max(0, int((offset + nx * scale) * size))
        y0 = max(0, int((offset + ny * scale) * size))
        x1 = min(size, int((offset + (nx + nw) * scale) * size))
        y1 = min(size, int((offset + (ny + nh) * scale) * size))
        cbytes = bytes(col)
        for y in range(y0, y1):
            row = y * size * 4
            for x in range(x0, x1):
                idx = row + x * 4
                buf[idx : idx + 4] = cbytes

    # Wood cabinet backdrop
    fill_rect(0.15, 0.21, 0.70, 0.54, wood_bg)
    # Spines + top decorative bands
    for sx, sy, sw, sh, scol in spines:
        fill_rect(sx, sy, sw, sh, scol)
        fill_rect(sx + sw * 0.2, sy + 0.045, sw * 0.6, 0.015, stripe_light)
        fill_rect(sx + sw * 0.2, sy + sh - 0.06, sw * 0.6, 0.012, stripe_light)
    # Shelf plank
    fill_rect(0.125, 0.695, 0.75, 0.062, wood_main)
    fill_rect(0.13, 0.695, 0.74, 0.014, wood_top)
    fill_rect(0.125, 0.745, 0.75, 0.014, wood_bot)
    return bytes(buf)


def main() -> None:
    with open(os.path.join(OUT_DIR, "favicon.svg"), "w", encoding="utf-8") as f:
        f.write(SVG_ICON)
    write_png(os.path.join(OUT_DIR, "icon-192.png"), 192, 192, render_icon(192, False))
    write_png(os.path.join(OUT_DIR, "apple-touch-icon.png"), 180, 180, render_icon(180, False))
    write_png(os.path.join(OUT_DIR, "icon-512.png"), 512, 512, render_icon(512, False))
    write_png(os.path.join(OUT_DIR, "icon-maskable-512.png"), 512, 512, render_icon(512, True))
    print("Generated icons in", OUT_DIR)


if __name__ == "__main__":
    main()
