"""Example tests for the Scenario_Issuer, the Slip_Issuer, the issued-slip rule and
the `unknown-scenario` reply.

Every test starts its own DeskServer on port 0 with a temporary SQLite file
(support.running_desk) and checks the real Ledger through read-only reads
(support.all_rows, support.all_events and a read of the scenarios and slips tables).
A Scenario_Request carries the query flag `?scenario=1` (design section 8.2a).
"""

import http.client
import json
import sqlite3
import time
import unittest
import uuid
from contextlib import closing
from pathlib import Path
from urllib.parse import quote

from support import HOST, TIMEOUT, all_events, all_rows, get, new_page, running_desk

SEND = "send-receipt"
AFTER = "after-writing"
KINDS = ("incident", "reconstruction", "replay")  # Requirement 3.7
MAX_SLIP_CHARS = 12                                # Requirement 4.5
UNKNOWN_SCENARIO = "unknown-scenario"              # Requirement 63.3
UNISSUED_SLIP_ERROR = "That slip was not issued for this page."
# reply-sent is written just after the reply bytes go out, so a client can hold its
# reply a moment before that Event lands. Polls wait at most this long.
SETTLE_SECONDS = 3.0


def parse(raw):
    try:
        return json.loads(raw)
    except (json.JSONDecodeError, UnicodeDecodeError):
        return raw


def post(port, path, body_bytes):
    """POST raw bytes to path (query string allowed). Return (status, body), or None when
    the connection closes with no reply (Lost_Reply)."""
    conn = http.client.HTTPConnection(HOST, port, timeout=TIMEOUT)
    try:
        conn.request("POST", path, body=body_bytes,
                     headers={"Content-Type": "application/json"})
        try:
            response = conn.getresponse()
        except http.client.RemoteDisconnected:
            return None
        return response.status, parse(response.read())
    finally:
        conn.close()


def post_json(port, path, obj):
    return post(port, path, json.dumps(obj).encode())


def flagged(path, on=True):
    """Return path as a Scenario_Request (with `?scenario=1`) when on, else unchanged."""
    return path + "?scenario=1" if on else path


def check_in_at(port, page, slip, guest, fault, scenario=True):
    """Send one check-in, as a Scenario_Request by default. Return (status, body) or None."""
    return post_json(port, flagged("/api/check-in", scenario),
                     {"page": page, "slip": slip, "guest": guest, "fault": fault})


def carbon_at(port, page, scenario=True):
    """Read the carbon copy, as a Scenario_Request by default. Return (status, body)."""
    path = "/api/carbon?page=" + quote(page, safe="")
    if scenario:
        path += "&scenario=1"
    status, _, raw = get(port, path)
    return status, parse(raw)


def issued_tables(db_path):
    """Return the scenarios and slips rows through a read-only connection."""
    uri = Path(db_path).resolve().as_uri() + "?mode=ro"
    with closing(sqlite3.connect(uri, uri=True)) as db:
        scenarios = db.execute(
            "SELECT page, kind, created_at FROM scenarios ORDER BY page").fetchall()
        slips = db.execute(
            "SELECT page, slip, issued_at FROM slips ORDER BY page, slip").fetchall()
    return {"scenarios": scenarios, "slips": slips}


def ledger_snapshot(db_path):
    """Every table the Desk_Server writes: Entries, Events, Scenario_Sessions, issued Slip_Ids."""
    return {"stays": all_rows(db_path), "events": all_events(db_path), **issued_tables(db_path)}


class DeskTestCase(unittest.TestCase):
    def setUp(self):
        desk = running_desk()
        self.desk = desk.__enter__()
        self.addCleanup(desk.__exit__, None, None, None)
        self.port = self.desk.port
        self.db_path = self.desk.db_path

    def new_scenario(self, kind="incident"):
        result = post_json(self.port, "/api/scenarios", {"kind": kind})
        self.assertIsNotNone(result)
        status, body = result
        self.assertEqual(status, 200, body)
        return body["page"]

    def issue_slip(self, page, scenario=True):
        result = post_json(self.port, flagged("/api/slips", scenario), {"page": page})
        self.assertIsNotNone(result)
        status, body = result
        self.assertEqual(status, 200, body)
        return body["slip"]

    def settled_events(self, count):
        """Wait (bounded) until the Event_Log holds count Events, then assert exactly count."""
        deadline = time.monotonic() + SETTLE_SECONDS
        events = all_events(self.db_path)
        while len(events) < count and time.monotonic() < deadline:
            time.sleep(0.01)
            events = all_events(self.db_path)
        self.assertEqual(len(events), count, [e["kind"] for e in events])
        return events

    def seed(self):
        """Put one issued page, one issued slip, one Entry and its three Events in the Ledger,
        so that 'unchanged' checks compare against a non-empty Ledger."""
        page = self.new_scenario("incident")
        slip = self.issue_slip(page)
        status, entry = check_in_at(self.port, page, slip, "Asha", SEND)
        self.assertEqual(status, 200, entry)
        self.settled_events(3)
        return page, slip, entry

    def assert_error(self, result, status, code=None):
        self.assertIsNotNone(result, "expected a JSON error reply, the connection closed")
        got_status, body = result
        self.assertEqual(got_status, status, body)
        self.assertIsInstance(body, dict, body)
        self.assertIsInstance(body.get("error"), str, body)
        if code is not None:
            self.assertEqual(body.get("code"), code, body)
        return body


class ScenarioIssuerExamples(DeskTestCase):
    def test_req_3_7_valid_kinds_store_and_return_a_v4_page_id(self):
        """Requirement 3.7, 44.6, 46.7: each of incident, reconstruction and replay returns
        200 with only the new Page_Id (a random version-4 UUID) and the kind, and the
        scenarios table stores that Page_Id with its kind and creation time. No Entry and
        no Event are written."""
        returned = {}
        for kind in KINDS:
            with self.subTest(kind=kind):
                status, body = post_json(self.port, "/api/scenarios", {"kind": kind})
                self.assertEqual(status, 200, body)
                self.assertEqual(set(body), {"page", "kind"}, body)
                self.assertEqual(body["kind"], kind)
                parsed = uuid.UUID(body["page"])
                self.assertEqual(parsed.version, 4, body)
                self.assertEqual(str(parsed), body["page"], "Page_Id is not in canonical form")
                returned[body["page"]] = kind
        self.assertEqual(len(returned), len(KINDS), "Page_Ids repeat across requests")
        stored = issued_tables(self.db_path)
        self.assertEqual({page: kind for page, kind, _ in stored["scenarios"]}, returned)
        for _, _, created_at in stored["scenarios"]:
            self.assertRegex(created_at, r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}\+00:00$")
        self.assertEqual(stored["slips"], [])
        self.assertEqual(all_rows(self.db_path), [])
        self.assertEqual(all_events(self.db_path), [])

    def test_req_3_8_unknown_kind_or_bad_body_is_400_and_stores_nothing(self):
        """Requirement 3.8, 46.7: another kind, a missing or non-string kind, or a body that
        breaks the Requirement 1.4 rules gets HTTP 400 with a JSON error, and every table
        stays unchanged."""
        self.seed()
        before = ledger_snapshot(self.db_path)
        cases = {
            "unknown kind": json.dumps({"kind": "audit"}).encode(),
            "upper-case kind": json.dumps({"kind": "INCIDENT"}).encode(),
            "padded kind": json.dumps({"kind": " replay"}).encode(),
            "empty kind": json.dumps({"kind": ""}).encode(),
            "numeric kind": json.dumps({"kind": 3}).encode(),
            "null kind": json.dumps({"kind": None}).encode(),
            "list kind": json.dumps({"kind": ["incident"]}).encode(),
            "missing kind": json.dumps({"page": new_page()}).encode(),
            "empty body": b"",
            "8193-byte body": b" " * 8193,
            "invalid JSON": b"{not json",
            "JSON list": json.dumps([{"kind": "incident"}]).encode(),
            "JSON string": json.dumps("incident").encode(),
        }
        for name, body in cases.items():
            with self.subTest(name):
                self.assert_error(post(self.port, "/api/scenarios", body), 400)
                self.assertEqual(ledger_snapshot(self.db_path), before)


class SlipIssuerExamples(DeskTestCase):
    def test_req_4_5_issued_page_gets_only_its_new_slip(self):
        """Requirement 4.5, 44.6, 46.7: on an issued Page_Id, flagged and unflagged Slip_Issuer
        requests return 200 with only the Page_Id and a new Slip_Id of at most 12 characters,
        and the slips table holds exactly the returned Slip_Ids. No Entry and no Event."""
        page = self.new_scenario("reconstruction")
        slips = []
        for scenario in (True, False, True):
            status, body = post_json(self.port, flagged("/api/slips", scenario), {"page": page})
            self.assertEqual(status, 200, body)
            self.assertEqual(set(body), {"page", "slip"}, body)
            self.assertEqual(body["page"], page)
            self.assertTrue(1 <= len(body["slip"]) <= MAX_SLIP_CHARS, body)
            slips.append(body["slip"])
        self.assertEqual(len(set(slips)), len(slips), slips)
        stored = issued_tables(self.db_path)["slips"]
        self.assertEqual(sorted(slip for p, slip, _ in stored if p == page), sorted(slips))
        self.assertEqual(all_rows(self.db_path), [])
        self.assertEqual(all_events(self.db_path), [])

    def test_req_4_6_bad_body_or_unissued_page_is_400_and_stores_nothing(self):
        """Requirement 4.6, 46.7: a Slip_Issuer body that breaks the Requirement 1.4 rules,
        flagged or not, and an unflagged request naming an Unissued_Page_Id get HTTP 400
        with a JSON error, and every table stays unchanged."""
        self.seed()
        before = ledger_snapshot(self.db_path)
        bad_bodies = {
            "missing page": json.dumps({"kind": "incident"}).encode(),
            "empty page": json.dumps({"page": ""}).encode(),
            "151-character page": json.dumps({"page": "p" * 151}).encode(),
            "numeric page": json.dumps({"page": 42}).encode(),
            "null page": json.dumps({"page": None}).encode(),
            "empty body": b"",
            "8193-byte body": b" " * 8193,
            "invalid JSON": b"{not json",
            "JSON list": json.dumps([{"page": new_page()}]).encode(),
        }
        for scenario in (False, True):
            for name, body in bad_bodies.items():
                with self.subTest(name, scenario=scenario):
                    result = post(self.port, flagged("/api/slips", scenario), body)
                    self.assert_error(result, 400)
                    self.assertEqual(ledger_snapshot(self.db_path), before)
        for name, page in {"uuid4 Page_Id": str(uuid.uuid4()), "hex Page_Id": new_page(),
                           "short Page_Id": "p"}.items():
            with self.subTest("unissued page, unflagged", page=name):
                result = post_json(self.port, "/api/slips", {"page": page})
                self.assert_error(result, 400)
                self.assertEqual(ledger_snapshot(self.db_path), before)


class IssuedSlipRuleExamples(DeskTestCase):
    def test_req_4_7_unissued_slip_on_issued_page_is_400_with_no_entry_or_event(self):
        """Requirement 4.7, 46.7: a Check_In on an issued Page_Id with a Slip_Id that was not
        issued for that Page_Id gets HTTP 400 with a JSON error and records no Entry and no
        Event, for both Faults and with or without the Scenario_Request flag. This includes
        a Slip_Id issued only for another page and a page with no slips issued yet."""
        page, _, _ = self.seed()                 # page holds S-1 only
        other = self.new_scenario("replay")
        self.issue_slip(other)
        other_only = self.issue_slip(other)      # issued for other, not for page
        empty = self.new_scenario("reconstruction")
        before = ledger_snapshot(self.db_path)
        cases = [
            (page, "K-07", "a hand-written slip"),
            (page, other_only, "a slip issued only for another page"),
            (empty, "S-1", "an issued page with no slips issued"),
        ]
        for target, slip, name in cases:
            for scenario in (True, False):
                for fault in (SEND, AFTER):
                    with self.subTest(name, scenario=scenario, fault=fault):
                        result = check_in_at(self.port, target, slip, "Asha", fault, scenario)
                        body = self.assert_error(result, 400)
                        self.assertEqual(body["error"], UNISSUED_SLIP_ERROR)
                        self.assertNotEqual(body.get("code"), UNKNOWN_SCENARIO, body)
                        self.assertEqual(ledger_snapshot(self.db_path), before)


class UnknownScenarioExamples(DeskTestCase):
    def test_req_63_3_flagged_check_in_on_unissued_page_is_404_unknown_scenario(self):
        """Requirement 63.3, 63.11: a flagged Check_In naming an Unissued_Page_Id gets HTTP 404
        with code unknown-scenario for both Faults (a reply even for after-writing), stores
        nothing and records no Event."""
        self.seed()
        before = ledger_snapshot(self.db_path)
        for page in (str(uuid.uuid4()), new_page()):
            for fault in (SEND, AFTER):
                with self.subTest(page=page, fault=fault):
                    result = check_in_at(self.port, page, "S-1", "Asha", fault)
                    self.assert_error(result, 404, code=UNKNOWN_SCENARIO)
                    self.assertEqual(ledger_snapshot(self.db_path), before)

    def test_req_63_3_flagged_carbon_on_unissued_page_is_404_without_carbon_read(self):
        """Requirement 63.3, 63.11: a flagged Carbon_Reader request naming an Unissued_Page_Id
        gets HTTP 404 with code unknown-scenario, records no carbon-read Event and stores
        nothing."""
        self.seed()
        before = ledger_snapshot(self.db_path)
        page = str(uuid.uuid4())
        self.assert_error(carbon_at(self.port, page), 404, code=UNKNOWN_SCENARIO)
        self.assertEqual(ledger_snapshot(self.db_path), before)
        self.assertEqual([e for e in all_events(self.db_path)
                          if e["kind"] == "carbon-read" and e["page"] == page], [])

    def test_req_63_3_flagged_slip_request_on_unissued_page_is_400_unknown_scenario(self):
        """Requirement 63.3, 4.6, 63.11: a flagged Slip_Issuer request naming an
        Unissued_Page_Id gets HTTP 400 (not 404) with code unknown-scenario, issues no
        Slip_Id and records no Event."""
        self.seed()
        before = ledger_snapshot(self.db_path)
        for page in (str(uuid.uuid4()), new_page()):
            with self.subTest(page=page):
                result = post_json(self.port, "/api/slips?scenario=1", {"page": page})
                self.assert_error(result, 400, code=UNKNOWN_SCENARIO)
                self.assertEqual(ledger_snapshot(self.db_path), before)


class BaselineOnUnissuedPagesExamples(DeskTestCase):
    def test_req_3_9_and_63_5_unflagged_requests_on_unissued_page_keep_baseline(self):
        """Requirement 3.9, 63.5, 46.7, 63.11: without the Scenario_Request flag, Check_In and
        Carbon_Reader on an Unissued_Page_Id behave as in the baseline: any Slip_Id is
        accepted, send-receipt replies with the Entry, after-writing closes with no reply,
        a Safe_Retry returns the same Receipt, and the carbon read lists the page's Entries
        and records a carbon-read Event. Nothing is added to the scenarios or slips tables."""
        page = new_page()
        self.assertEqual(carbon_at(self.port, page, scenario=False), (200, []))
        self.settled_events(1)

        status, first = check_in_at(self.port, page, "K-07", "Asha", SEND, scenario=False)
        self.assertEqual(status, 200, first)
        self.assertEqual((first["page"], first["slip"], first["guest"]), (page, "K-07", "Asha"))
        self.settled_events(4)

        self.assertIsNone(check_in_at(self.port, page, "K-08", "Asha", AFTER, scenario=False))
        self.settled_events(7)

        status, again = check_in_at(self.port, page, "K-08", "Asha", SEND, scenario=False)
        self.assertEqual(status, 200, again)
        self.settled_events(10)

        status, entries = carbon_at(self.port, page, scenario=False)
        self.assertEqual(status, 200, entries)
        stored = all_rows(self.db_path)
        self.assertEqual(entries, stored)
        self.assertEqual([(r["page"], r["slip"], r["guest"]) for r in stored],
                         [(page, "K-07", "Asha"), (page, "K-08", "Asha")])
        self.assertEqual(stored[0], first)
        self.assertEqual(again, stored[1])

        events = self.settled_events(11)
        self.assertEqual({e["page"] for e in events}, {page})
        self.assertEqual([e["kind"] for e in events], [
            "carbon-read",
            "check-in-received", "entry-created", "reply-sent",
            "check-in-received", "entry-created", "reply-withheld",
            "check-in-received", "entry-reused", "reply-sent",
            "carbon-read",
        ])
        self.assertEqual(issued_tables(self.db_path), {"scenarios": [], "slips": []})


class InterleavedSessionExamples(DeskTestCase):
    def test_req_43_6_interleaved_scenario_sessions_keep_entries_apart(self):
        """Requirement 43.6, 3.4, 46.7: two Scenario_Sessions whose requests interleave, and
        whose Slip_Ids are the same strings (S-1, S-2), keep their Entries and Events apart.
        A Safe_Retry on one page returns that page's Receipt, and each flagged carbon read
        lists only its own page's Entries."""
        a = self.new_scenario("incident")
        b = self.new_scenario("replay")
        a1 = self.issue_slip(a)
        b1 = self.issue_slip(b)
        a2 = self.issue_slip(a)
        b2 = self.issue_slip(b)
        self.assertEqual((a1, a2), (b1, b2), "both pages should count their slips separately")

        self.assertIsNone(check_in_at(self.port, a, a1, "Asha", AFTER))
        self.settled_events(3)
        status, b_first = check_in_at(self.port, b, b1, "Ravi", SEND)
        self.assertEqual(status, 200, b_first)
        self.settled_events(6)
        status, a_retry = check_in_at(self.port, a, a1, "Asha", SEND)
        self.assertEqual(status, 200, a_retry)
        self.settled_events(9)
        status, b_second = check_in_at(self.port, b, b2, "Ravi", SEND)
        self.assertEqual(status, 200, b_second)
        self.settled_events(12)
        status, a_second = check_in_at(self.port, a, a2, "Asha", SEND)
        self.assertEqual(status, 200, a_second)
        self.settled_events(15)

        stored = all_rows(self.db_path)
        rows_a = [r for r in stored if r["page"] == a]
        rows_b = [r for r in stored if r["page"] == b]
        self.assertEqual(len(stored), 4)
        self.assertEqual([(r["slip"], r["guest"]) for r in rows_a], [(a1, "Asha"), (a2, "Asha")])
        self.assertEqual([(r["slip"], r["guest"]) for r in rows_b], [(b1, "Ravi"), (b2, "Ravi")])
        # The Safe_Retry on page a reused page a's Entry, not page b's Entry with the same slip.
        self.assertEqual(a_retry, rows_a[0])
        self.assertNotEqual(a_retry["receipt"], b_first["receipt"])
        self.assertEqual([b_first, b_second], rows_b)
        self.assertEqual(a_second, rows_a[1])

        self.assertEqual(carbon_at(self.port, a), (200, rows_a))
        self.assertEqual(carbon_at(self.port, b), (200, rows_b))

        events = self.settled_events(17)
        by_id = {e["id"]: e for e in events}
        entry_page = {r["receipt"]: (r["page"], r["slip"]) for r in stored}
        for event in events:
            with self.subTest(event=event["id"], kind=event["kind"]):
                if event["receipt"] is not None:
                    self.assertEqual(entry_page[event["receipt"]], (event["page"], event["slip"]))
                if event["request_ref"] is not None:
                    self.assertEqual(by_id[event["request_ref"]]["page"], event["page"])
                if event["guest"] is not None:
                    self.assertEqual(event["guest"], "Asha" if event["page"] == a else "Ravi")
        self.assertEqual([e["kind"] for e in events if e["page"] == a], [
            "check-in-received", "entry-created", "reply-withheld",
            "check-in-received", "entry-reused", "reply-sent",
            "check-in-received", "entry-created", "reply-sent",
            "carbon-read",
        ])
        self.assertEqual([e["kind"] for e in events if e["page"] == b], [
            "check-in-received", "entry-created", "reply-sent",
            "check-in-received", "entry-created", "reply-sent",
            "carbon-read",
        ])


if __name__ == "__main__":
    unittest.main()
