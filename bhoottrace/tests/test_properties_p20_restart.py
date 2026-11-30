"""Property 20: a Ledger start is idempotent and never mutates stored rows.

A "start" here is constructing server.Ledger(path), which is what server.make_server
does when the Desk_Server starts. Between starts the test sends Scenario_Issuer,
Slip_Issuer and Check_In requests through the Ledger methods that the Desk_Server's
Reception calls, in the same order (for a Check_In: register_logged, then its reply
Event), so every request has fully completed before the next snapshot. Each Hypothesis
example runs on its own file in its own temporary folder.

Requirement criteria checked (Requirement 50.14):
- 63.1: a start creates each missing table and index, keeps every existing Entry, Event,
  Scenario_Session and issued Slip_Id unchanged, and works on a missing, empty or
  existing database file.
- 63.2: for any sequence of starts with requests between them, the schema and every row
  are the same immediately after each start as immediately before it.
- 7.8: on a database created before the Event_Log existed (only the original `stays`
  table), a start adds the `events` table and keeps every Entry.
- 1.3: on a database that already holds Entries or Events, a start makes only additive
  schema changes and keeps every existing Entry and Event.
"""

import sqlite3
import tempfile
import unittest
from contextlib import closing
from datetime import timezone
from pathlib import Path
from typing import NamedTuple, Optional

from hypothesis import given, settings, strategies as st

from support import server

# The `stays` table exactly as guestbook.py (the behaviour reference, created before the
# Event_Log existed) creates it.
PRE_EVENT_LOG_STAYS = """
    CREATE TABLE stays (
        receipt INTEGER PRIMARY KEY,
        page TEXT NOT NULL,
        slip TEXT NOT NULL,
        guest TEXT NOT NULL,
        saved_at TEXT NOT NULL,
        UNIQUE (page, slip)
    )
"""


class Snapshot(NamedTuple):
    schema: dict                  # (type, name) -> (tbl_name, sql) for every sqlite_master object
    rows: dict                    # table name -> every row of that table, in a stable order
    journal_mode: Optional[str]   # None for a missing file


def snapshot(path):
    """Read the schema and every row of every table through a read-only connection.

    A missing file reads as no schema and no rows.
    """
    if not path.exists():
        return Snapshot({}, {}, None)
    uri = path.resolve().as_uri() + "?mode=ro"
    with closing(sqlite3.connect(uri, uri=True)) as db:
        objects = db.execute("SELECT type, name, tbl_name, sql FROM sqlite_master").fetchall()
        schema = {(kind, name): (table, sql) for kind, name, table, sql in objects}
        rows = {}
        for kind, name, _, _ in objects:
            if kind == "table":
                quoted = '"' + name.replace('"', '""') + '"'
                rows[name] = tuple(sorted(db.execute(f"SELECT * FROM {quoted}"), key=repr))
        journal_mode = db.execute("PRAGMA journal_mode").fetchone()[0]
    return Snapshot(schema, rows, journal_mode)


def expected_after_start(before, fresh):
    """What a start must leave: everything in `before` as it was, plus each object of a
    fresh Ledger that `before` lacks, with every added table empty."""
    schema = dict(before.schema)
    rows = dict(before.rows)
    for key, value in fresh.schema.items():
        if key not in schema:
            schema[key] = value
            if key[0] == "table":
                rows[key[1]] = ()
    return schema, rows


def choose(issued, selector):
    """Pick an issued Page_Id by selector, or None when there is none to pick."""
    if selector is None or not issued:
        return None
    pages = list(issued)
    return pages[selector % len(pages)]


def check_in(ledger, page, slip, guest, fault):
    """One Check_In as Reception._post makes it: the Ledger transaction, then the reply Event."""
    result = ledger.register_logged(page, slip, guest, fault)
    if isinstance(result, server.SlipConflict):
        ledger.log_reply(page, "reply-sent", result.request_ref, status=409)
    elif fault == server.FAULT_AFTER:
        ledger.log_reply(page, "reply-withheld", result.request_ref,
                         receipt=result.row["receipt"])
    else:
        ledger.log_reply(page, "reply-sent", result.request_ref, status=200,
                         receipt=result.row["receipt"])


def send(ledger, issued, request):
    """Make one request through the Ledger and track issued Page_Ids and Slip_Ids."""
    action = request[0]
    if action == "scenario":
        issued[ledger.create_scenario(request[1])] = []
    elif action == "slip":
        _, selector, unissued_page = request
        page = choose(issued, selector)
        slip = ledger.issue_slip(page if page is not None else unissued_page)
        if page is not None and slip is not None:
            issued[page].append(slip)
    else:
        _, target, guest, fault = request
        if target[0] == "issued":
            _, page_selector, slip_selector = target
            page = choose(issued, page_selector)
            if page is None or not issued[page]:
                # No issued Slip_Id to send on: the Desk_Server would store nothing
                # (Requirement 4.7), so there is no request to make.
                return
            slip = issued[page][slip_selector % len(issued[page])]
        else:
            _, page, slip = target
        check_in(ledger, page, slip, guest, fault)


def prepare_file(path, state, seed):
    """Put the database file into its initial state; return the issued Page_Ids and Slip_Ids."""
    issued = {}
    if state == "empty":
        path.write_bytes(b"")
    elif state == "existing":
        ledger = server.Ledger(path)
        for request in seed:
            send(ledger, issued, request)
    elif state == "pre-event-log":
        with closing(sqlite3.connect(path)) as db:
            db.execute("PRAGMA journal_mode=WAL")
            db.execute(PRE_EVENT_LOG_STAYS)
            db.executemany(
                "INSERT INTO stays (page, slip, guest, saved_at) VALUES (?, ?, ?, ?)", seed
            )
            db.commit()
    return issued


# Strings the Validator accepts: 1 to 150 characters, without surrogates or control
# characters (as in the other property tests). Small fixed pools make reuse and
# conflicting guests likely.
field_text = st.text(
    alphabet=st.characters(blacklist_categories=("Cs", "Cc")),
    min_size=1,
    max_size=150,
)
guests = st.one_of(st.sampled_from(["Kiro", "Asha", "Meera"]), field_text)
baseline_pages = st.one_of(st.sampled_from(["page-a", "page-b"]), field_text)
baseline_slips = st.one_of(st.sampled_from(["K-07", "K-08"]), field_text)
faults = st.sampled_from(server.FAULTS)
selectors = st.integers(min_value=0, max_value=7)

scenario_requests = st.tuples(st.just("scenario"), st.sampled_from(server.SCENARIO_KINDS))
# A None selector asks for a Slip_Id on an Unissued_Page_Id, which stores nothing.
slip_requests = st.tuples(st.just("slip"), st.one_of(st.none(), selectors), baseline_pages)
check_in_targets = st.one_of(
    st.tuples(st.just("issued"), selectors, selectors),
    st.tuples(st.just("baseline"), baseline_pages, baseline_slips),
)
check_in_requests = st.tuples(st.just("check-in"), check_in_targets, guests, faults)
request_lists = st.lists(
    st.one_of(scenario_requests, slip_requests, check_in_requests), max_size=8
)

saved_times = st.datetimes(timezones=st.just(timezone.utc)).map(
    lambda moment: moment.isoformat(timespec="milliseconds")
)
pre_event_log_entries = st.lists(
    st.tuples(baseline_pages, baseline_slips, guests, saved_times),
    max_size=6,
    unique_by=lambda entry: (entry[0], entry[1]),
)

initial_files = st.one_of(
    st.tuples(st.just("missing"), st.just(())),
    st.tuples(st.just("empty"), st.just(())),
    st.tuples(st.just("existing"), request_lists),
    st.tuples(st.just("pre-event-log"), pre_event_log_entries),
)


class LedgerStartProperty(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # The schema a start creates on a missing file is the full Ledger schema.
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "fresh.sqlite"
            server.Ledger(path)
            cls.fresh = snapshot(path)

    def assert_start_kept(self, before, after, state, number):
        label = f"start {number} on a {state} file"
        schema, rows = expected_after_start(before, self.fresh)
        self.assertEqual(after.schema, schema, label)
        self.assertEqual(after.rows, rows, label)
        self.assertEqual(after.journal_mode, "wal", label)
        if number > 0 or state == "existing":
            # The file already holds the full Ledger schema, so nothing may change at all.
            self.assertEqual(after, before, label)
        if state == "pre-event-log" and number == 0:
            self.assertIn(("table", "events"), after.schema, label)
            self.assertEqual(after.rows["stays"], before.rows["stays"], label)

    # Feature: guest-who-never-left, Property 20: Ledger start is idempotent and never mutates stored rows
    # **Validates: Requirements 63.1, 63.2, 7.8, 1.3**
    @settings(max_examples=100, deadline=None)
    @given(initial=initial_files, segments=st.lists(request_lists, min_size=1, max_size=4))
    def test_ledger_start_is_idempotent(self, initial, segments):
        """Requirements 63.1, 63.2, 7.8, 1.3: each start keeps the schema and every row."""
        state, seed = initial
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "ledger.sqlite"
            issued = prepare_file(path, state, seed)
            # A final start follows the last batch of requests.
            for number, requests in enumerate([*segments, []]):
                before = snapshot(path)
                ledger = server.Ledger(path)
                after = snapshot(path)
                self.assert_start_kept(before, after, state, number)
                for request in requests:
                    send(ledger, issued, request)

    # Requirement 7.8, 1.3: example of a database from before the Event_Log.
    def test_pre_event_log_file_gains_events_and_keeps_entries(self):
        entries = [
            ("page-a", "K-07", "Asha", "2025-10-31T21:00:00.000+00:00"),
            ("page-a", "K-08", "Meera", "2025-10-31T21:00:01.000+00:00"),
        ]
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "old.sqlite"
            prepare_file(path, "pre-event-log", entries)
            before = snapshot(path)
            self.assertNotIn(("table", "events"), before.schema)

            server.Ledger(path)
            after = snapshot(path)
            self.assertEqual(after.rows["events"], ())
            self.assertEqual(after.schema[("table", "stays")], before.schema[("table", "stays")])
            self.assertEqual([row[1:] for row in after.rows["stays"]], entries)

            server.Ledger(path)
            self.assertEqual(snapshot(path), after)


if __name__ == "__main__":
    unittest.main()
