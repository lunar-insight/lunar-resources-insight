# Tests of make-gif.py. Needs Pillow.
#   python .claude/skills/ticket-visuals/make-gif.test.py
import contextlib
import importlib.util
import io
import json
import pathlib
import runpy
import tempfile
import unittest
from unittest import mock

from PIL import Image

spec = importlib.util.spec_from_file_location('make_gif', pathlib.Path(__file__).with_name('make-gif.py'))
make_gif = importlib.util.module_from_spec(spec)
spec.loader.exec_module(make_gif)

YELLOW = (253, 231, 37)


def busy_gray(size=(200, 100)):
    """Many slightly tinted grays, which fill a palette on their own."""
    image = Image.new('RGB', size)
    image.putdata([(40 + x + y % 7, 40 + x + y % 11, 40 + x + y % 13) for y in range(size[1]) for x in range(size[0])])
    return image


class InlinePool:
    """Stands for the process pool, which cannot load a module built by the test."""

    def __init__(self, *_):
        self.map = map

    def __enter__(self):
        return self

    def __exit__(self, *_):
        return False


class ReduceColors(unittest.TestCase):
    def test_keeps_a_small_vivid_area(self):
        image = busy_gray()
        image.paste(YELLOW, (10, 10, 14, 14))
        shown = make_gif.reduce_colors(image, held=False).convert('RGB').getpixel((12, 12))
        self.assertLess(max(abs(a - b) for a, b in zip(shown, YELLOW)), 12)

    def test_accepts_an_image_without_vivid_colors(self):
        image = Image.new('RGB', (20, 10), (90, 90, 90))
        self.assertIsNone(make_gif.vivid_mask(image).getbbox())
        self.assertEqual(make_gif.reduce_colors(image, held=False).convert('RGB').getpixel((5, 5)), (90, 90, 90))

    def test_dithers_only_a_held_view(self):
        image = Image.linear_gradient('L').resize((256, 256)).convert('RGB').point(lambda v: v // 2)
        with mock.patch.object(make_gif, 'VIVID_COLORS', 248):
            rows = {held: make_gif.reduce_colors(image, held).convert('L').crop((0, 100, 256, 101)).getcolors() for held in (False, True)}
        self.assertEqual(len(rows[False]), 1)
        self.assertGreater(len(rows[True]), 1)


class Main(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = pathlib.Path(folder.name)
        colors = [(200, 30, 30), (30, 200, 30), (30, 30, 200)]
        for index, color in enumerate(colors):
            Image.new('RGB', (400, 200), color).save(self.folder / f'{index}.png')
        (self.folder / 'frames.json').write_text(json.dumps([['0.png', 500], ['1.png', 100], ['2.png', 900]]), encoding='utf-8')

    def run_main(self, *extra):
        printed = io.StringIO()
        with mock.patch.object(make_gif, 'ProcessPoolExecutor', InlinePool), contextlib.redirect_stdout(printed):
            make_gif.main([str(self.folder / 'frames.json'), str(self.folder / 'out.gif'), *extra])
        return printed.getvalue()

    def test_writes_the_frames_with_their_times(self):
        printed = self.run_main('200')
        with Image.open(self.folder / 'out.gif') as gif:
            self.assertEqual((gif.n_frames, gif.size, gif.info['loop']), (3, (200, 100), 0))
            times = []
            for index in range(3):
                gif.seek(index)
                times.append(gif.info['duration'])
        self.assertEqual(times, [500, 100, 900])
        self.assertIn('3 frames, 1.5 s', printed)
        self.assertNotIn('Over the', printed)
        with Image.open(self.folder / 'out-check.png') as check:
            self.assertEqual(check.size, (400, 300))
            self.assertGreater(check.getpixel((10, 10))[0], 150)
            self.assertGreater(check.getpixel((390, 290))[2], 150)

    def test_is_960_px_wide_by_default(self):
        self.run_main()
        with Image.open(self.folder / 'out.gif') as gif:
            self.assertEqual(gif.size, (960, 480))

    def test_says_when_the_file_is_too_large(self):
        with mock.patch.object(make_gif, 'GITHUB_LIMIT_MB', 0):
            self.assertIn('Over the 0 MB', self.run_main('200'))

    def test_explains_its_arguments(self):
        with mock.patch('sys.argv', ['make-gif.py', 'frames.json']), self.assertRaisesRegex(SystemExit, 'Usage'):
            runpy.run_path(make_gif.__file__, run_name='__main__')


if __name__ == '__main__':
    unittest.main()
