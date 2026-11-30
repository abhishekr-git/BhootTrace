"""Example tests for the Replay_Verifier (`GET /api/verify?page=`) and the story's backend
flows: the Lost_Acknowledgement, the Safe_Retry and the Unsafe_Retry.

Every test starts its own DeskServer on port 0 with a temporary SQLite file
(support.running_desk). Every outcome is checked through actual Ledger reads: the
verifier endpoint reads the Ledger through its own read-only connection, and the tests
read the stays, events, scenarios and slips tables read-only (support.all_rows,
support.all_events, issued_tables). The passing replay and the Unsafe_Retry history are
produced through real HTTP requests. Histories that HTTP cannot produce (one broken
condition of Requirement 8.2 at a time, a reply-sent row that lands late) are written as
rows into the temporary database and then judged through the real endpoint.
"""

import http.client
import json
import socket
import sqlite3
import threading
import time
import unittest
import uuid
from contextlib import closing
from pathlib import Path
from types import SimpleNamespace
from urllib.parse import quote

from support import HOST, TIMEOUT, all_events, all_rows, running_desk

import server  # noqa: E402 - support has put bhoottrace/ on sys.path

SEND = "send-receipt"
AFTER = "after-writing"
CONDITIONS = ("a", "b", "c", "d", "e")              # Requirement 8.2
ALL_FAILING = list(CONDITIONS)
UNKNOWN_SCENARIO = "unknown-scenario"                # Requirement 63.3
# Which crafted Event (by name, see safe_retry_events) each Verification_Result Event_Id names.
EVENT_ID_SOURCES = {
    "first_received": "r1", "first_outcome": "o1", "withheld": "w1",
    "second_received": "r2", "second_outcome": "o2", "reply_sent": "s2",
}
STRAY = "stray"              # a crafted Receipt that no Entry holds
LATE_REPLY_SECONDS = 1.0     # Requirement 46.8: reply-sent recorded up to 1 s after the first read
# reply-sent is written just after the reply bytes go out, so a client can hold its
# reply a moment before that Event lands. Polls wait at most this long.
SETTLE_SECONDS = 3.0


# --- HTTP helpers ---------------------------------------------------------------------

def parse(raw):
    try:
        return json.loads(raw)
    except (json.JSONDecodeError, UnicodeDecodeError):
        return raw


def request(port, method, path, body=None):
    """Send one request. Return (status, headers, parsed body), or None when the connection
    closes with no reply (Lost_Reply)."""
    conn = http.client.HTTPConnection(HOST, port, timeout=TIMEOUT)
    try:
        headers = {"Content-Type": "application/json"} if body is not None else {}
        conn.request(method, path, body=body, headers=headers)
        try:
            response = conn.getresponse()
        except http.client.RemoteDisconnected:
            return None
        return response.status, response.headers, parse(response.read())
    finally:
        conn.close()


def post_json(port, path, obj):
    return request(port, "POST", path, json.dumps(obj).encode())


def check_in(port, page, slip, guest, fault):
    """Send one flagged Check_In, as the Scene_Client does. Return (status, body), or None
    when no reply arrives."""
    result = post_json(port, "/api/check-in?scenario=1",
                       {"page": page, "slip": slip, "guest": guest, "fault": fault})
    return None if result is None else (result[0], result[2])


def raw_check_in(port, page, slip, guest, fault):
    """Send one flagged Check_In over a plain socket and return every byte the Desk_Server
    sent before it closed the connection."""
    body = json.dumps({"page": page, "slip": slip, "guest": guest, "fault": fault}).encode()
    head = (f"POST /api/check-in?scenario=1 HTTP/1.1\r\nHost: {HOST}:{port}\r\n"
            f"Content-Type: application/json\r\nContent-Length: {len(body)}\r\n"
            "Connection: close\r\n\r\n").encode()
    received = b""
    with socket.create_connection((HOST, port), timeout=TIMEOUT) as sock:
        sock.sendall(head + body)
        try:
            while chunk := sock.recv(4096):
                received += chunk
        except ConnectionResetError:
            pass  # a reset still means nothing more arrived
    return received


def verify_query(page, scenario=True):
    return "page=" + quote(page, safe="") + ("&scenario=1" if scenario else "")


def verify(port, query):
    """GET /api/verify with a raw query string (without the "?"). Return (status, headers, body)."""
    result = request(port, "GET", "/api/verify" + ("?" + query if query else ""))
    if result is None:
        raise AssertionError("the Replay_Verifier closed the connection without a reply")
    return result


# --- Ledger reads (read-only) ---------------------------------------------------------

def issued_tables(db_path):
    """Return the scenarios and slips rows through a read-only connection."""
    uri = Path(db_path).resolve().as_uri() + "?mode=ro"
    with closing(sqlite3.connect(uri, uri=True)) as db:
        scenarios = db.execute("SELECT * FROM scenarios ORDER BY page").fetchall()
        slips = db.execute("SELECT * FROM slips ORDER BY page, slip").fetchall()
    return {"scenarios": scenarios, "slips": slips}


def ledger_snapshot(db_path):
    """Every table the Desk_Server writes: Entries, Events, Scenario_Sessions, issued Slip_Ids."""
    return {"stays": all_rows(db_path), "events": all_events(db_path), **issued_tables(db_path)}


def page_rows(db_path, page):
    return [row for row in all_rows(db_path) if row["page"] == page]


# --- Crafted histories written as rows ------------------------------------------------

def safe_retry_entries(slip="S-1", guest="Asha"):
    """The Entries of a correct Replay_Session: one Entry for the original Slip_Id."""
    return [(slip, guest)]


def safe_retry_events(slip="S-1", guest="Asha"):
    """The Events of a correct Replay_Session, as (name, spec) pairs in Event_Id order.

    In a spec, receipt 0 is the Receipt of the page's first Entry, STRAY is a Receipt no
    Entry holds, and ref names the earlier check-in-received Event it answers.
    """
    return [
        ("r1", {"kind": "check-in-received", "slip": slip, "guest": guest, "fault": AFTER}),
        ("o1", {"kind": "entry-created", "slip": slip, "receipt": 0, "ref": "r1"}),
        ("w1", {"kind": "reply-withheld", "slip": slip, "receipt": 0, "ref": "r1"}),
        ("r2", {"kind": "check-in-received", "slip": slip, "guest": guest, "fault": SEND}),
        ("o2", {"kind": "entry-reused", "slip": slip, "receipt": 0, "ref": "r2"}),
        ("s2", {"kind": "reply-sent", "slip": slip, "receipt": 0, "status": 200, "ref": "r2"}),
    ]


def changed(events, name, **fields):
    """Return events with the named Event's fields replaced."""
    return [(n, {**spec, **fields} if n == name else spec) for n, spec in events]


def without(events, name):
    """Return events without the named Event."""
    return [(n, spec) for n, spec in events if n != name]


def insert_event(db, page, spec, written):
    """Insert one crafted Event on an open write connection and return its Event_Id.
    The columns and detail JSON follow the rows the Desk_Server itself writes."""
    receipt = spec.get("receipt")
    if receipt == STRAY:
        receipt = written.stray
    elif receipt is not None:
        receipt = written.receipts[receipt]
    if spec["kind"] == "check-in-received":
        detail = {"fault": spec.get("fault"), "guest": spec.get("guest")}
    elif spec.get("status") is not None:
        detail = {"status": spec["status"]}
    else:
        detail = {}
    ref = written.ids[spec["ref"]] if "ref" in spec else None
    return db.execute(
        "INSERT INTO events (page, at, kind, slip, receipt, status, request_ref, guest, fault, "
        "detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (page, server.iso_millis(), spec["kind"], spec.get("slip"), receipt, spec.get("status"),
         ref, spec.get("guest"), spec.get("fault"), json.dumps(detail)),
    ).lastrowid


def write_history(db_path, kind, entries, events):
    """Write one fresh page into the Ledger file in one transaction: its Scenario_Session
    (none when kind is None) with the Entries' Slip_Ids issued, the Entries, and the Events.

    Return a namespace with page, receipts (one per Entry, in order), stray (a Receipt no
    Entry holds) and ids (the Event_Id of each named Event).
    """
    page = str(uuid.uuid4())
    written = SimpleNamespace(page=page, receipts=[], stray=None, ids={})
    with closing(sqlite3.connect(db_path, timeout=10)) as db, db:
        now = server.iso_millis()
        if kind is not None:
            db.execute("INSERT INTO scenarios (page, kind, created_at) VALUES (?, ?, ?)",
                       (page, kind, now))
            for slip in dict.fromkeys(slip for slip, _ in entries):
                db.execute("INSERT INTO slips (page, slip, issued_at) VALUES (?, ?, ?)",
                           (page, slip, now))
        for slip, guest in entries:
            written.receipts.append(db.execute(
                "INSERT INTO stays (page, slip, guest, saved_at) VALUES (?, ?, ?, ?)",
                (page, slip, guest, now)).lastrowid)
        (top,) = db.execute("SELECT coalesce(max(receipt), 0) FROM stays").fetchone()
        written.stray = top + 1000
        for name, spec in events:
            written.ids[name] = insert_event(db, page, spec, written)
    return written


# --- Test base ------------------------------------------------------------------------

class DeskTestCase(unittest.TestCase):
    def setUp(self):
        desk = running_desk()
        self.desk = desk.__enter__()
        self.addCleanup(desk.__exit__, None, None, None)
        self.port = self.desk.port
        self.db_path = self.desk.db_path

    def new_scenario(self, kind):
        result = post_json(self.port, "/api/scenarios", {"kind": kind})
        self.assertIsNotNone(result)
        status, _, body = result
        self.assertEqual(status, 200, body)
        return body["page"]

    def issue_slip(self, page):
        result = post_json(self.port, "/api/slips?scenario=1", {"page": page})
        self.assertIsNotNone(result)
        status, _, body = result
        self.assertEqual(status, 200, body)
        return body["slip"]

    def settled_events(self, page, count):
        """Wait (bounded) until the page holds count Events, then assert exactly count."""
        deadline = time.monotonic() + SETTLE_SECONDS
        events = [e for e in all_events(self.db_path) if e["page"] == page]
        while len(events) < count and time.monotonic() < deadline:
            time.sleep(0.01)
            events = [e for e in all_events(self.db_path) if e["page"] == page]
        self.assertEqual(len(events), count, [e["kind"] for e in events])
        return events

    def verify_page(self, page, scenario=True):
        """Ask the Replay_Verifier about page; assert 200 JSON with no-store; return the body."""
        status, headers, body = verify(self.port, verify_query(page, scenario))
        self.assertEqual(status, 200, body)
        self.assertEqual(headers.get("Content-Type"), "application/json")
        self.assertEqual(headers.get("Cache-Control"), "no-store")
        self.assertIsInstance(body, dict, body)
        return body

    def assert_failing(self, result, failing):
        """passed is true only with no failing condition; failing and conditions agree."""
        self.assertIs(result["passed"], not failing, result)
        self.assertEqual(result["failing"], failing, result)
        self.assertEqual(result["conditions"], {c: c not in failing for c in CONDITIONS}, result)

    def judge(self, kind, entries, events, failing):
        """Write one crafted page, ask the Replay_Verifier about it through HTTP and check
        the whole Verification_Result against the written rows. Also checks that the
        verify request changed no table. Returns (written, result)."""
        written = write_history(self.db_path, kind, entries, events)
        before = ledger_snapshot(self.db_path)
        result = self.verify_page(written.page, scenario=kind is not None)
        self.assertEqual(ledger_snapshot(self.db_path), before, "verify wrote to the Ledger")
        self.assert_failing(result, failing)
        received = [spec for _, spec in events if spec["kind"] == "check-in-received"]
        self.assertEqual(result["counts"], {
            "request_attempts": len(received),
            "logical_operations": len({spec["slip"] for spec in received}),
            "entries": len(entries),
        }, result)
        self.assertEqual(result["slip"], received[0]["slip"], result)
        first_receipt = dict(events)["o1"]["receipt"]
        self.assertEqual(result["receipt"], written.stray if first_receipt == STRAY
                         else written.receipts[first_receipt], result)
        self.assertEqual(result["event_ids"],
                         {name: written.ids.get(source)
                          for name, source in EVENT_ID_SOURCES.items()}, result)
        return written, result


# --- Replay_Verifier over real HTTP histories -----------------------------------------

class ReplayVerifierHttpExamples(DeskTestCase):
    def test_req_46_5_real_safe_retry_replay_passes_with_counts_receipt_slip_and_event_ids(self):
        """Requirement 46.5, 46.8, 8.1, 8.2, 8.4, 8.9: on an issued replay page, an
        after-writing Check_In followed by a send-receipt Safe_Retry with the same Slip_Id
        and guest passes. The Verification_Result reports 2 Request_Attempts, 1 logical
        operation and 1 Entry, the stored Entry's Receipt and Slip_Id, and the Event_Ids
        of the six stored Events. The verify request is asked right after the retry's 200,
        as the Scene_Client does, and asking again changes no table."""
        page = self.new_scenario("replay")
        slip = self.issue_slip(page)
        self.assertIsNone(check_in(self.port, page, slip, "Asha", AFTER))
        status, retry = check_in(self.port, page, slip, "Asha", SEND)
        self.assertEqual(status, 200, retry)

        first = self.verify_page(page)
        self.assert_failing(first, [])

        events = self.settled_events(page, 6)
        stored = page_rows(self.db_path, page)
        self.assertEqual(len(stored), 1, stored)
        entry = stored[0]
        self.assertEqual((entry["slip"], entry["guest"]), (slip, "Asha"))
        self.assertEqual(retry, entry)
        self.assertEqual([e["kind"] for e in events], [
            "check-in-received", "entry-created", "reply-withheld",
            "check-in-received", "entry-reused", "reply-sent",
        ])
        self.assertEqual(first["counts"],
                         {"request_attempts": 2, "logical_operations": 1, "entries": 1})
        self.assertEqual(first["receipt"], entry["receipt"])
        self.assertEqual(first["slip"], slip)
        self.assertEqual(first["event_ids"], {
            "first_received": events[0]["id"], "first_outcome": events[1]["id"],
            "withheld": events[2]["id"], "second_received": events[3]["id"],
            "second_outcome": events[4]["id"], "reply_sent": events[5]["id"],
        })

        before = ledger_snapshot(self.db_path)
        again = self.verify_page(page)
        self.assertEqual(ledger_snapshot(self.db_path), before, "verify wrote to the Ledger")
        self.assertEqual(again, first)

    def test_req_46_5_real_unsafe_retry_history_fails(self):
        """Requirement 46.5, 8.3, 8.4: on an issued replay page, an after-writing Check_In
        followed by a send-receipt retry under a second issued Slip_Id (the Unsafe_Retry)
        fails. Conditions (a) (second Slip_Id), (b) (entry-created twice), (c) (reply-sent
        carries the second Receipt) and (d) (two Entries) are named; (e) holds because the
        original Slip_Id's Entry carries the first Receipt. The counts report 2
        Request_Attempts, 2 logical operations and 2 Entries."""
        page = self.new_scenario("replay")
        first_slip = self.issue_slip(page)
        self.assertIsNone(check_in(self.port, page, first_slip, "Asha", AFTER))
        second_slip = self.issue_slip(page)
        status, retry = check_in(self.port, page, second_slip, "Asha", SEND)
        self.assertEqual(status, 200, retry)

        result = self.verify_page(page)
        self.assert_failing(result, ["a", "b", "c", "d"])

        stored = page_rows(self.db_path, page)
        self.assertEqual([(r["slip"], r["guest"]) for r in stored],
                         [(first_slip, "Asha"), (second_slip, "Asha")])
        self.assertEqual(retry, stored[1])
        self.assertEqual(result["counts"],
                         {"request_attempts": 2, "logical_operations": 2, "entries": 2})
        self.assertEqual(result["receipt"], stored[0]["receipt"])
        self.assertEqual(result["slip"], first_slip)
        events = self.settled_events(page, 6)
        self.assertEqual([e["kind"] for e in events], [
            "check-in-received", "entry-created", "reply-withheld",
            "check-in-received", "entry-created", "reply-sent",
        ])
        self.assertEqual(result["event_ids"],
                         dict(zip(EVENT_ID_SOURCES, (e["id"] for e in events))))


# --- Replay_Verifier over crafted rows: one broken condition at a time ----------------

class ReplayVerifierConditionExamples(DeskTestCase):
    def test_req_8_2_crafted_safe_retry_history_passes(self):
        """Requirement 8.2, 8.4: the unbroken crafted history passes, so each failure below
        comes from its one change."""
        self.judge("replay", safe_retry_entries(), safe_retry_events(), [])

    def test_req_8_2a_violations_fail_naming_only_a(self):
        """Requirement 8.2 (a), 8.3, 8.5, 46.5: a page not issued as a Replay_Session, a first
        attempt without Fault after-writing, a second attempt under another Slip_Id or guest
        name, or a third check-in-received each fail with only (a) named."""
        base = safe_retry_events()
        third = [
            ("r3", {"kind": "check-in-received", "slip": "S-1", "guest": "Asha", "fault": SEND}),
            ("o3", {"kind": "entry-reused", "slip": "S-1", "receipt": 0, "ref": "r3"}),
            ("s3", {"kind": "reply-sent", "slip": "S-1", "receipt": 0, "status": 200,
                    "ref": "r3"}),
        ]
        cases = {
            "page issued as incident": ("incident", base),
            "page issued as reconstruction": ("reconstruction", base),
            "page never issued by the Scenario_Issuer": (None, base),
            "first attempt sent with send-receipt": ("replay", changed(base, "r1", fault=SEND)),
            "second attempt under another Slip_Id": ("replay", changed(base, "r2", slip="S-2")),
            "second attempt under another guest name": ("replay",
                                                        changed(base, "r2", guest="Ravi")),
            "a third check-in-received": ("replay", base + third),
        }
        for name, (kind, events) in cases.items():
            with self.subTest(name):
                self.judge(kind, safe_retry_entries(), events, ["a"])

    def test_req_8_2b_violations_fail_naming_only_b(self):
        """Requirement 8.2 (b), 8.3, 8.5, 46.5: a first outcome other than entry-created, a
        second outcome other than entry-reused, or a second outcome with another Receipt
        each fail with only (b) named."""
        base = safe_retry_events()
        cases = {
            "first outcome entry-reused": changed(base, "o1", kind="entry-reused"),
            "second outcome entry-created": changed(base, "o2", kind="entry-created"),
            "second outcome carries another Receipt": changed(base, "o2", receipt=STRAY),
        }
        for name, events in cases.items():
            with self.subTest(name):
                self.judge("replay", safe_retry_entries(), events, ["b"])

    def test_req_8_2c_violations_fail_naming_only_c(self):
        """Requirement 8.2 (c), 8.3, 8.5, 46.5: no reply-withheld for the first attempt, or a
        reply-sent for the second attempt with a status other than 200 or another Receipt,
        each fail with only (c) named."""
        base = safe_retry_events()
        cases = {
            "no reply-withheld for the first attempt": without(base, "w1"),
            "reply-sent with status 500": changed(base, "s2", status=500),
            "reply-sent carries another Receipt": changed(base, "s2", receipt=STRAY),
        }
        for name, events in cases.items():
            with self.subTest(name):
                self.judge("replay", safe_retry_entries(), events, ["c"])

    def test_req_8_8_missing_reply_sent_fails_c_only_after_a_re_read(self):
        """Requirement 8.8, 8.2 (c), 46.5: when the second attempt's reply-sent never lands,
        the Replay_Verifier waits for at least one re-read before it names (c) failed, so the
        reply arrives no sooner than one re-read interval after the request."""
        started = time.monotonic()
        _, result = self.judge("replay", safe_retry_entries(),
                               without(safe_retry_events(), "s2"), ["c"])
        self.assertGreaterEqual(time.monotonic() - started, server.REREAD_INTERVAL)
        self.assertIsNone(result["event_ids"]["reply_sent"])

    def test_req_8_2d_second_entry_fails_naming_only_d(self):
        """Requirement 8.2 (d), 8.3, 8.5, 46.5: a second Entry on the page (same guest,
        another Slip_Id) fails with only (d) named."""
        self.judge("replay", safe_retry_entries() + [("S-2", "Asha")], safe_retry_events(),
                   ["d"])

    def test_req_8_2e_entry_receipt_mismatch_fails_naming_e(self):
        """Requirement 8.2 (e), 8.3, 8.5, 46.5: when the Receipt in the Events differs from
        the original Slip_Id's Entry, or no Entry carries the original Slip_Id, (e) is
        named. (d) is named too: an Entry that passes (d) carries the original Slip_Id and
        the Receipt, so (e) cannot fail alone."""
        base = safe_retry_events()
        stray_receipts = [(n, {**spec, "receipt": STRAY} if "receipt" in spec else spec)
                          for n, spec in base]
        cases = {
            "the Events' Receipt is not the Entry's Receipt": (safe_retry_entries(),
                                                               stray_receipts),
            "the only Entry carries another Slip_Id": (safe_retry_entries(slip="S-9"), base),
        }
        for name, (entries, events) in cases.items():
            with self.subTest(name):
                self.judge("replay", entries, events, ["d", "e"])

    def test_req_8_8_and_46_8_passes_when_reply_sent_lands_1s_after_first_read(self):
        """Requirement 8.8, 46.8: the second attempt's reply-sent row is written by a
        background thread 1 s after the verify request starts, so the first read misses it.
        The Replay_Verifier reads again, passes, and names the late Event_Id."""
        events = safe_retry_events()
        reply_sent = dict(events)["s2"]
        written = write_history(self.db_path, "replay", safe_retry_entries(),
                                without(events, "s2"))
        late = {}

        def insert_late():
            time.sleep(LATE_REPLY_SECONDS)
            with closing(sqlite3.connect(self.db_path, timeout=10)) as db, db:
                late["id"] = insert_event(db, written.page, reply_sent, written)
            late["at"] = time.monotonic()

        writer = threading.Thread(target=insert_late, daemon=True)
        started = time.monotonic()
        writer.start()
        result = self.verify_page(written.page)
        answered = time.monotonic()
        writer.join(TIMEOUT)
        self.assertFalse(writer.is_alive(), "the late reply-sent writer did not finish")

        self.assertIn("id", late, "the late reply-sent row was not written")
        self.assertLessEqual(late["at"] - started, LATE_REPLY_SECONDS + 0.5)
        self.assertGreater(answered, late["at"], "the verdict came before the late row existed")
        self.assert_failing(result, [])
        self.assertEqual(result["event_ids"]["reply_sent"], late["id"])
        self.assertEqual(result["receipt"], written.receipts[0])


# --- Replay_Verifier requests and read failures ---------------------------------------

class ReplayVerifierRequestExamples(DeskTestCase):
    def test_req_8_9_bad_page_parameter_is_400_no_store_and_writes_nothing(self):
        """Requirement 8.9, 7.2: a missing, repeated, empty or 151-character page parameter,
        with or without the Scenario_Request flag, gets HTTP 400 with a JSON error and
        Cache-Control no-store, and every table stays unchanged. A 150-character page is
        accepted (a failed result, nothing stored for it), and a flagged Unissued_Page_Id
        gets the unknown-scenario 404 (Requirement 63.3)."""
        written = write_history(self.db_path, "replay", safe_retry_entries(),
                                safe_retry_events())
        before = ledger_snapshot(self.db_path)
        bad = {
            "missing page": "",
            "only another parameter": "pages=" + written.page,
            "repeated page": verify_query(written.page, False) + "&page=" + written.page,
            "empty page": "page=",
            "151-character page": "page=" + "p" * 151,
        }
        for flag in (False, True):
            for name, query in bad.items():
                with self.subTest(name, scenario=flag):
                    if flag:
                        query = "&".join(part for part in (query, "scenario=1") if part)
                    status, headers, body = verify(self.port, query)
                    self.assertEqual(status, 400, body)
                    self.assertEqual(headers.get("Cache-Control"), "no-store")
                    self.assertIsInstance(body, dict, body)
                    self.assertIsInstance(body.get("error"), str, body)
                    self.assertNotIn("passed", body)
                    self.assertEqual(ledger_snapshot(self.db_path), before)

        with self.subTest("150-character page"):
            result = self.verify_page("p" * 150, scenario=False)
            self.assert_failing(result, ALL_FAILING)
            self.assertEqual(result["counts"],
                             {"request_attempts": 0, "logical_operations": 0, "entries": 0})
            self.assertEqual(ledger_snapshot(self.db_path), before)

        with self.subTest("flagged Unissued_Page_Id"):
            status, headers, body = verify(self.port, verify_query(str(uuid.uuid4())))
            self.assertEqual(status, 404, body)
            self.assertEqual(headers.get("Cache-Control"), "no-store")
            self.assertEqual(body.get("code"), UNKNOWN_SCENARIO, body)
            self.assertEqual(ledger_snapshot(self.db_path), before)

    def test_req_8_3_read_failure_returns_failed_naming_the_read(self):
        """Requirement 8.3: when the Ledger file cannot be read, the Replay_Verifier replies
        200 with passed false, failing ["read"] and no Receipt, Slip_Id or Event_Id, with
        and without the Scenario_Request flag, and its read-only connection creates no
        database file."""
        written = write_history(self.db_path, "replay", safe_retry_entries(),
                                safe_retry_events())
        self.assert_failing(self.verify_page(written.page), [])
        db_path = Path(self.db_path)
        for suffix in ("", "-wal", "-shm"):
            Path(str(db_path) + suffix).unlink(missing_ok=True)
        for flag in (True, False):
            with self.subTest(scenario=flag):
                result = self.verify_page(written.page, scenario=flag)
                self.assertIs(result["passed"], False, result)
                self.assertEqual(result["failing"], ["read"], result)
                self.assertEqual(result["conditions"], {c: False for c in CONDITIONS})
                self.assertIsNone(result["receipt"])
                self.assertIsNone(result["slip"])
                self.assertEqual(set(result["event_ids"]), set(EVENT_ID_SOURCES))
                self.assertEqual(set(result["event_ids"].values()), {None})
                self.assertFalse(db_path.exists(), "the verify read created a database file")


# --- The story's backend flows ----------------------------------------------------------

class StoryBackendFlowExamples(DeskTestCase):
    def test_req_6_2_and_46_2_after_writing_commits_sends_no_bytes_and_logs_reply_withheld(self):
        """Requirement 6.2, 46.2: an after-writing Check_In on an issued page commits its
        Entry (seen in a read-only read of the Ledger) even though the connection closes
        with zero response bytes (the Lost_Acknowledgement), and records check-in-received
        with Fault after-writing, entry-created and a reply-withheld Event carrying that
        Request_Ref, Slip_Id and Receipt. A send-receipt control through the same socket
        helper does receive bytes."""
        page = self.new_scenario("incident")
        slip = self.issue_slip(page)
        self.assertEqual(raw_check_in(self.port, page, slip, "Asha", AFTER), b"")

        stored = page_rows(self.db_path, page)
        self.assertEqual([(r["page"], r["slip"], r["guest"]) for r in stored],
                         [(page, slip, "Asha")])
        received, outcome, withheld = self.settled_events(page, 3)
        self.assertEqual((received["kind"], received["slip"], received["guest"],
                          received["fault"]), ("check-in-received", slip, "Asha", AFTER))
        self.assertEqual((outcome["kind"], outcome["request_ref"], outcome["receipt"]),
                         ("entry-created", received["id"], stored[0]["receipt"]))
        self.assertEqual((withheld["kind"], withheld["request_ref"], withheld["slip"],
                          withheld["receipt"], withheld["status"]),
                         ("reply-withheld", received["id"], slip, stored[0]["receipt"], None))

        control = self.new_scenario("incident")
        control_slip = self.issue_slip(control)
        reply = raw_check_in(self.port, control, control_slip, "Asha", SEND)
        self.assertRegex(reply, rb"^HTTP/1\.[01] 200 ")

    def test_req_46_2_safe_retry_returns_same_receipt_and_adds_no_entry(self):
        """Requirement 46.2: after a Lost_Acknowledgement, a send-receipt retry with the same
        Slip_Id and guest replies 200 with the stored Entry (same Receipt and Saved_Time),
        leaves the Ledger's Entries unchanged and records entry-reused with that Receipt."""
        page = self.new_scenario("replay")
        slip = self.issue_slip(page)
        self.assertIsNone(check_in(self.port, page, slip, "Asha", AFTER))
        stored = page_rows(self.db_path, page)
        self.assertEqual(len(stored), 1, stored)

        status, retry = check_in(self.port, page, slip, "Asha", SEND)
        self.assertEqual(status, 200, retry)
        self.assertEqual(retry, stored[0])
        self.assertEqual(page_rows(self.db_path, page), stored)
        events = self.settled_events(page, 6)
        self.assertEqual((events[4]["kind"], events[4]["request_ref"], events[4]["receipt"]),
                         ("entry-reused", events[3]["id"], stored[0]["receipt"]))

    def test_req_46_2_unsafe_retry_creates_a_second_entry(self):
        """Requirement 46.2: after a Lost_Acknowledgement, a retry under a second issued
        Slip_Id for the same guest replies 200 with a new Receipt, and the Ledger then holds
        two Entries for that guest with different Slip_Ids; the retry is recorded as
        entry-created."""
        page = self.new_scenario("incident")
        first_slip = self.issue_slip(page)
        self.assertIsNone(check_in(self.port, page, first_slip, "Asha", AFTER))
        (original,) = page_rows(self.db_path, page)

        second_slip = self.issue_slip(page)
        self.assertNotEqual(second_slip, first_slip)
        status, retry = check_in(self.port, page, second_slip, "Asha", SEND)
        self.assertEqual(status, 200, retry)
        self.assertNotEqual(retry["receipt"], original["receipt"])
        stored = page_rows(self.db_path, page)
        self.assertEqual(stored, [original, retry])
        self.assertEqual([(r["slip"], r["guest"]) for r in stored],
                         [(first_slip, "Asha"), (second_slip, "Asha")])
        events = self.settled_events(page, 6)
        self.assertEqual((events[4]["kind"], events[4]["request_ref"], events[4]["receipt"]),
                         ("entry-created", events[3]["id"], retry["receipt"]))

    def test_req_6_3_send_receipt_replies_with_entry_and_logs_reply_sent_with_status(self):
        """Requirement 6.3: a send-receipt Check_In on an issued page replies 200 with the
        stored Entry and records a reply-sent Event with status 200 (in its column and its
        detail), the Entry's Receipt, the Slip_Id and the check-in-received Request_Ref."""
        page = self.new_scenario("incident")
        slip = self.issue_slip(page)
        status, body = check_in(self.port, page, slip, "Asha", SEND)
        self.assertEqual(status, 200, body)
        (entry,) = page_rows(self.db_path, page)
        self.assertEqual(body, entry)

        received, outcome, sent = self.settled_events(page, 3)
        self.assertEqual((received["kind"], received["fault"]), ("check-in-received", SEND))
        self.assertEqual((outcome["kind"], outcome["request_ref"]),
                         ("entry-created", received["id"]))
        self.assertEqual((sent["kind"], sent["status"], sent["receipt"], sent["slip"],
                          sent["request_ref"]),
                         ("reply-sent", 200, entry["receipt"], slip, received["id"]))
        self.assertEqual(json.loads(sent["detail"]), {"status": 200})


if __name__ == "__main__":
    unittest.main()
