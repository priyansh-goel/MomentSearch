"""Point the app at a throwaway data dir before anything imports settings."""

import os
import tempfile

os.environ["MS_DATA_DIR"] = tempfile.mkdtemp(prefix="ms_test_")
os.environ.setdefault("MS_STRIPE_ENABLED", "1")
# Tests never load the local model. A test that exercises the agent scripts its replies with `model`.
os.environ["MS_ANSWER_BACKEND"] = "extractive"

import pytest  # noqa: E402


class ScriptedModel:
    """Stands in for the local model: each prompt gets a scripted reply, keyed by the instructions it was sent."""

    def __init__(self):
        self.replies, self.calls = {}, []

    def on(self, instructions, reply):
        self.replies[instructions] = reply
        return self

    def __call__(self, instructions, packet, cancel=None):
        self.calls.append((instructions, packet))
        reply = self.replies.get(instructions)
        if reply is None:
            raise ValueError("No scripted reply for this prompt")
        return reply(packet) if callable(reply) else reply


@pytest.fixture
def model(monkeypatch):
    from dataclasses import replace
    from momentsearch import corpus, handover, pitch_facts, scene_search, search_plan, timing
    from momentsearch.engine import answer

    on = replace(search_plan.settings, answer_backend="mlx")
    for module in (corpus, handover, pitch_facts, scene_search, search_plan, timing):
        monkeypatch.setattr(module, "settings", on)
    scripted = ScriptedModel()
    monkeypatch.setattr(answer, "screen_passages", scripted)
    monkeypatch.setattr(answer, "describe_range", lambda *a, **k: "")
    return scripted


def plan(tool, cue, **fields):
    """A planner reply, as the model would return it."""
    return [{"tool": tool, "cue": cue, **fields}]
