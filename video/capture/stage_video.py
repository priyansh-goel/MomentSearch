"""Stage two fresh accounts for the recorded product video, without touching the stage presets.

    cd server && uv run python ../video/capture/stage_video.py

- "Review Studio": the 22-video demo library (footage reused, so it's quick), real asks for history,
  credit trimmed to ~$0.06 with real asks so adding one more video hits the 402.
- "Apex Components": a business with the $5 signup credit, for the Live scene.

Neither account gets a preset key, so the stage's demo/business/reviewer presets stay as they are.
Prints the two account ids as JSON on the last line. Hide them afterwards with stage_demo.py hide.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

SERVER = Path(__file__).resolve().parents[2] / "server"
sys.path.insert(0, str(SERVER))
sys.path.insert(0, str(SERVER / "scripts"))

import stage_demo  # noqa: E402

stage_demo.set_preset = lambda name, account_id: None  # keep the stage presets untouched
stage_demo.presets = lambda: {}
stage_demo.TARGET_LEFT_MICRO = 60_000

studio = stage_demo.stage_demo("Review Studio", "studio@momentsearch.test", preset="video")
stage_demo.ensure_stripe_setup()
apex = None if "--studio-only" in sys.argv else stage_demo.create("Apex Components", "ops@apexcomponents.test", kind="business")
print(json.dumps({"studio": studio, "apex": apex}))
