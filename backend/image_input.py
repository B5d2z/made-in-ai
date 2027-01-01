"""Image formats used by the training, detection and vision pipelines."""
from contextlib import contextmanager
import warnings

from PIL import Image
import psutil


@contextmanager
def open_image(filename):
    with warnings.catch_warnings():
        warnings.simplefilter("error", Image.DecompressionBombWarning)
        image = Image.open(filename, formats=("PNG", "JPEG", "WEBP", "BMP", "GIF"))
    with image:
        width, height = image.size
        # RGB conversion, orientation and resizing may coexist with the decoded source.
        if width * height * 16 > psutil.virtual_memory().available // 2:
            raise ValueError("Insufficient memory to decode this image. Resize it before importing.")
        yield image
