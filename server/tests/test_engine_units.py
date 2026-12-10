"""Fast engine tests: pure logic only (no models, no Qdrant, no network)."""

from momentsearch.engine import answer, indexer, vectors


def test_tokenize_folds_case_plurals_contractions_and_hindi():
    toks = vectors.tokenize("What's the battery life of Meta’s glasses? बैटरी लाइफ कितनी है")
    assert toks == ["battery", "life", "meta", "glass", "बैटरी", "लाइफ", "कितनी"]


def test_currency_adds_price_term():
    assert "price" in vectors.tokenize("The keyboard is $50.")
    assert "price" in vectors.tokenize("how much does it cost")
    assert "price" not in vectors.tokenize("battery life")


def test_bm25_sparse_is_stable_and_saturates():
    a = vectors.bm25_sparse("battery battery life")
    b = vectors.bm25_sparse("battery battery life")
    assert a.indices == b.indices and a.values == b.values  # crc32, not hash(): same across processes
    w = dict(zip(a.indices, a.values))
    assert w[vectors._hash("battery")] > w[vectors._hash("life")]
    q = vectors.bm25_sparse("battery life", query=True)
    assert set(q.values) == {1.0}


def test_point_ids_are_deterministic_uuids():
    assert vectors.point_id("vid_x", 3) == vectors.point_id("vid_x", 3)
    assert vectors.point_id("vid_x", 3) != vectors.point_id("vid_x", 4)


def test_segments_fold_short_tail():
    segs = indexer._segments(481.9, 8)
    assert len(segs) == 60 and segs[-1] == (472, 481.9)  # 1.9 s tail joins the last segment
    segs = indexer._segments(484.5, 8)
    assert len(segs) == 61 and segs[-1] == (480, 484.5)
    assert indexer._segments(5.0, 8) == [(0, 5.0)]


def test_think_filter_strips_split_tags():
    f = answer._ThinkFilter()
    out = "".join(f.feed(x) for x in ["Hi <thi", "nk>secret</th", "ink> there [1]."]) + f.flush()
    assert out == "Hi  there [1]."


def test_citations_parse_groups_and_ignore_unknown():
    assert answer._citations("A [2]. B [1, 3][2]. C [9].", {1, 2, 3}) == [2, 1, 3]


def test_backfill_cites_only_clear_matches():
    from momentsearch.engine.answer import backfill_citations

    moments = [{"n": 1, "title": "New Tesla Roadster"}, {"n": 2, "title": "Razer Reclusa x Mini 65"}]
    transcripts = {1: "Tesla claims the Roadster hits 60 miles an hour in 0.81 seconds", 2: "hot-swappable switches on a $50 keyboard"}
    text = ("Tesla claims the Roadster reaches 60 miles an hour in 0.81 seconds. "
            "The keyboard has hot-swappable switches [2]. The clips don't say anything else.")
    out = backfill_citations(text, moments, transcripts)
    assert out.startswith("Tesla claims the Roadster reaches 60 miles an hour in 0.81 seconds [1]. ")
    assert out.count("[2]") == 1  # already cited, left alone
    assert out.endswith("The clips don't say anything else.")  # matches nothing, stays uncited


def test_worker_waits_while_an_answer_is_generating(monkeypatch):
    import threading
    import time

    from momentsearch import gpu

    monkeypatch.setattr(gpu, "MAX_WAIT_S", 5.0)
    assert gpu.yield_to_answers() == 0.0  # nothing answering: no wait
    with gpu.answering():
        assert gpu.busy()
        done = threading.Event()
        threading.Thread(target=lambda: (time.sleep(0.3), done.set())).start()
        waited = {}
        t = threading.Thread(target=lambda: waited.setdefault("s", gpu.yield_to_answers()))
        t.start()
        done.wait()
    t.join(2)
    assert not gpu.busy()
    assert 0.25 <= waited["s"] < 2.0  # waited for the answer, then went on
