"""Example tests for the Trace_Reader, the Health_Check, recovery from a Ledger error,
CORS and OPTIONS preflight, the host/port arguments and the static allow-list.

Every server test starts its own DeskServer on port 0 with a temporary SQLite file
(support.running_desk) and checks the real Ledger through read-only reads
(support.all_rows, support.all_events and a read of the scenarios and slips tables).
No Ledger method is replaced: database faults are made by changing the temporary
database file from outside the server. The static allow-list tests point
server.STATIC_DIR at a temporary folder, so nothing is left under bhoottrace/static/.
A Scenario_Request carries the query flag `?scenario=1` (design section 8.2a).
"""

import contextlib
import http.client
import io
import json
import os
import sqlite3
import tempfile
import time
import unittest
from contextlib import closing
from pathlib import Path
from types import SimpleNamespace
from unittest import mock
from urllib.parse import quote

from support import HOST, TIMEOUT, all_events, all_rows, check_in, get, new_page, running_desk, trace

import server  # noqa: E402 - support has put bhoottrace/ on sys.path

SEND = "send-receipt"
AFTER = "after-writing"
UNKNOWN_SCENARIO = "unknown-scenario"   # Requirement 63.3
NO_STORE = "no-store"                   # Requirements 7.3, 62.5
ALLOWED = "http://localhost:5500"       # origins on the test allow-list (Requirement 62.15)
SECOND_ALLOWED = "https://bhoottrace.example"
OTHER = "https://elsewhere.example"
PREFLIGHT_METHODS = "GET, POST, OPTIONS"
TRACE_COLUMNS = {"id", "page", "at", "kind", "slip", "receipt", "status", "request_ref",
                 "guest", "fault", "detail"}
# reply-sent is written just after the reply bytes go out, so a client can hold its
# reply a moment before that Event lands. Polls wait at most this long.
SETTLE_SECONDS = 3.0


def parse(raw):
    try:
        return json.loads(raw)
    except (json.JSONDecodeError, UnicodeDecodeError):
        return raw


def json_body(obj):
    return json.dumps(obj).encode()


def send(port, method, path, body=None, origin=None, headers=None):
    """Send one request with the path bytes exactly as given (no normalisation).

    Return a namespace with status, headers (http.client.HTTPMessage), raw body bytes and
    the parsed body, or None when the connection closes with no reply (Lost_Reply).
    """
    all_headers = dict(headers or {})
    if body is not None:
        all_headers.setdefault("Content-Type", "application/json")
    if origin is not None:
        all_headers["Origin"] = origin
    conn = http.client.HTTPConnection(HOST, port, timeout=TIMEOUT)
    try:
        conn.request(method, path, body=body, headers=all_headers)
        try:
            response = conn.getresponse()
        except http.client.RemoteDisconnected:
            return None
        raw = response.read()
        return SimpleNamespace(status=response.status, headers=response.msg, raw=raw,
                               body=parse(raw))
    finally:
        conn.close()


def cors_headers(reply):
    """Every Access-Control-* header of a reply, keyed by lower-case name."""
    return {name.lower(): value for name, value in reply.headers.items()
            if name.lower().startswith("access-control-")}


def issued_rows(db_path):
    """The scenarios and slips rows, through a read-only connection."""
    uri = Path(db_path).resolve().as_uri() + "?mode=ro"
    with closing(sqlite3.connect(uri, uri=True)) as db:
        scenarios = db.execute("SELECT * FROM scenarios ORDER BY page").fetchall()
        slips = db.execute("SELECT * FROM slips ORDER BY page, slip").fetchall()
    return {"scenarios": scenarios, "slips": slips}


def ledger_snapshot(db_path):
    """Every table the Desk_Server writes: Entries, Events, Scenario_Sessions, issued Slip_Ids."""
    return {"stays": all_rows(db_path), "events": all_events(db_path), **issued_rows(db_path)}


def alter_ledger(db_path, *statements):
    """Change the Ledger file from outside the Desk_Server: the injected database fault."""
    with closing(sqlite3.connect(db_path, timeout=TIMEOUT)) as db, db:
        for statement in statements:
            db.execute(statement)


class DeskCase(unittest.TestCase):
    allowed_origins = ()   # same origin only, as when ALLOWED_ORIGIN is unset

    def setUp(self):
        desk = running_desk(allowed_origins=self.allowed_origins)
        self.desk = desk.__enter__()
        self.addCleanup(desk.__exit__, None, None, None)
        self.port = self.desk.port
        self.db_path = self.desk.db_path

    def settled_events(self, count):
        """Wait (bounded) until the Event_Log holds count Events, then assert exactly count."""
        deadline = time.monotonic() + SETTLE_SECONDS
        events = all_events(self.db_path)
        while len(events) < count and time.monotonic() < deadline:
            time.sleep(0.01)
            events = all_events(self.db_path)
        self.assertEqual(len(events), count, [e["kind"] for e in events])
        return events

    def new_scenario(self, kind="incident"):
        reply = send(self.port, "POST", "/api/scenarios", json_body({"kind": kind}))
        self.assertEqual(reply.status, 200, reply.body)
        return reply.body["page"]

    def issue_slip(self, page):
        reply = send(self.port, "POST", "/api/slips?scenario=1", json_body({"page": page}))
        self.assertEqual(reply.status, 200, reply.body)
        return reply.body["slip"]

    def assert_json_error(self, reply, status, code=None):
        """A JSON error reply: the status, {"error": str[, "code"]}, and Cache-Control: no-store."""
        self.assertIsNotNone(reply, "expected a JSON error reply, the connection closed")
        self.assertEqual(reply.status, status, reply.body)
        self.assertEqual(reply.headers.get_content_type(), "application/json")
        self.assertEqual(reply.headers.get("Cache-Control"), NO_STORE)
        self.assertIsInstance(reply.body, dict, reply.body)
        self.assertIsInstance(reply.body.get("error"), str, reply.body)
        if code is not None:
            self.assertEqual(reply.body.get("code"), code, reply.body)
        return reply.body

    def assert_cors_for(self, reply, origin):
        """The CORS headers of Requirement 62.15 for this origin, never a wildcard or credentials."""
        self.assertEqual(reply.headers.get_all("Access-Control-Allow-Origin"), [origin])
        vary = [part.strip() for value in reply.headers.get_all("Vary", [])
                for part in value.split(",")]
        self.assertIn("Origin", vary)
        self.assertEqual(reply.headers.get("Access-Control-Allow-Headers"), "Content-Type")
        self.assert_no_wildcard_or_credentials(reply)

    def assert_no_wildcard_or_credentials(self, reply):
        found = cors_headers(reply)
        self.assertNotIn("access-control-allow-credentials", found)
        for name, value in found.items():
            self.assertNotIn("*", value, name)

    def assert_no_cors(self, reply):
        self.assertEqual(cors_headers(reply), {})


class TraceReaderExamples(DeskCase):
    def test_req_7_1_trace_lists_only_the_page_events_in_ascending_event_id_order(self):
        """Requirement 7.1, 46.3: a trace naming one Page_Id returns 200 with a JSON list of
        exactly that page's Events in ascending Event_Id order, each with its stored columns
        and `detail` as the object it encodes; another page's interleaved Events are left out."""
        page, other = new_page(), new_page()
        self.assertEqual(check_in(self.port, page, "K-07", "Asha", SEND)[0], 200)
        self.settled_events(3)
        self.assertEqual(check_in(self.port, other, "K-07", "Ravi", SEND)[0], 200)
        self.settled_events(6)
        self.assertIsNone(check_in(self.port, page, "K-08", "Asha", AFTER))
        self.settled_events(9)
        carbon = send(self.port, "GET", "/api/carbon?page=" + quote(page, safe=""))
        self.assertEqual(carbon.status, 200, carbon.body)
        events = self.settled_events(10)

        status, body = trace(self.port, page)
        self.assertEqual(status, 200, body)
        expected = [dict(e, detail=json.loads(e["detail"])) for e in events if e["page"] == page]
        self.assertEqual(body, expected)
        ids = [event["id"] for event in body]
        self.assertEqual(ids, sorted(set(ids)), "Event_Ids must be strictly ascending")
        self.assertEqual([event["kind"] for event in body], [
            "check-in-received", "entry-created", "reply-sent",
            "check-in-received", "entry-created", "reply-withheld", "carbon-read"])
        self.assertTrue(all(set(event) == TRACE_COLUMNS for event in body), body)
        self.assertEqual(body[-1]["detail"], {"count": 2})

        status, other_body = trace(self.port, other)
        self.assertEqual(status, 200, other_body)
        self.assertEqual([e["kind"] for e in other_body],
                         ["check-in-received", "entry-created", "reply-sent"])
        self.assertEqual({e["page"] for e in other_body}, {other})
        self.assertEqual(other_body[0]["guest"], "Ravi")

    def test_req_7_2_missing_repeated_empty_or_long_page_is_400_json(self):
        """Requirement 7.2, 46.3: a missing, repeated, empty or 151-character page parameter
        gets HTTP 400 with a JSON error (also when only the Scenario_Request flag is sent),
        and changes nothing; exactly 150 characters is accepted."""
        page = new_page()
        self.assertEqual(check_in(self.port, page, "K-07", "Asha", SEND)[0], 200)
        self.settled_events(3)
        before = ledger_snapshot(self.db_path)
        cases = {
            "missing": "",
            "missing, flag only": "?scenario=1",
            "repeated, two values": f"?page={page}&page={new_page()}",
            "repeated, same value": f"?page={page}&page={page}",
            "empty": "?page=",
            "151 characters": "?page=" + "p" * 151,
        }
        for name, query in cases.items():
            with self.subTest(name):
                self.assert_json_error(send(self.port, "GET", "/api/trace" + query), 400)
        self.assertEqual(ledger_snapshot(self.db_path), before)
        self.assertEqual(trace(self.port, "p" * 150), (200, []))

    def test_req_7_3_trace_reads_only_adds_nothing_and_sends_no_store(self):
        """Requirement 7.3, 46.3: trace replies (200 and 400, flagged and not) send
        Cache-Control: no-store and add no Event or Entry; a trace still answers while
        another connection holds the Ledger's write lock, so it needs no write."""
        page = self.new_scenario("incident")
        slip = self.issue_slip(page)
        self.assertEqual(check_in(self.port, page, slip, "Asha", SEND)[0], 200)
        self.settled_events(3)
        before = ledger_snapshot(self.db_path)
        quoted = quote(page, safe="")
        for query, status in ((f"?page={quoted}", 200), (f"?page={quoted}&scenario=1", 200),
                              (f"?page={new_page()}", 200), ("?page=", 400)):
            with self.subTest(query=query):
                reply = send(self.port, "GET", "/api/trace" + query)
                self.assertEqual(reply.status, status, reply.body)
                self.assertEqual(reply.headers.get("Cache-Control"), NO_STORE)
        self.assertEqual(ledger_snapshot(self.db_path), before)

        with closing(sqlite3.connect(self.db_path, timeout=TIMEOUT, isolation_level=None)) as writer:
            writer.execute("BEGIN IMMEDIATE")
            try:
                status, body = trace(self.port, page)
            finally:
                writer.execute("ROLLBACK")
        self.assertEqual(status, 200, body)
        self.assertEqual([event["kind"] for event in body],
                         ["check-in-received", "entry-created", "reply-sent"])
        self.assertEqual(ledger_snapshot(self.db_path), before)

    def test_req_63_3_flagged_trace_of_unissued_page_is_404_unknown_scenario(self):
        """Requirement 63.3, 7.3: a Scenario_Request trace naming a Page_Id the Ledger does not
        hold as issued gets 404 with code unknown-scenario and no-store, even when that page
        has Events, and stores nothing; unflagged it keeps the baseline 200, and an issued
        page flagged returns 200."""
        unissued = new_page()
        self.assertEqual(check_in(self.port, unissued, "K-07", "Asha", SEND)[0], 200)
        self.settled_events(3)
        issued = self.new_scenario("reconstruction")
        before = ledger_snapshot(self.db_path)

        reply = send(self.port, "GET", f"/api/trace?page={unissued}&scenario=1")
        self.assert_json_error(reply, 404, code=UNKNOWN_SCENARIO)
        self.assertEqual(ledger_snapshot(self.db_path), before)

        status, body = trace(self.port, unissued)
        self.assertEqual((status, len(body)), (200, 3), body)
        reply = send(self.port, "GET", f"/api/trace?page={quote(issued, safe='')}&scenario=1")
        self.assertEqual((reply.status, reply.body), (200, []))
        self.assertEqual(ledger_snapshot(self.db_path), before)


class HealthCheckExamples(DeskCase):
    def test_req_62_5_health_is_200_ready_with_no_store_and_adds_nothing(self):
        """Requirement 62.5, 62.19: once the Ledger has initialised, GET /api/health replies
        200 with exactly {"ready": true} as application/json with Cache-Control: no-store,
        carries no Page_Id, Slip_Id, Entry or Event, and adds nothing to any table."""
        page = self.new_scenario("replay")
        slip = self.issue_slip(page)
        self.assertEqual(check_in(self.port, page, slip, "Asha", SEND)[0], 200)
        self.settled_events(3)
        before = ledger_snapshot(self.db_path)
        for attempt in range(2):
            with self.subTest(attempt=attempt):
                reply = send(self.port, "GET", "/api/health")
                self.assertEqual(reply.status, 200, reply.body)
                self.assertEqual(reply.headers.get_content_type(), "application/json")
                self.assertEqual(reply.headers.get("Cache-Control"), NO_STORE)
                self.assertEqual(reply.body, {"ready": True})
        self.assertEqual(ledger_snapshot(self.db_path), before)

    def test_req_62_6_health_is_503_json_when_a_ledger_table_is_missing(self):
        """Requirement 62.6, 62.19: when the readiness probe finds a Ledger table missing
        (here `slips`, dropped from outside the server), GET /api/health replies 503 with a
        JSON error and no-store, and leaves the other tables unchanged."""
        page = new_page()
        self.assertEqual(check_in(self.port, page, "K-07", "Asha", SEND)[0], 200)
        self.settled_events(3)
        alter_ledger(self.db_path, "DROP TABLE slips")
        before = (all_rows(self.db_path), all_events(self.db_path))
        body = self.assert_json_error(send(self.port, "GET", "/api/health"), 503)
        self.assertNotIn("ready", body)
        self.assertEqual((all_rows(self.db_path), all_events(self.db_path)), before)

    def test_req_62_6_health_is_503_json_when_the_database_file_is_gone(self):
        """Requirement 62.6, 62.19: when the probe hits a database error because the
        database file cannot be opened (removed while the server runs), GET /api/health
        replies 503 with a JSON error and no-store, and does not create the file again."""
        for suffix in ("", "-wal", "-shm"):
            Path(str(self.db_path) + suffix).unlink(missing_ok=True)
        body = self.assert_json_error(send(self.port, "GET", "/api/health"), 503)
        self.assertNotIn("ready", body)
        self.assertFalse(Path(self.db_path).exists())


class LedgerErrorExamples(DeskCase):
    def test_req_43_7_ledger_error_mid_request_is_500_json_and_later_requests_succeed(self):
        """Requirement 43.7: when the Ledger raises a database error in the middle of a
        request (the `stays` table is renamed away, so a Check_In fails after its
        check-in-received insert and a Carbon_Reader read fails), the Desk_Server replies
        500 with a JSON error, the failed transaction leaves no Event, and once the table is
        back the same server answers the next Check_In and Health_Check normally."""
        page = new_page()
        self.assertEqual(check_in(self.port, page, "K-07", "Asha", SEND)[0], 200)
        events_before = self.settled_events(3)
        alter_ledger(self.db_path, "ALTER TABLE stays RENAME TO stays_away")

        body = {"page": page, "slip": "K-08", "guest": "Ravi", "fault": SEND}
        self.assert_json_error(send(self.port, "POST", "/api/check-in", json_body(body)), 500)
        self.assert_json_error(
            send(self.port, "GET", "/api/carbon?page=" + quote(page, safe="")), 500)
        self.assertEqual(all_events(self.db_path), events_before)

        alter_ledger(self.db_path, "ALTER TABLE stays_away RENAME TO stays")
        status, entry = check_in(self.port, page, "K-08", "Ravi", SEND)
        self.assertEqual(status, 200, entry)
        self.assertEqual((entry["slip"], entry["guest"]), ("K-08", "Ravi"))
        self.assertEqual([(row["slip"], row["guest"]) for row in all_rows(self.db_path)],
                         [("K-07", "Asha"), ("K-08", "Ravi")])
        self.assertEqual(send(self.port, "GET", "/api/health").status, 200)


class CorsAllowListExamples(DeskCase):
    allowed_origins = (ALLOWED, SECOND_ALLOWED)

    def api_requests(self):
        """(name, method, path, body, expected status): success and error /api/* replies."""
        page = self.new_scenario("incident")
        slip = self.issue_slip(page)
        quoted = quote(page, safe="")
        check_in_body = {"page": page, "slip": slip, "guest": "Asha", "fault": SEND}
        return [
            ("health", "GET", "/api/health", None, 200),
            ("scenario issuer", "POST", "/api/scenarios", json_body({"kind": "incident"}), 200),
            ("slip issuer", "POST", "/api/slips?scenario=1", json_body({"page": page}), 200),
            ("check-in", "POST", "/api/check-in?scenario=1", json_body(check_in_body), 200),
            ("carbon", "GET", f"/api/carbon?page={quoted}&scenario=1", None, 200),
            ("trace", "GET", f"/api/trace?page={quoted}&scenario=1", None, 200),
            ("verify", "GET", f"/api/verify?page={quoted}&scenario=1", None, 200),
            ("trace without page", "GET", "/api/trace", None, 400),
            ("bad check-in body", "POST", "/api/check-in", b"{}", 400),
            ("unknown kind", "POST", "/api/scenarios", json_body({"kind": "party"}), 400),
            ("unknown scenario", "GET", f"/api/trace?page={new_page()}&scenario=1", None, 404),
            ("unknown route", "GET", "/api/nope", None, 404),
        ]

    def test_req_62_15_allowed_origins_get_cors_headers_on_every_api_reply(self):
        """Requirement 62.15: for each origin on the allow-list, every /api/* reply, success
        and error alike, carries Access-Control-Allow-Origin equal to that origin (never *),
        Vary: Origin and Access-Control-Allow-Headers: Content-Type, and no credentials header."""
        requests = self.api_requests()
        for origin in (ALLOWED, SECOND_ALLOWED):
            for name, method, path, body, status in requests:
                with self.subTest(origin=origin, request=name):
                    reply = send(self.port, method, path, body, origin=origin)
                    self.assertIsNotNone(reply)
                    self.assertEqual(reply.status, status, reply.body)
                    self.assert_cors_for(reply, origin)

    def test_req_62_15_other_null_or_missing_origin_gets_no_cors_headers(self):
        """Requirement 62.15: on the same server, a request from an origin not on the
        allow-list (including a look-alike with the allowed origin as prefix), the opaque
        origin "null", or with no Origin header gets the same status and no
        Access-Control-* header."""
        requests = self.api_requests()
        for origin in (OTHER, ALLOWED + ".evil.example", "http://localhost:5501", "null", None):
            for name, method, path, body, status in requests:
                with self.subTest(origin=origin, request=name):
                    reply = send(self.port, method, path, body, origin=origin)
                    self.assertIsNotNone(reply)
                    self.assertEqual(reply.status, status, reply.body)
                    self.assert_no_cors(reply)

    def test_req_62_15_options_preflight_from_allowed_origin_is_204(self):
        """Requirement 62.15 (design 8.2b): OPTIONS on an /api/* path from an allowed origin
        replies 204 with no body, the CORS headers for that origin,
        Access-Control-Allow-Methods: GET, POST, OPTIONS and Access-Control-Max-Age: 600,
        and stores nothing."""
        before = ledger_snapshot(self.db_path)
        asks = {"Access-Control-Request-Method": "POST",
                "Access-Control-Request-Headers": "content-type"}
        paths = ("/api/check-in?scenario=1", "/api/scenarios", "/api/slips?scenario=1",
                 f"/api/trace?page={new_page()}&scenario=1")
        for origin in (ALLOWED, SECOND_ALLOWED):
            for path in paths:
                with self.subTest(origin=origin, path=path):
                    reply = send(self.port, "OPTIONS", path, origin=origin, headers=asks)
                    self.assertEqual(reply.status, 204, reply.body)
                    self.assertEqual(reply.raw, b"")
                    self.assert_cors_for(reply, origin)
                    self.assertEqual(reply.headers.get("Access-Control-Allow-Methods"),
                                     PREFLIGHT_METHODS)
                    self.assertEqual(reply.headers.get("Access-Control-Max-Age"), "600")
        self.assertEqual(ledger_snapshot(self.db_path), before)

    def test_req_62_15_options_from_other_origin_or_outside_api_is_404_without_cors(self):
        """Requirement 62.15 (design 8.2b): OPTIONS on /api/* from an origin not on the
        allow-list, "null" or no Origin keeps the 404 JSON reply, and OPTIONS outside /api/
        stays 404 even from an allowed origin; none of these replies has a CORS header."""
        for origin in (OTHER, "null", None):
            with self.subTest(origin=origin):
                reply = send(self.port, "OPTIONS", "/api/check-in", origin=origin,
                             headers={"Access-Control-Request-Method": "POST"})
                self.assert_json_error(reply, 404)
                self.assert_no_cors(reply)
        for path in ("/", "/static/scene.js", "/api", "/apix/check-in"):
            with self.subTest(path=path):
                reply = send(self.port, "OPTIONS", path, origin=ALLOWED,
                             headers={"Access-Control-Request-Method": "POST"})
                self.assertEqual(reply.status, 404)
                self.assert_no_cors(reply)


class CorsUnsetExamples(DeskCase):
    allowed_origins = server.parse_args([], {}).allowed_origins   # ALLOWED_ORIGIN unset

    def test_req_62_15_no_cors_headers_when_allowed_origin_is_unset(self):
        """Requirement 62.15: with ALLOWED_ORIGIN unset the server is same origin only: no
        /api/* reply, success or error, has an Access-Control-* header for any Origin, and
        OPTIONS /api/* stays 404 without one."""
        self.assertEqual(self.allowed_origins, ())
        self.assertEqual(self.desk.server.allowed_origins, frozenset())
        page = new_page()
        requests = (("/api/health", 200), (f"/api/trace?page={page}", 200),
                    ("/api/trace", 400), ("/api/nope", 404))
        for origin in (ALLOWED, OTHER, "null", None):
            for path, status in requests:
                with self.subTest(origin=origin, path=path):
                    reply = send(self.port, "GET", path, origin=origin)
                    self.assertEqual(reply.status, status, reply.body)
                    self.assert_no_cors(reply)
            with self.subTest(origin=origin, path="OPTIONS /api/check-in"):
                reply = send(self.port, "OPTIONS", "/api/check-in", origin=origin)
                self.assert_json_error(reply, 404)
                self.assert_no_cors(reply)

    def test_req_62_15_wildcard_and_null_are_never_allowed(self):
        """Requirement 62.15: "*" and "null" given by ALLOWED_ORIGIN or --allowed-origin are
        dropped, so a server given only those values is same origin only and never answers
        with a wildcard origin or a credentials header."""
        self.assertEqual(server.parse_args([], {"ALLOWED_ORIGIN": "*, null"}).allowed_origins, ())
        self.assertEqual(server.parse_args(["--allowed-origin", "*"], {}).allowed_origins, ())
        with running_desk(allowed_origins=("*", "null", " * ")) as desk:
            self.assertEqual(desk.server.allowed_origins, frozenset())
            for origin in (ALLOWED, "null", "*"):
                with self.subTest(origin=origin):
                    reply = send(desk.port, "GET", "/api/health", origin=origin)
                    self.assertEqual(reply.status, 200, reply.body)
                    self.assert_no_cors(reply)
                    reply = send(desk.port, "OPTIONS", "/api/check-in", origin=origin)
                    self.assertEqual(reply.status, 404, reply.body)
                    self.assert_no_cors(reply)


class HostAndPortArgumentExamples(unittest.TestCase):
    def test_req_44_5_host_defaults_to_127_0_0_1(self):
        """Requirement 44.5: without --host the Desk_Server binds 127.0.0.1, also when the
        hosting environment sets PORT and ALLOWED_ORIGIN; another interface only when the
        host is given on the command line."""
        for environ in ({}, {"PORT": "10000"}, {"PORT": "10000", "ALLOWED_ORIGIN": ALLOWED}):
            with self.subTest(environ=environ):
                self.assertEqual(server.parse_args([], environ).host, "127.0.0.1")
        self.assertEqual(server.parse_args(["--host", "0.0.0.0"], {}).host, "0.0.0.0")

        args = server.parse_args(["--port", "0"], {})
        with tempfile.TemporaryDirectory() as tmp:
            desk = server.make_server(Path(tmp) / "bind.sqlite", args.host, args.port,
                                      args.allowed_origins)
            try:
                self.assertEqual(desk.server_address[0], "127.0.0.1")
            finally:
                desk.server_close()

    def test_req_49_2_port_comes_from_port_env_else_8000(self):
        """Requirement 49.2: --port defaults to $PORT when the hosting environment sets it
        (surrounding spaces ignored), to 8000 when PORT is unset, empty or blank, and a
        --port on the command line wins (even over an unusable $PORT)."""
        cases = (({}, 8000), ({"PORT": ""}, 8000), ({"PORT": "  "}, 8000),
                 ({"PORT": "10000"}, 10000), ({"PORT": " 10000 "}, 10000), ({"PORT": "0"}, 0))
        for environ, port in cases:
            with self.subTest(environ=environ):
                self.assertEqual(server.parse_args([], environ).port, port)
        self.assertEqual(server.parse_args(["--port", "9001"], {"PORT": "10000"}).port, 9001)
        self.assertEqual(server.parse_args(["--port", "9001"], {"PORT": "abc"}).port, 9001)

    def test_req_49_2_unusable_port_env_exits_with_status_2(self):
        """Requirement 49.2: a $PORT that is not a port number from 0 to 65535 stops start-up
        with exit status 2 and an error naming the port, instead of binding elsewhere."""
        for value in ("abc", "70000", "-1", "80.5"):
            with self.subTest(PORT=value):
                errors = io.StringIO()
                with contextlib.redirect_stderr(errors), self.assertRaises(SystemExit) as stop:
                    server.parse_args([], {"PORT": value})
                self.assertEqual(stop.exception.code, 2)
                self.assertIn("port", errors.getvalue().lower())

    def test_req_62_15_allowed_origins_come_from_env_or_command_line(self):
        """Requirement 62.15: the allow-list is ALLOWED_ORIGIN from the hosting environment
        (comma list; spaces, a trailing / and repeats dropped) or --allowed-origin on the
        command line, which wins; unset or empty means none."""
        self.assertEqual(server.parse_args([], {}).allowed_origins, ())
        self.assertEqual(server.parse_args([], {"ALLOWED_ORIGIN": ""}).allowed_origins, ())
        environ = {"ALLOWED_ORIGIN": f" {ALLOWED}/ , {SECOND_ALLOWED},{ALLOWED}"}
        self.assertEqual(server.parse_args([], environ).allowed_origins,
                         (ALLOWED, SECOND_ALLOWED))
        self.assertEqual(server.parse_args(["--allowed-origin", SECOND_ALLOWED],
                                           {"ALLOWED_ORIGIN": ALLOWED}).allowed_origins,
                         (SECOND_ALLOWED,))


# Files laid out like bhoottrace/static/: (content type, bytes) for each file that is served.
SERVED = {
    "index.html": ("text/html; charset=utf-8", b"<!doctype html><title>desk</title>\n"),
    "scene.js": ("text/javascript", b"export const scene = 1;\n"),
    "vendor/three.module.js": ("text/javascript", b"export const REVISION = 'test';\n"),
    "vendor/addons/loaders/GLTFLoader.js": ("text/javascript", b"export class GLTFLoader {}\n"),
    "assets/textures/wallpaper.webp": ("image/webp", b"RIFF\x00\x00\x00\x00WEBPVP8 "),
    "assets/audio/v-d11.m4a": ("audio/mp4", b"\x00\x00\x00\x18ftypM4A "),
    "assets/assets.json": ("application/json", b'{"assets": []}\n'),
    "geometry/materials.js": ("text/javascript", b"export const MATERIALS = {};\n"),
}
# Files that exist on disk but must never be served.
HIDDEN_FILES = (".secret.js", "vendor/.cache.js", "assets/.private/notes.json")
OFF_LIST_FILES = ("other/file.js", "notes.txt", "vendor/readme.md")
OUTSIDE_FILES = ("server.py", "outside/secret.js", "outside/secret.json")  # beside static/


class StaticAllowListExamples(unittest.TestCase):
    """server.STATIC_DIR points at a temporary static/ folder with a server.py and an
    outside/ folder beside it, so the real bhoottrace/static/ is never touched."""

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.static = self.root / "static"
        files = {rel: data for rel, (_, data) in SERVED.items()}
        files.update({rel: b"never served\n" for rel in HIDDEN_FILES + OFF_LIST_FILES})
        for rel, data in files.items():
            self.write(self.static / rel, data)
        for rel in OUTSIDE_FILES:
            self.write(self.root / rel, b"outside static\n")
        patcher = mock.patch.object(server, "STATIC_DIR", self.static)
        patcher.start()
        self.addCleanup(patcher.stop)
        desk = running_desk()
        self.port = desk.__enter__().port
        self.addCleanup(desk.__exit__, None, None, None)

    @staticmethod
    def write(path, data):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)

    def assert_rejected(self, rel):
        """static_file() refuses rel, and GET /static/<rel> (path sent as is) is 404."""
        self.assertIsNone(server.static_file(rel))
        reply = send(self.port, "GET", "/static/" + rel)
        self.assertEqual(reply.status, 404, reply.raw[:200])
        self.assertNotIn(b"outside static", reply.raw)
        self.assertNotIn(b"never served", reply.raw)

    def test_req_2_7_allow_list_serves_vendor_and_assets_files(self):
        """Requirement 2.7: plain files directly in static/ and files at any depth under
        static/vendor/, static/assets/ and static/geometry/ with an allow-listed suffix
        (.html, .js, .webp, .m4a, .json) are served with their content type, by
        static_file() and over HTTP."""
        for rel, (content_type, data) in SERVED.items():
            with self.subTest(rel):
                self.assertEqual(server.static_file(rel), self.static / rel)
                self.assertEqual(get(self.port, "/static/" + rel), (200, content_type, data))
        self.assertEqual(get(self.port, "/"), (200, *SERVED["index.html"]))

    def test_req_2_7_allow_list_rejects_traversal_and_paths_off_the_list(self):
        """Requirement 2.7: `..` segments (even ones that resolve inside static/),
        percent-encoded dots (not decoded), absolute and backslash paths, sub-folders other
        than vendor/, assets/ and geometry/, and suffixes outside the list are all refused
        with 404."""
        cases = [
            "../server.py",
            "../outside/secret.js",
            "vendor/../../server.py",
            "vendor/../../outside/secret.js",
            "assets/../../outside/secret.json",
            "vendor/../scene.js",
            "assets/../vendor/three.module.js",
            "geometry/../../server.py",
            "%2e%2e/outside/secret.js",
            "vendor/%2e%2e/%2e%2e/outside/secret.js",
            "vendor/..%2f..%2foutside/secret.js",
            str(self.root / "outside" / "secret.js"),
            "vendor\\..\\..\\outside\\secret.js",
            *OFF_LIST_FILES,
            "vendor",
            "missing.js",
            "vendor/missing.js",
        ]
        for rel in cases:
            with self.subTest(rel):
                self.assert_rejected(rel)
        self.assertIsNone(server.static_file("vendor/three.module.js\x00.js"))

    def test_req_2_7_allow_list_rejects_hidden_files_and_segments(self):
        """Requirement 2.7: dot-prefixed files and folders, `.` segments and empty segments
        are refused with 404, in static/, vendor/ and assets/ alike."""
        cases = [*HIDDEN_FILES, "./scene.js", "vendor/./three.module.js",
                 "vendor//three.module.js", "assets/textures//wallpaper.webp", "vendor/", ""]
        for rel in cases:
            with self.subTest(rel):
                self.assert_rejected(rel)

    def test_req_2_7_allow_list_rejects_symlinks(self):
        """Requirement 2.7: a symlink anywhere between static/ and the file is refused with
        404, whether it points outside static/ (file or folder) or at a servable file."""
        links = {
            "link.js": self.root / "outside" / "secret.js",
            "vendor/link.js": self.root / "outside" / "secret.js",
            "vendor/inside-link.js": self.static / "scene.js",
            "assets/linked": self.root / "outside",
            "vendor/linked-addons": self.static / "vendor" / "addons",
        }
        try:
            for rel, target in links.items():
                os.symlink(target, self.static / rel)
        except (OSError, NotImplementedError) as error:
            self.skipTest(f"symlinks are not available here: {error}")
        for rel in ("link.js", "vendor/link.js", "vendor/inside-link.js",
                    "assets/linked/secret.json", "vendor/linked-addons/loaders/GLTFLoader.js"):
            with self.subTest(rel):
                self.assert_rejected(rel)
        self.assertEqual(server.static_file("scene.js"), self.static / "scene.js")


if __name__ == "__main__":
    unittest.main()
