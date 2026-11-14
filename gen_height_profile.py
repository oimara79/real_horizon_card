"""Command-line entry point for the Home Assistant horizon profile generator."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent / "custom_components" / "horizon_profile"))

from gen_height_profile import main


if __name__ == "__main__":
    main()
