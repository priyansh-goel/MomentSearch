"""Point the app at a throwaway data dir before anything imports settings."""

import os
import tempfile

os.environ["MS_DATA_DIR"] = tempfile.mkdtemp(prefix="ms_test_")
os.environ.setdefault("MS_STRIPE_ENABLED", "1")
