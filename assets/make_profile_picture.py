"""Draws the bot's profile picture: a white clapperboard and an amber magnifying glass on a
violet-to-blue background. Everything stays inside the central circle, because Telegram shows
profile pictures as circles. Drawn at 4x and scaled down for smooth edges."""
import sys
from pathlib import Path
from PIL import Image, ImageChops, ImageDraw, ImageFilter

OUT = Path(sys.argv[1])
S = 4                      # supersampling factor
W = H = 640
VIOLET, BLUE = (124, 58, 237), (37, 99, 235)
WHITE, INK = (255, 255, 255, 255), (30, 27, 75, 255)
AMBER = (251, 191, 36, 255)


def sc(value):
    return int(round(value * S))


def background():
    size = (sc(W), sc(H))
    vertical = Image.linear_gradient("L").resize(size)
    horizontal = vertical.rotate(90).resize(size)
    diagonal = ImageChops.add(vertical, horizontal, scale=2.0)   # (x + y) / 2: top-left to bottom-right
    return Image.composite(Image.new("RGB", size, BLUE), Image.new("RGB", size, VIOLET), diagonal).convert("RGBA")


def striped_bar(width, height, radius, corners=(True, True, True, True), stripe=30, gap=30, slant=24):
    """A white bar with dark diagonal stripes, clipped to its rounded shape."""
    w, h = sc(width), sc(height)
    bar = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    ImageDraw.Draw(bar).rounded_rectangle([0, 0, w - 1, h - 1], radius=sc(radius), fill=WHITE, corners=corners)
    stripes = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(stripes)
    x = -sc(slant) - sc(stripe)
    while x < w + sc(slant):
        draw.polygon([(x, h), (x + sc(stripe), h), (x + sc(stripe) + sc(slant), 0), (x + sc(slant), 0)], fill=INK)
        x += sc(stripe + gap)
    stripes.putalpha(ImageChops.multiply(stripes.getchannel("A"), bar.getchannel("A")))
    bar.alpha_composite(stripes)
    return bar


def layer():
    return Image.new("RGBA", (sc(W), sc(H)), (0, 0, 0, 0))


def clapperboard():
    board = layer()
    left, top, right, bottom = 168, 262, 468, 462
    # Slate body, with a striped band along its top edge.
    ImageDraw.Draw(board).rounded_rectangle([sc(left), sc(top), sc(right), sc(bottom)], radius=sc(24), fill=WHITE)
    board.alpha_composite(striped_bar(right - left, 46, 24, corners=(True, True, False, False)), (sc(left), sc(top)))
    # Two short "lines of text" on the slate.
    draw = ImageDraw.Draw(board)
    for y, length in ((350, 190), (392, 130)):
        draw.rounded_rectangle([sc(left + 34), sc(y), sc(left + 34 + length), sc(y + 18)], radius=sc(9), fill=(196, 181, 253, 255))
    # Clapper stick, hinged at the slate's top-left corner and raised.
    stick = layer()
    stick.alpha_composite(striped_bar(right - left, 44, 12), (sc(left), sc(top - 48)))
    stick = stick.rotate(15, resample=Image.BICUBIC, center=(sc(left + 4), sc(top - 4)))
    board.alpha_composite(stick)
    return board


def shadow(of, offset=10, blur=14, opacity=80):
    alpha = of.getchannel("A").point(lambda a: a * opacity // 255)
    dark = Image.new("RGBA", of.size, (15, 10, 40, 255))
    dark.putalpha(alpha)
    dark = dark.filter(ImageFilter.GaussianBlur(sc(blur)))
    moved = layer()
    moved.alpha_composite(dark, (0, sc(offset)))
    return moved


def magnifier():
    glass = layer()
    draw = ImageDraw.Draw(glass)
    cx, cy, r, ring = 402, 400, 66, 24
    # Handle first, so the ring covers its inner end; round caps are circles.
    x1, y1, x2, y2, width = cx + 48, cy + 48, cx + 104, cy + 104, 34
    draw.line([sc(x1), sc(y1), sc(x2), sc(y2)], fill=AMBER, width=sc(width))
    draw.ellipse([sc(x2 - width / 2), sc(y2 - width / 2), sc(x2 + width / 2), sc(y2 + width / 2)], fill=AMBER)
    draw.ellipse([sc(cx - r), sc(cy - r), sc(cx + r), sc(cy + r)], fill=(255, 255, 255, 70), outline=AMBER, width=sc(ring))
    # A small highlight on the lens.
    draw.arc([sc(cx - r + 26), sc(cy - r + 26), sc(cx + r - 26), sc(cy + r - 26)], start=200, end=250, fill=(255, 255, 255, 230), width=sc(9))
    return glass


canvas = background()
board = clapperboard()
glass = magnifier()
canvas.alpha_composite(shadow(board))
canvas.alpha_composite(board)
canvas.alpha_composite(shadow(glass, offset=8, blur=10, opacity=90))
canvas.alpha_composite(glass)

picture = canvas.convert("RGB").resize((W, H), Image.LANCZOS)
OUT.mkdir(parents=True, exist_ok=True)
picture.save(OUT / "profile-picture-640.png", optimize=True)

# Previews: how Telegram shows it, as a circle, at full size and at chat-list size.
mask = Image.new("L", (W * S, H * S), 0)
ImageDraw.Draw(mask).ellipse([0, 0, W * S - 1, H * S - 1], fill=255)
mask = mask.resize((W, H), Image.LANCZOS)
sheet = Image.new("RGB", (W + 40 + 160 + 40 + 64 + 40, H + 40), (241, 245, 249))
sheet.paste(picture, (20, 20), mask)
small = picture.resize((160, 160), Image.LANCZOS)
sheet.paste(small, (W + 40, 20), mask.resize((160, 160), Image.LANCZOS))
tiny = picture.resize((64, 64), Image.LANCZOS)
sheet.paste(tiny, (W + 40 + 160 + 40, 20), mask.resize((64, 64), Image.LANCZOS))
sheet.save(OUT / "preview-as-circle.png")
print("wrote", OUT / "profile-picture-640.png", "and", OUT / "preview-as-circle.png")
