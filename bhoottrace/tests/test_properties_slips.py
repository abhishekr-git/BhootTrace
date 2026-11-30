"""Property tests for slip handling on /api/check-in.

Every test shares one DeskServer per class, started on port 0 with a temporary
SQLite file (see support.running_desk). Each Hypothesis example uses a fresh page,
so examples never see each other's rows.
"""

import unittest
from contextlib import ExitStack

from hypothesis import given, settings, strategies as st

from support import all_rows, carbon, check_in, new_page, running_desk

FAULT_SEND = "send-receipt"
FAULT_AFTER = "after-writing"

# Strings the Validator accepts: 1 to 150 characters. Surrogates (Cs) cannot be
# stored as UTF-8 and control characters (Cc) are excluded to keep values printable.
field_text = st.text(
    alphabet=st.characters(blacklist_categories=("Cs", "Cc")),
    min_size=1,
    max_size=150,
)
slips = field_text
guests = field_text
faults = st.sampled_from([FAULT_SEND, FAULT_AFTER])
fault_lists = st.lists(faults, min_size=1, max_size=6)


class SlipPropertyTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._stack = ExitStack()
        cls.desk = cls._stack.enter_context(running_desk())

    @classmethod
    def tearDownClass(cls):
        cls._stack.close()

    # Feature: bhoottrace-opening-scene, Property 9: Idempotent slip handling
    # **Validates: Requirements 4.1, 4.2, 8.1, 8.2, 8.3, 8.4**
    # Also: Feature: guest-who-never-left, Property 6: Idempotent reuse keeps one Entry and a stable Receipt. Validates: Requirements 5.1, 5.2
    @settings(max_examples=100, deadline=None)
    @given(slip=slips, guest=guests, fault_list=fault_lists)
    def test_idempotent_slip_handling(self, slip, guest, fault_list):
        port = self.desk.port
        page = new_page()

        ok_bodies = []
        for fault in fault_list:
            result = check_in(port, page, slip, guest, fault)
            if fault == FAULT_AFTER:
                self.assertIsNone(result, f"after-writing should lose the reply, got {result!r}")
            else:
                self.assertIsNotNone(result, "send-receipt should return a reply")
                status, body = result
                self.assertEqual(status, 200, body)
                ok_bodies.append(body)

        stored = [r for r in all_rows(self.desk.db_path)
                  if r["page"] == page and r["slip"] == slip]
        self.assertEqual(len(stored), 1, stored)

        rows = carbon(port, page)
        self.assertEqual(len(rows), 1, rows)
        row = rows[0]
        self.assertEqual((row["page"], row["slip"], row["guest"]), (page, slip, guest))
        self.assertEqual(row["receipt"], stored[0]["receipt"])
        self.assertEqual(row["saved_at"], stored[0]["saved_at"])

        for body in ok_bodies:
            self.assertEqual(body["receipt"], row["receipt"])
            self.assertEqual(body["saved_at"], row["saved_at"])
            self.assertEqual((body["page"], body["slip"], body["guest"]), (page, slip, guest))

    # Feature: bhoottrace-opening-scene, Property 13: Conflicting guest preserves records
    # **Validates: Requirements 9.1, 9.2, 9.3**
    # Also: Feature: guest-who-never-left, Property 8: Incompatible reuse is rejected and leaves Entries unchanged. Validates: Requirements 5.5
    @settings(max_examples=100, deadline=None)
    @given(
        slip=slips,
        guest_pair=st.lists(guests, min_size=2, max_size=2, unique=True),
        first_fault=faults,
        conflict_fault=faults,
        extra=st.one_of(st.none(), st.tuples(slips, guests)),
    )
    def test_conflicting_guest_preserves_records(
        self, slip, guest_pair, first_fault, conflict_fault, extra
    ):
        port = self.desk.port
        page = new_page()
        first_guest, second_guest = guest_pair

        first = check_in(port, page, slip, first_guest, first_fault)
        if first_fault == FAULT_SEND:
            self.assertIsNotNone(first)
            self.assertEqual(first[0], 200, first)
        else:
            self.assertIsNone(first, f"after-writing should lose the reply, got {first!r}")

        if extra is not None and extra[0] != slip:
            extra_slip, extra_guest = extra
            result = check_in(port, page, extra_slip, extra_guest, FAULT_SEND)
            self.assertIsNotNone(result)
            self.assertEqual(result[0], 200, result)

        def page_rows():
            return [r for r in all_rows(self.desk.db_path) if r["page"] == page]

        carbon_before = carbon(port, page)
        rows_before = page_rows()
        self.assertTrue(any(r["slip"] == slip and r["guest"] == first_guest
                            for r in rows_before), rows_before)

        result = check_in(port, page, slip, second_guest, conflict_fault)
        self.assertIsNotNone(result, "a conflict must return 409, not lose the reply")
        self.assertEqual(result[0], 409, result)

        self.assertEqual(carbon(port, page), carbon_before)
        self.assertEqual(page_rows(), rows_before)


if __name__ == "__main__":
    unittest.main()
