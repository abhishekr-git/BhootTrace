"""Property test: Event pairing per Check_In (Requirements 7.4, 7.5).

One DeskServer per class, started on port 0 with a temporary SQLite file
(support.running_desk). Each Hypothesis example uses a fresh Page_Id, so examples
never see each other's Events. Half the examples use an issued page (POST
/api/scenarios, Slip_Ids from POST /api/slips, each check-in flagged ?scenario=1 or
not); the other half use an unflagged, unissued page with free-form Slip_Ids, which
keeps the baseline behaviour (Requirement 63.5).

A small pool of slips and guest names makes repeats of the same slip (entry-reused)
and a different guest on a used slip (conflict-rejected, HTTP 409) common.

Events are read from the real Ledger file through support.all_events. reply-sent is
written just after the reply bytes go out, so the client can hold its 200 or 409
before that Event exists; the read waits at most SETTLE_SECONDS for replies to land.
"""

import http.client
import json
import time
import unittest
from contextlib import ExitStack

from hypothesis import example, given, settings, strategies as st

from support import HOST, TIMEOUT, all_events, new_page, running_desk

FAULT_SEND = "send-receipt"
FAULT_AFTER = "after-writing"
# Written out so the test does not depend on the server's own constants.
KINDS = ("incident", "reconstruction", "replay")
RECEIVED = "check-in-received"
OUTCOME_KINDS = ("entry-created", "entry-reused", "conflict-rejected")
REPLY_KINDS = ("reply-sent", "reply-withheld", "reply-failed")
SETTLE_SECONDS = 3.0

# Strings the Validator accepts: 1 to 150 characters. Surrogates (Cs) cannot be stored
# as UTF-8 and control characters (Cc) are excluded to keep values printable.
field_text = st.text(
    alphabet=st.characters(blacklist_categories=("Cs", "Cc")),
    min_size=1,
    max_size=150,
)
faults = st.sampled_from([FAULT_SEND, FAULT_AFTER])


def post_json(port, path, obj, flagged):
    """POST a JSON object to path, adding ?scenario=1 when flagged.

    Return (status, parsed body), or None when the server closes the connection
    without a reply (the Lost_Reply of an `after-writing` check-in).
    """
    conn = http.client.HTTPConnection(HOST, port, timeout=TIMEOUT)
    try:
        conn.request("POST", path + ("?scenario=1" if flagged else ""),
                     body=json.dumps(obj).encode(),
                     headers={"Content-Type": "application/json"})
        try:
            response = conn.getresponse()
        except http.client.RemoteDisconnected:
            return None
        return response.status, json.loads(response.read())
    finally:
        conn.close()


@st.composite
def pairing_plans(draw):
    """Draw (kind, slips, ops).

    kind is a Scenario_Issuer kind for an issued page, or None for an unflagged,
    unissued page. For an issued page, slips is how many Slip_Ids to issue; for an
    unissued page it is the list of distinct Slip_Ids to send. Each op is
    (slip index, guest, fault, flagged); flagged is always False on unissued pages.
    """
    kind = draw(st.one_of(st.none(), st.sampled_from(KINDS)))
    count = draw(st.integers(1, 3))
    if kind is None:
        slips = draw(st.lists(field_text, min_size=count, max_size=count, unique=True))
        flags = st.just(False)
    else:
        slips = count
        flags = st.booleans()
    names = draw(st.lists(field_text, min_size=1, max_size=3, unique=True))
    ops = draw(st.lists(
        st.tuples(st.integers(0, count - 1), st.sampled_from(names), faults, flags),
        min_size=1, max_size=8,
    ))
    return kind, slips, ops


class EventPairingPropertyTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._stack = ExitStack()
        cls.desk = cls._stack.enter_context(running_desk())

    @classmethod
    def tearDownClass(cls):
        cls._stack.close()

    def issued_page(self, kind, count):
        """Create an issued Page_Id and issue count Slip_Ids for it; return (page, slips)."""
        port = self.desk.port
        result = post_json(port, "/api/scenarios", {"kind": kind}, flagged=True)
        self.assertEqual(result[0], 200, result)
        page = result[1]["page"]
        slips = []
        for _ in range(count):
            result = post_json(port, "/api/slips", {"page": page}, flagged=True)
            self.assertEqual(result[0], 200, result)
            slips.append(result[1]["slip"])
        return page, slips

    def settled_page_events(self, page):
        """Return the page's Events once every check-in-received has a reply Event.

        Waits at most SETTLE_SECONDS; after that it returns what the Ledger holds.
        """
        deadline = time.monotonic() + SETTLE_SECONDS
        while True:
            events = [e for e in all_events(self.desk.db_path) if e["page"] == page]
            received = {e["id"] for e in events if e["kind"] == RECEIVED}
            replied = {e["request_ref"] for e in events if e["kind"] in REPLY_KINDS}
            if received <= replied or time.monotonic() >= deadline:
                return events
            time.sleep(0.01)

    # Feature: guest-who-never-left, Property 11: Event pairing per Check_In
    # **Validates: Requirements 7.4, 7.5**
    @settings(max_examples=100, deadline=None)
    @given(plan=pairing_plans())
    # The story on an issued page: a Lost_Acknowledgement, the safe retry on the same
    # slip, then a different guest on that slip (409 even with after-writing).
    @example(plan=("incident", 1, [(0, "Mrs. Rao", FAULT_AFTER, True),
                                   (0, "Mrs. Rao", FAULT_SEND, True),
                                   (0, "Mr. Bose", FAULT_AFTER, True)]))
    # Baseline behaviour on an unflagged, unissued page, with a repeat and a conflict.
    @example(plan=(None, ["S-1", "S-2"], [(0, "Asha", FAULT_SEND, False),
                                          (1, "Asha", FAULT_AFTER, False),
                                          (0, "Ravi", FAULT_SEND, False),
                                          (1, "Asha", FAULT_SEND, False)]))
    def test_each_check_in_has_one_outcome_and_at_most_one_reply(self, plan):
        """Requirements 7.4 and 7.5.

        For any sequence of valid Check_Ins (both Faults, repeats of a slip, a
        different guest on a used slip), each check-in-received Event has exactly one
        outcome Event (entry-created, entry-reused or conflict-rejected) whose
        Request_Ref is its Event_Id, and at most one reply Event (reply-sent,
        reply-withheld or reply-failed) with that Request_Ref and the same Slip_Id.
        """
        kind, slips, ops = plan
        port = self.desk.port
        if kind is None:
            page = new_page()
        else:
            page, slips = self.issued_page(kind, slips)

        # Expected outcome per Check_In, from who first used each slip on this page.
        owner = {}
        sent = []
        for index, guest, fault, flagged in ops:
            slip = slips[index]
            if slip not in owner:
                owner[slip] = guest
                expected = "entry-created"
            elif owner[slip] == guest:
                expected = "entry-reused"
            else:
                expected = "conflict-rejected"
            result = post_json(port, "/api/check-in",
                               {"page": page, "slip": slip, "guest": guest, "fault": fault},
                               flagged)
            if expected == "conflict-rejected":
                self.assertIsNotNone(result, "a conflicting check-in should get a 409 reply")
                self.assertEqual(result[0], 409, result)
            elif fault == FAULT_AFTER:
                self.assertIsNone(result, f"after-writing should lose the reply, got {result!r}")
            else:
                self.assertIsNotNone(result, "send-receipt should return a reply")
                self.assertEqual(result[0], 200, result)
            sent.append((slip, guest, fault, expected))

        events = self.settled_page_events(page)
        received = [e for e in events if e["kind"] == RECEIVED]
        # One check-in-received per valid Check_In, in the order sent (Requirement 7.4).
        self.assertEqual([(e["slip"], e["guest"], e["fault"]) for e in received],
                         [s[:3] for s in sent], events)

        received_ids = {e["id"] for e in received}
        linked = {ref: [] for ref in received_ids}
        for event in events:
            if event["kind"] == RECEIVED:
                continue
            # Every other Event on the page is an outcome or reply of one of its Check_Ins.
            self.assertIn(event["kind"], OUTCOME_KINDS + REPLY_KINDS, event)
            self.assertIn(event["request_ref"], received_ids,
                          f"{event} names no check-in-received of this page")
            linked[event["request_ref"]].append(event)

        for event, (_, _, _, expected) in zip(received, sent):
            outcomes = [e for e in linked[event["id"]] if e["kind"] in OUTCOME_KINDS]
            replies = [e for e in linked[event["id"]] if e["kind"] in REPLY_KINDS]
            # Exactly one outcome Event, of the kind this Check_In earns (Requirement 7.4).
            self.assertEqual([e["kind"] for e in outcomes], [expected], (event, outcomes))
            # At most one reply Event, carrying the Check_In's Slip_Id (Requirement 7.5).
            self.assertLessEqual(len(replies), 1, (event, replies))
            for reply in replies:
                self.assertEqual(reply["slip"], event["slip"], (event, reply))


if __name__ == "__main__":
    unittest.main()
