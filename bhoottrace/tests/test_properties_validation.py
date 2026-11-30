"""Property test: rejected check-ins never change the Ledger.

One DeskServer per test class, on port 0 with a temporary SQLite file.
"""

import json
import unittest

from hypothesis import HealthCheck, given, settings
from hypothesis import strategies as st

import support

FIELDS = ("page", "slip", "guest", "fault")
STRING_FIELDS = ("page", "slip", "guest")
VALID_FAULTS = ("send-receipt", "after-writing")

valid_text = st.text(min_size=1, max_size=150)
valid_fault = st.sampled_from(VALID_FAULTS)

# Values that are never a 1-to-150 character string.
non_string = st.one_of(
    st.none(), st.booleans(), st.integers(), st.floats(allow_nan=False),
    st.lists(st.integers(), max_size=3), st.dictionaries(st.text(max_size=3), st.integers(), max_size=2),
)
bad_text = st.one_of(st.just(""), st.text(min_size=151, max_size=300), non_string)
bad_fault = st.one_of(st.text(max_size=40).filter(lambda s: s not in VALID_FAULTS), non_string)


@st.composite
def valid_payload(draw):
    return {
        "page": draw(valid_text),
        "slip": draw(st.one_of(st.sampled_from(["K-07", "K-08"]), valid_text)),
        "guest": draw(valid_text),
        "fault": draw(valid_fault),
    }


def encode(obj):
    return json.dumps(obj).encode()


def _not_json(raw):
    try:
        json.loads(raw)
    except (json.JSONDecodeError, UnicodeDecodeError):
        return True
    return False


@st.composite
def missing_field_body(draw):
    payload = draw(valid_payload())
    drop = draw(st.sets(st.sampled_from(FIELDS), min_size=1))
    return encode({k: v for k, v in payload.items() if k not in drop})


@st.composite
def bad_string_body(draw):
    payload = draw(valid_payload())
    for name in draw(st.sets(st.sampled_from(STRING_FIELDS), min_size=1)):
        payload[name] = draw(bad_text)
    return encode(payload)


@st.composite
def bad_fault_body(draw):
    payload = draw(valid_payload())
    payload["fault"] = draw(bad_fault)
    return encode(payload)


@st.composite
def oversized_body(draw):
    payload = draw(valid_payload())
    raw = encode(payload)
    pad = draw(st.integers(min_value=8193, max_value=12000)) - len(raw)
    # Whitespace padding keeps the JSON valid, so only the size makes it invalid.
    return raw + b" " * max(pad, 1)


invalid_body = st.one_of(
    st.just(b""),
    oversized_body(),
    st.binary(min_size=1, max_size=200).filter(_not_json),
    st.one_of(st.lists(st.integers(), max_size=3), st.integers(), st.text(max_size=20),
              st.none(), st.booleans()).map(encode),
    missing_field_body(),
    bad_string_body(),
    bad_fault_body(),
)


class RejectedCheckInsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._desk_cm = support.running_desk()
        cls.desk = cls._desk_cm.__enter__()
        cls.pages = [support.new_page(), support.new_page()]
        for page in cls.pages:
            for slip, guest in (("K-07", "Kiro"), ("K-08", "Anu")):
                result = support.check_in(cls.desk.port, page, slip, guest, "send-receipt")
                assert result is not None and result[0] == 200, result
        cls.seeded = support.all_rows(cls.desk.db_path)
        assert len(cls.seeded) == 4

    @classmethod
    def tearDownClass(cls):
        cls._desk_cm.__exit__(None, None, None)

    # Feature: bhoottrace-opening-scene, Property 4: Rejected check-ins never change the Ledger
    # **Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.7**
    # Also: Feature: guest-who-never-left, Property 9: Only the two Faults are accepted. Validates: Requirements 6.1
    @settings(max_examples=100, deadline=None, suppress_health_check=[HealthCheck.too_slow])
    @given(body=invalid_body)
    def test_rejected_check_in_leaves_ledger_unchanged(self, body):
        before = support.all_rows(self.desk.db_path)
        result = support.post_raw(self.desk.port, body)
        self.assertIsNotNone(result, f"no reply for invalid body {body[:80]!r}")
        status, reply = result
        self.assertEqual(status, 400, f"body {body[:80]!r} got {status}: {reply!r}")
        self.assertIn("error", reply)
        self.assertEqual(support.all_rows(self.desk.db_path), before)
        self.assertEqual(before, self.seeded)


if __name__ == "__main__":
    unittest.main()
