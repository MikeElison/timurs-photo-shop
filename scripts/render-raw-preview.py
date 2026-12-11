import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / ".raw-preview-packages"))

try:
    import rawpy
    from PIL import Image
except ImportError:
    sys.exit(2)


def render(source, destination):
    if sys.platform == "linux":
        import resource

        # Bound the decoder separately from the Next.js process.
        _, hard_limit = resource.getrlimit(resource.RLIMIT_AS)
        memory_limit = 384 * 1024**2
        if hard_limit != resource.RLIM_INFINITY:
            memory_limit = min(memory_limit, hard_limit)
        resource.setrlimit(resource.RLIMIT_AS, (memory_limit, memory_limit))

    with rawpy.RawPy() as raw:
        raw.open_file(source)
        width, height = raw.sizes.raw_width, raw.sizes.raw_height
        if width <= 0 or height <= 0 or width * height > 80_000_000:
            sys.exit(3)
        raw.unpack()
        rgb = raw.postprocess(
            half_size=True, use_camera_wb=True, output_color=rawpy.ColorSpace.sRGB, output_bps=8
        )

    preview = Image.fromarray(rgb)
    preview.thumbnail((1600, 1600), Image.Resampling.LANCZOS)
    preview.save(destination, "JPEG", quality=95)


if __name__ == "__main__":
    try:
        render(sys.argv[1], sys.argv[2])
    except Exception:
        # Keep original file names, metadata and decoder diagnostics out of logs.
        sys.exit(1)
