"""Property tests for the Ledger's write/read behavior through the HTTP API.

One DeskServer (port 0, temporary SQLite file) is shared by every test in
LedgerPropertyTests. Each generated example uses fresh page ids from new_page(),
so examples never see each other's rows.
"""

import unittest

from hypothesis import given, settings, strategies as st

import support
from support import all_rows, carbon, check_in, new_page, running_desk

# Shared strategies, reusable by later Ledger properties.
SLIPS = st.sampled_from([f"K-{n:02d}" for n in range(1, 13)])
GUESTS = st.text(alphabet="AbcdeRy Mo", min_size=1, max_size=20)
FAULTS = st.sampled_from(support.server.FAULTS)

# A check-in aimed at one of several pages, given by index into a per-example page list.
MAX_PAGES = 4
CHECK_INS = st.lists(
    st.tuples(st.integers(0, MAX_PAGES - 1), SLIPS, GUESTS, FAULTS),
    min_size=1,
    max_size=25,
)

# 200 for send-receipt, None for an after-writing Lost_Reply, 409 when the guest
# differs from the one already on that slip (the row is left unchanged).
ACCEPTED_OUTCOMES = (200, None, 409)


def outcome(result):
    return None if result is None else result[0]


class LedgerPropertyTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._desk_cm = running_desk()
        cls.desk = cls._desk_cm.__enter__()

    @classmethod
    def tearDownClass(cls):
        cls._desk_cm.__exit__(None, None, None)

    def send_all(self, pages, check_ins):
        """Send each (page_index, slip, guest, fault) check-in; assert only expected outcomes."""
        for index, slip, guest, fault in check_ins:
            result = check_in(self.desk.port, pages[index], slip, guest, fault)
            self.assertIn(outcome(result), ACCEPTED_OUTCOMES, result)

    # Feature: bhoottrace-opening-scene, Property 5: Carbon reads return exactly the page's entries in receipt order
    @settings(max_examples=100, deadline=None)
    @given(check_ins=CHECK_INS)
    def test_carbon_returns_exactly_page_entries_in_receipt_order(self, check_ins):
        """**Validates: Requirements 6.3**"""
        pages = [new_page() for _ in range(MAX_PAGES)]
        self.send_all(pages, check_ins)

        rows = all_rows(self.desk.db_path)
        for page in pages:
            expected = sorted((r for r in rows if r["page"] == page), key=lambda r: r["receipt"])
            read = carbon(self.desk.port, page)
            self.assertEqual(read, expected)
            receipts = [r["receipt"] for r in read]
            self.assertEqual(receipts, sorted(receipts))
            self.assertTrue(all(r["page"] == page for r in read))

        # Every row written in this example appears in exactly one page's carbon read.
        written = {r["receipt"] for r in rows if r["page"] in pages}
        used_pages = {pages[i] for i, *_ in check_ins}
        self.assertEqual({r["page"] for r in rows if r["receipt"] in written}, used_pages)

    # Feature: bhoottrace-opening-scene, Property 11: Write/read round-trip
    @settings(max_examples=100, deadline=None)
    @given(guest=GUESTS,
           sends=st.lists(st.tuples(SLIPS, FAULTS), min_size=1, max_size=6))
    def test_write_read_round_trip(self, guest, sends):
        """**Validates: Requirements 8.6, 10.2**"""
        # One guest per fresh page, so repeated slips reuse the Entry and no 409 occurs.
        page = new_page()
        for slip, fault in sends:
            result = check_in(self.desk.port, page, slip, guest, fault)

            matches = [r for r in carbon(self.desk.port, page) if r["slip"] == slip]
            self.assertEqual(len(matches), 1, matches)
            row = matches[0]
            self.assertEqual((row["page"], row["slip"], row["guest"]), (page, slip, guest))

            stored = [r for r in all_rows(self.desk.db_path)
                      if r["page"] == page and r["slip"] == slip]
            self.assertEqual(stored, [row])

            if fault == support.server.FAULT_SEND:
                self.assertIsNotNone(result, "send-receipt got no reply")
                status, body = result
                self.assertEqual(status, 200, body)
                self.assertEqual(body, row)
            else:
                self.assertIsNone(result, f"after-writing got a reply: {result!r}")

    # Feature: bhoottrace-opening-scene, Property 12: Pages are isolated
    @settings(max_examples=100, deadline=None)
    @given(seeds=st.lists(st.tuples(SLIPS, GUESTS, FAULTS), min_size=1, max_size=6),
           data=st.data())
    def test_pages_are_isolated(self, seeds, data):
        """**Validates: Requirements 8.7**"""
        page_a, page_b = new_page(), new_page()
        for slip, guest, fault in seeds:
            result = check_in(self.desk.port, page_a, slip, guest, fault)
            self.assertIn(outcome(result), ACCEPTED_OUTCOMES, result)

        carbon_a = carbon(self.desk.port, page_a)
        rows_a = [r for r in all_rows(self.desk.db_path) if r["page"] == page_a]
        self.assertTrue(carbon_a)

        # First check-in on B: one of A's slips with a guest A never used on it.
        # "Z" is outside the GUESTS alphabet, so the name always differs from A's.
        # A different page has no Entry for that slip yet, so this must not be a 409.
        target = data.draw(st.sampled_from(carbon_a), label="reused A row")
        other_guest = target["guest"] + "Z"
        fault = data.draw(FAULTS, label="first B fault")
        result = check_in(self.desk.port, page_b, target["slip"], other_guest, fault)
        self.assertIn(outcome(result), (200, None), result)
        b_rows = [r for r in carbon(self.desk.port, page_b) if r["slip"] == target["slip"]]
        self.assertEqual([r["guest"] for r in b_rows], [other_guest])

        # More B check-ins that mix A's slips/guests with fresh generated ones.
        a_slips = [r["slip"] for r in carbon_a]
        a_guests = [r["guest"] for r in carbon_a]
        more = data.draw(st.lists(
            st.tuples(st.one_of(st.sampled_from(a_slips), SLIPS),
                      st.one_of(st.sampled_from(a_guests), GUESTS),
                      FAULTS),
            max_size=10), label="more B check-ins")
        for slip, guest, fault in more:
            result = check_in(self.desk.port, page_b, slip, guest, fault)
            self.assertIn(outcome(result), ACCEPTED_OUTCOMES, result)

        self.assertEqual(carbon(self.desk.port, page_a), carbon_a)
        self.assertEqual([r for r in all_rows(self.desk.db_path) if r["page"] == page_a],
                         rows_a)
        self.assertTrue(all(r["page"] == page_b for r in carbon(self.desk.port, page_b)))


if __name__ == "__main__":
    unittest.main()
