"""Property test: distinct operations are never collapsed (Requirements 5.3, 5.4).

One DeskServer per class, started on port 0 with a temporary SQLite file
(support.running_desk). Each Hypothesis example creates a fresh Page_Id through
POST /api/scenarios and issues its Slip_Ids through POST /api/slips, so examples
never see each other's rows. Every request is a Scenario_Request (?scenario=1).

The key case is several slips that carry the same guest name. A "fix" that removes
Entries with matching names would pass a single-slip test but fail here.
"""

import http.client
import json
import unittest
from contextlib import ExitStack
from urllib.parse import quote

from hypothesis import example, given, settings, strategies as st

from support import HOST, TIMEOUT, all_rows, get, running_desk

FAULT_SEND = "send-receipt"
FAULT_AFTER = "after-writing"
# The Scenario_Issuer kinds of Requirement 3.7, written out so the test does not
# depend on the server's own constants.
KINDS = ("incident", "reconstruction", "replay")

# Guest names the Validator accepts: 1 to 150 characters. Surrogates (Cs) cannot be
# stored as UTF-8 and control characters (Cc) are excluded to keep values printable.
guest_names = st.text(
    alphabet=st.characters(blacklist_categories=("Cs", "Cc")),
    min_size=1,
    max_size=150,
)
faults = st.sampled_from([FAULT_SEND, FAULT_AFTER])


def post_flagged(port, path, obj):
    """POST a JSON object to path?scenario=1.

    Return (status, parsed body), or None when the server closes the connection
    without a reply (the Lost_Reply of an `after-writing` check-in).
    """
    conn = http.client.HTTPConnection(HOST, port, timeout=TIMEOUT)
    try:
        conn.request("POST", path + "?scenario=1", body=json.dumps(obj).encode(),
                     headers={"Content-Type": "application/json"})
        try:
            response = conn.getresponse()
        except http.client.RemoteDisconnected:
            return None
        return response.status, json.loads(response.read())
    finally:
        conn.close()


def carbon_flagged(port, page):
    """Read the Carbon_Reader for page as a Scenario_Request; return the parsed list."""
    status, _, raw = get(port, "/api/carbon?scenario=1&page=" + quote(page, safe=""))
    if status != 200:
        raise AssertionError(f"carbon read returned {status}: {raw!r}")
    return json.loads(raw)


@st.composite
def distinct_op_plans(draw):
    """Draw a scenario kind, one (guest, fault) per slip, and the order the slips are sent.

    Names come from a pool of 1 to 3, so most examples with two or more slips share
    a guest name between different Slip_Ids.
    """
    kind = draw(st.sampled_from(KINDS))
    names = draw(st.lists(guest_names, min_size=1, max_size=3, unique=True))
    count = draw(st.integers(1, 8))
    ops = draw(st.lists(st.tuples(st.sampled_from(names), faults),
                        min_size=count, max_size=count))
    order = draw(st.permutations(range(count)))
    return kind, ops, order


class DistinctOperationPropertyTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._stack = ExitStack()
        cls.desk = cls._stack.enter_context(running_desk())

    @classmethod
    def tearDownClass(cls):
        cls._stack.close()

    # Feature: guest-who-never-left, Property 7: Distinct operations are never collapsed
    # **Validates: Requirements 5.3, 5.4**
    @settings(max_examples=100, deadline=None)
    @given(plan=distinct_op_plans())
    # The story's unsafe retry: the first check-in loses its reply, and the second
    # uses a new Slip_Id for the same guest. Both Entries must stay.
    @example(plan=("incident", [("Mrs. Rao", FAULT_AFTER), ("Mrs. Rao", FAULT_SEND)], [0, 1]))
    def test_distinct_slips_are_never_collapsed(self, plan):
        """Requirements 5.3 and 5.4.

        For any set of distinct issued Slip_Ids sent once each on one issued Page_Id,
        with any guest names (often shared) and either Fault, the Ledger holds exactly
        one Entry per Slip_Id, each with the guest sent on that slip, and the Entries
        have pairwise distinct Receipts.
        """
        kind, ops, order = plan
        port = self.desk.port

        status, body = post_flagged(port, "/api/scenarios", {"kind": kind})
        self.assertEqual(status, 200, body)
        page = body["page"]

        slips = []
        for _ in ops:
            status, body = post_flagged(port, "/api/slips", {"page": page})
            self.assertEqual(status, 200, body)
            slips.append(body["slip"])
        self.assertEqual(len(set(slips)), len(slips), f"Slip_Issuer repeated a slip: {slips}")
        sent = {slip: guest for slip, (guest, _) in zip(slips, ops)}

        replied = {}
        for index in order:
            slip, (guest, fault) = slips[index], ops[index]
            result = post_flagged(port, "/api/check-in",
                                  {"page": page, "slip": slip, "guest": guest, "fault": fault})
            if fault == FAULT_AFTER:
                self.assertIsNone(result, f"after-writing should lose the reply, got {result!r}")
                continue
            self.assertIsNotNone(result, "send-receipt should return a reply")
            status, body = result
            self.assertEqual(status, 200, body)
            self.assertEqual((body["page"], body["slip"], body["guest"]), (page, slip, guest))
            replied[slip] = body["receipt"]

        rows = [r for r in all_rows(self.desk.db_path) if r["page"] == page]
        # Exactly one Entry per distinct Slip_Id: no slip missing, none duplicated, no extras.
        self.assertEqual(sorted(r["slip"] for r in rows), sorted(slips), rows)
        # Each Entry keeps the guest sent on its own slip (Requirement 5.4).
        self.assertEqual({r["slip"]: r["guest"] for r in rows}, sent, rows)
        receipts = [r["receipt"] for r in rows]
        self.assertEqual(len(set(receipts)), len(receipts), f"shared Receipt: {rows}")
        by_slip = {r["slip"]: r["receipt"] for r in rows}
        for slip, receipt in replied.items():
            self.assertEqual(receipt, by_slip[slip], f"reply Receipt differs for {slip}")

        # The Carbon_Reader shows the same Entries the Ledger file holds.
        self.assertEqual(carbon_flagged(port, page), rows)


if __name__ == "__main__":
    unittest.main()
