# One-off: python make-suits.py  ->  public/suits/{H,K,P,T}.png (pixel-art versions of the Bela online suit drawings).
# Downsizes to a small grid, cuts the palette, smooths speckle, makes alpha hard and adds a 1px dark outline,
# so the sprites stay crisp when scaled up with image-rendering: pixelated.
import sys
from pathlib import Path
from PIL import Image, ImageFilter

SRC = Path(sys.argv[1] if len(sys.argv) > 1 else Path.home() / 'Desktop/bela online/public/suits')
OUT = Path(__file__).parent / 'public/suits'
SIZE, COLORS, OUTLINE = 24, 6, (5, 10, 20, 255)

for s in 'HKPT':
    big = Image.open(SRC / f'{s}.png').convert('RGBA')
    im = big.resize((SIZE - 2, SIZE - 2), Image.Resampling.BOX)  # leave room for the outline
    alpha = im.getchannel('A').point(lambda a: 255 if a >= 110 else 0)
    rgb = im.convert('RGB').quantize(COLORS, method=Image.Quantize.MEDIANCUT).convert('RGB').filter(ImageFilter.ModeFilter(3))
    rgb.putalpha(alpha)
    out = Image.new('RGBA', (SIZE, SIZE))
    out.paste(rgb, (1, 1))
    px = out.load()
    solid = {(x, y) for x in range(SIZE) for y in range(SIZE) if px[x, y][3]}
    for x in range(SIZE):
        for y in range(SIZE):
            if (x, y) not in solid and any((x + dx, y + dy) in solid for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1))):
                px[x, y] = OUTLINE
    out.save(OUT / f'{s}.png')
    print(s, 'ok')
