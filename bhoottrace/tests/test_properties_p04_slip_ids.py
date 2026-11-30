"""Property test for the Slip_Issuer (POST /api/slips and Ledger.issue_slip).

One DeskServer per class, started on port 0 with a temporary SQLite file
(support.running_desk). Each Hypothesis example creates fresh Page_Ids through
POST /api/scenarios, so examples never see each other's slips.
"""

import http.client
import json
import sqlite3
import threading
import unittest
from contextlib import ExitStack, closing
from pathlib import Path

from hypothesis import given, settings, strategies as st

from support import HOST, TIMEOUT, running_desk

# The Scenario_Issuer kinds of Requirement 3.7, written out so the test does not
# depend on the server's own constants.
KINDS = ("incident", "reconstruction", "replay")
MAX_SLIP_CHARS = 12  # Requirement 4.5


def post_json(port, path, obj):
    """POST a JSON object. Return (status, parsed body)."""
    conn = http.client.HTTPConnection(HOST, port, timeout=TIMEOUT)
    try:
        conn.request("POST", path, body=json.dumps(obj).encode(),
                     headers={"Content-Type": "application/json"})
        response = conn.getresponse()
        return response.status, json.loads(response.read())
    finally:
        conn.close()


def request_slip(port, page, flagged):
    """Ask the Slip_Issuer for a Slip_Id, as a Scenario_Request (?scenario=1) when flagged."""
    path = "/api/slips?scenario=1" if flagged else "/api/slips"
    return post_json(port, path, {"page": page})


def concurrent_slip_requests(port, pages, flagged):
    """Send one Slip_Issuer request per entry of pages from threads that start together.

    Returns one (status, body) per request in input order; re-raises any thread's exception.
    """
    results = [None] * len(pages)
    errors = [None] * len(pages)
    barrier = threading.Barrier(len(pages))

    def send(index, page):
        try:
            barrier.wait(TIMEOUT)
            results[index] = request_slip(port, page, flagged)
        except BaseException as error:  # noqa: BLE001 - reported to the caller below
            errors[index] = error

    threads = [threading.Thread(target=send, args=(i, p), daemon=True)
               for i, p in enumerate(pages)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(TIMEOUT * 3)
        if thread.is_alive():
            raise AssertionError("a concurrent Slip_Issuer request did not finish in time")
    for error in errors:
        if error is not None:
            raise error
    return results


def stored_slips(db_path, page):
    """Return the page's rows in the slips table through a read-only connection."""
    uri = Path(db_path).resolve().as_uri() + "?mode=ro"
    with closing(sqlite3.connect(uri, uri=True)) as db:
        return [slip for (slip,) in db.execute("SELECT slip FROM slips WHERE page = ?", (page,))]


@st.composite
def issuance_plans(draw):
    """Draw 1 to 3 scenario kinds and a sequence of issuer steps over those pages.

    Step shapes:
      ("http", page_index, count, flagged)  count sequential POST /api/slips requests
      ("burst", [page_index, ...], flagged) requests sent together from threads; indexes
                                            repeat often, so one page gets concurrent issuance
      ("ledger", page_index, count)         count direct Ledger.issue_slip calls, a cheap way to
                                            run past the base-36 digit boundary (S-Z, then S-10)
    """
    kinds = draw(st.lists(st.sampled_from(KINDS), min_size=1, max_size=3))
    page_index = st.integers(0, len(kinds) - 1)
    step = st.one_of(
        st.tuples(st.just("http"), page_index, st.integers(1, 5), st.booleans()),
        st.tuples(st.just("burst"), st.lists(page_index, min_size=2, max_size=6), st.booleans()),
        st.tuples(st.just("ledger"), page_index, st.integers(1, 45)),
    )
    steps = draw(st.lists(step, min_size=1, max_size=6))
    return kinds, steps


class SlipIdPropertyTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._stack = ExitStack()
        cls.desk = cls._stack.enter_context(running_desk())

    @classmethod
    def tearDownClass(cls):
        cls._stack.close()

    def issued_over_http(self, page, result):
        """Check one Slip_Issuer reply for page and return its Slip_Id."""
        status, body = result
        self.assertEqual(status, 200, body)
        self.assertEqual(body["page"], page, body)
        return body["slip"]

    # Feature: guest-who-never-left, Property 4: Slip_Ids are short and pairwise distinct
    # **Validates: Requirements 4.5, 4.8**
    @settings(max_examples=100, deadline=None)
    @given(plan=issuance_plans())
    def test_slip_ids_are_short_and_pairwise_distinct(self, plan):
        """Requirement 4.8 (uniqueness property) and Requirement 4.5.

        For any sequence of Slip_Issuer requests on issued Page_Ids (sequential, concurrent,
        interleaved across pages, through HTTP or the Ledger), every Slip_Id is at most 12
        characters, the Slip_Ids of one page are pairwise distinct, and the slips table
        holds exactly the Slip_Ids that were returned for that page.
        """
        kinds, steps = plan
        port = self.desk.port
        ledger = self.desk.server.ledger

        pages = []
        for kind in kinds:
            status, body = post_json(port, "/api/scenarios", {"kind": kind})
            self.assertEqual(status, 200, body)
            self.assertEqual(body["kind"], kind, body)
            pages.append(body["page"])
        returned = {page: [] for page in pages}

        for step in steps:
            if step[0] == "http":
                _, index, count, flagged = step
                page = pages[index]
                for _ in range(count):
                    returned[page].append(
                        self.issued_over_http(page, request_slip(port, page, flagged)))
            elif step[0] == "burst":
                _, indexes, flagged = step
                burst_pages = [pages[i] for i in indexes]
                results = concurrent_slip_requests(port, burst_pages, flagged)
                for page, result in zip(burst_pages, results):
                    returned[page].append(self.issued_over_http(page, result))
            else:
                _, index, count = step
                page = pages[index]
                for _ in range(count):
                    slip = ledger.issue_slip(page)
                    self.assertIsNotNone(slip, "issue_slip returned None for an issued page")
                    returned[page].append(slip)

        for page, slips in returned.items():
            for slip in slips:
                self.assertIsInstance(slip, str, slips)
                # At least 1 character so the Slip_Id is usable in a Check_In (Requirement 1.4).
                self.assertTrue(1 <= len(slip) <= MAX_SLIP_CHARS,
                                f"Slip_Id {slip!r} is not 1 to 12 characters")
            self.assertEqual(len(set(slips)), len(slips),
                             f"duplicate Slip_Id on page {page}: {slips}")
            # Store and return (Requirement 4.5): the Ledger holds exactly what was returned.
            self.assertEqual(sorted(stored_slips(self.desk.db_path, page)), sorted(slips))


if __name__ == "__main__":
    unittest.main()
