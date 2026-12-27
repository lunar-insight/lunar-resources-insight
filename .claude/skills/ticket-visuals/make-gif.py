# Makes a GIF from screenshots, and a picture of six of its frames to check it.
#   python .claude/skills/ticket-visuals/make-gif.py <frames.json> <out.gif> [width]
# frames.json: [["a.png", 1800], ["b.png", 100]], the time in milliseconds, with
# paths relative to the file. The width is 960 px by default. Needs Pillow.
import json
import pathlib
import sys
from concurrent.futures import ProcessPoolExecutor
from functools import partial

from PIL import Image, ImageChops

VIVID_COLORS = 64
HELD_MS = 500
GITHUB_LIMIT_MB = 10


def vivid_mask(image):
    """Pixels with a strong color that is not too dark."""
    _, saturation, value = image.convert('HSV').split()
    return ImageChops.darker(saturation.point(lambda s: 255 * (s > 110)), value.point(lambda v: 255 * (v > 70)))


def colors(image, count, method):
    """RGB values of the palette that suits an image, at most `count` colors."""
    return image.quantize(count, method=method).getpalette('RGB')[:count * 3]


def reduce_colors(image, held):
    """The image in 256 colors, some of them kept for vivid areas however small.
    A held view is dithered: its gradients stay smooth, and its grain does not flicker."""
    # Median cut follows the area of each color and loses small ones. The octree keeps them.
    vivid = Image.composite(image, Image.new('RGB', image.size), vivid_mask(image))
    table = Image.new('P', (1, 1))
    table.putpalette(colors(image, 256 - VIVID_COLORS, Image.Quantize.MEDIANCUT)
                     + colors(vivid, VIVID_COLORS, Image.Quantize.FASTOCTREE))
    return image.quantize(palette=table, dither=Image.Dither.FLOYDSTEINBERG if held else Image.Dither.NONE)


def load_frame(width, path, time):
    image = Image.open(path).convert('RGB')
    size = (width, round(image.height * width / image.width))
    return reduce_colors(image.resize(size, Image.Resampling.LANCZOS), held=time >= HELD_MS)


def check_picture(gif):
    """Six frames spread over the GIF, two per row."""
    sheet = Image.new('RGB', (gif.width * 2, gif.height * 3))
    for place in range(6):
        gif.seek(round(place * (gif.n_frames - 1) / 5))
        sheet.paste(gif.convert('RGB'), (place % 2 * gif.width, place // 2 * gif.height))
    return sheet


def main(arguments):
    if len(arguments) not in (2, 3):
        sys.exit('Usage: python make-gif.py <frames.json> <out.gif> [width]')
    source, out = map(pathlib.Path, arguments[:2])
    width = int(arguments[2]) if len(arguments) == 3 else 960
    listed = json.loads(source.read_text(encoding='utf-8'))
    paths, times = [source.parent / name for name, _ in listed], [time for _, time in listed]

    with ProcessPoolExecutor(4) as pool:
        first, *others = pool.map(partial(load_frame, width), paths, times)
    first.save(out, save_all=True, append_images=others, duration=times, loop=0)

    check = out.with_name(f'{out.stem}-check.png')
    with Image.open(out) as gif:
        check_picture(gif).save(check)
    size = out.stat().st_size / 1e6
    print(f'{out}: {len(paths)} frames, {sum(times) / 1000:.1f} s, {size:.1f} MB')
    print(f'{check}: look at it before showing the GIF')
    if size > GITHUB_LIMIT_MB:
        print(f'Over the {GITHUB_LIMIT_MB} MB GitHub accepts: use fewer frames or a smaller width')


if __name__ == '__main__':
    main(sys.argv[1:])
