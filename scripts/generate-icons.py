import math
import struct
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / "assets"
ASSETS.mkdir(exist_ok=True)

SIZE = 256
SCALE = 4
HIGH = SIZE * SCALE


def rounded_rect(x, y, left, top, right, bottom, radius):
    if x < left or x > right or y < top or y > bottom:
        return False
    cx = min(max(x, left + radius), right - radius)
    cy = min(max(y, top + radius), bottom - radius)
    return (x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2


def distance_to_segment(px, py, x1, y1, x2, y2):
    dx = x2 - x1
    dy = y2 - y1
    if dx == 0 and dy == 0:
        return math.hypot(px - x1, py - y1)
    t = max(0, min(1, ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy)))
    return math.hypot(px - (x1 + t * dx), py - (y1 + t * dy))


def pixel(x, y):
    if not rounded_rect(x, y, 12, 12, 244, 244, 54):
        return (0, 0, 0, 0)
    red = (140, 21, 21)
    ring = abs(math.hypot(x - 112, y - 110) - 48)
    handle = distance_to_segment(x, y, 148, 146, 202, 200)
    if ring <= 9 or handle <= 10:
        return (255, 248, 238)
    hole = math.hypot(x - 112, y - 110)
    if hole <= 10:
        return (255, 248, 238)
    return (*red, 255)


def chunk(kind, data):
    return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)


def write_png(path, size):
    raw = bytearray()
    for y in range(size):
        raw.append(0)
        for x in range(size):
            raw.extend(pixel((x + 0.5) * HIGH / size, (y + 0.5) * HIGH / size))
    header = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    data = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(bytes(raw), 9)) + chunk(b"IEND", b"")
    path.write_bytes(data)


png_path = ASSETS / "icon.png"
write_png(png_path, SIZE)
png = png_path.read_bytes()
ico = struct.pack("<HHH", 0, 1, 1)
ico += struct.pack("<BBBBHHII", 0, 0, 0, 0, 1, 32, len(png), 22)
(ASSETS / "icon.ico").write_bytes(ico + png)
print(f"Generated {png_path} and {ASSETS / 'icon.ico'}")
