from momentsearch.engine.answer import _decode_object


def test_model_json_that_stops_before_its_last_brackets_is_closed():
    # The planner once ended a correct plan one brace short.
    assert _decode_object('{"items":[{"tool":"find_many","filters":[{"cue":"Tamil"}]}]') == {
        "items": [{"tool": "find_many", "filters": [{"cue": "Tamil"}]}]}
    # Brackets and escaped quotes inside strings are not structure.
    assert _decode_object('{"items":[{"quote":"a [b] \\"c}\\""}') == {"items": [{"quote": 'a [b] "c}"'}]}
    # Complete objects ignore trailing prose.
    assert _decode_object('{"items":[]} Done.') == {"items": []}


def test_model_json_cut_inside_a_string_keeps_only_complete_values():
    # A runaway list is cut back to its complete entries; a half-written value is dropped with its key.
    assert _decode_object('{"items":[{"tool":"compare","subjects":["Beyond Snack","TagZ Fo') == {
        "items": [{"tool": "compare", "subjects": ["Beyond Snack"]}]}
    assert _decode_object('{"items":[{"tool":"find","query":"half a sen') == {"items": [{"tool": "find"}]}
    assert _decode_object('{"items":[{"tool":"find","que') == {"items": [{"tool": "find"}]}
    # Nothing complete survives: callers find no "items" and fall back.
    assert _decode_object('{"ite') == {}


def test_generation_stops_when_the_first_object_closes():
    from momentsearch.engine.answer import _ObjectEnd

    watch = _ObjectEnd()
    # Brackets in prose before the object, or inside strings, are not structure.
    chunks = ['Plan [draft]: ', '{"items":[{"quote":"a } ] \\"b"', '}]}', ', {"items":[]}']
    assert [watch.feed(c) for c in chunks] == [False, False, True, True]
