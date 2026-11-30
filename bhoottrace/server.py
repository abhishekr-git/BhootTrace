"""BhootTrace opening scene: a standard-library web server and SQLite Ledger.

The Ledger logic is copied from guestbook.py (the behavior reference), with one
change: the table is created with IF NOT EXISTS in a fixed file so entries
survive a restart.
"""

import argparse
import json
import os
import sqlite3
import time
import urllib.parse
import uuid
from contextlib import closing
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import NamedTuple


APP_DIR = Path(__file__).resolve().parent
DEFAULT_DB_PATH = APP_DIR / "bhoottrace.sqlite"


class SlipConflict(Exception):
    def __init__(self, message, request_ref=None):
        super().__init__(message)
        # Event_Id of this request's check-in-received event, for the 409 Reply_Event.
        self.request_ref = request_ref


class RegisterResult(NamedTuple):
    row: dict          # the Entry (created or reused)
    request_ref: int   # Event_Id of this request's check-in-received event
    kind: str          # "entry-created" or "entry-reused"


def iso_millis():
    """UTC ISO-8601 with millisecond precision; used for saved_at and Event_Time."""
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


SCENARIO_KINDS = ("incident", "reconstruction", "replay")
SLIP_PREFIX = "S-"
MAX_SLIP_CHARS = 12
BASE36_DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"
LEDGER_TABLES = ("stays", "events", "scenarios", "slips")


def base36(number):
    """Upper-case base-36 digits of a non-negative integer."""
    digits = ""
    while True:
        number, rest = divmod(number, 36)
        digits = BASE36_DIGITS[rest] + digits
        if number == 0:
            return digits


class Ledger:
    def __init__(self, path=DEFAULT_DB_PATH):
        self.path = Path(path).resolve()
        with closing(sqlite3.connect(self.path)) as db:
            db.execute("PRAGMA journal_mode=WAL")
            db.execute("""
                CREATE TABLE IF NOT EXISTS stays (
                    receipt INTEGER PRIMARY KEY,
                    page TEXT NOT NULL,
                    slip TEXT NOT NULL,
                    guest TEXT NOT NULL,
                    saved_at TEXT NOT NULL,
                    UNIQUE (page, slip)
                )
            """)
            # The Event_Log lives beside stays; existing Entries are left untouched.
            db.execute("""
                CREATE TABLE IF NOT EXISTS events (
                    id          INTEGER PRIMARY KEY,
                    page        TEXT NOT NULL,
                    at          TEXT NOT NULL,
                    kind        TEXT NOT NULL,
                    slip        TEXT,
                    receipt     INTEGER,
                    status      INTEGER,
                    request_ref INTEGER,
                    guest       TEXT,
                    fault       TEXT,
                    detail      TEXT NOT NULL
                )
            """)
            db.execute("CREATE INDEX IF NOT EXISTS events_page_id ON events (page, id)")
            # Scenario_Sessions and issued Slip_Ids: additive tables, create and read only.
            db.execute("""
                CREATE TABLE IF NOT EXISTS scenarios (
                    page       TEXT PRIMARY KEY,
                    kind       TEXT NOT NULL,
                    created_at TEXT NOT NULL
                )
            """)
            db.execute("""
                CREATE TABLE IF NOT EXISTS slips (
                    page      TEXT NOT NULL,
                    slip      TEXT NOT NULL,
                    issued_at TEXT NOT NULL,
                    PRIMARY KEY (page, slip)
                )
            """)
            db.commit()

    def register(self, page, slip, guest, fault=None):
        """Unchanged contract: returns the row dict (created or reused), raises SlipConflict.
        The optional fault is logged on the check-in-received event only."""
        result = self.register_logged(page, slip, guest, fault)
        if isinstance(result, SlipConflict):
            raise result
        return result.row

    def register_logged(self, page, slip, guest, fault=None):
        """Return a RegisterResult, or a SlipConflict instance (not raised).

        The check-in-received event, the stays insert and the entry-created /
        entry-reused / conflict-rejected event share ONE transaction.
        """
        now = iso_millis()
        # One fresh write connection per call; the outer `db` context commits or rolls back.
        with closing(sqlite3.connect(self.path, timeout=10)) as db, db:
            db.row_factory = sqlite3.Row
            db.execute("PRAGMA busy_timeout=10000")
            ref = db.execute(
                "INSERT INTO events (page, at, kind, slip, guest, fault, detail) "
                "VALUES (?, ?, ?, ?, ?, ?, ?)",
                (page, now, "check-in-received", slip, guest, fault,
                 json.dumps({"fault": fault, "guest": guest})),
            ).lastrowid
            cur = db.execute("""
                INSERT INTO stays (page, slip, guest, saved_at) VALUES (?, ?, ?, ?)
                ON CONFLICT (page, slip) DO NOTHING
            """, (page, slip, guest, now))
            created = cur.rowcount == 1
            row = db.execute(
                "SELECT * FROM stays WHERE page = ? AND slip = ?", (page, slip)
            ).fetchone()
            if row["guest"] != guest:
                db.execute(
                    "INSERT INTO events (page, at, kind, slip, receipt, request_ref, detail) "
                    "VALUES (?, ?, ?, ?, ?, ?, ?)",
                    (page, now, "conflict-rejected", row["slip"], row["receipt"], ref, "{}"),
                )
                return SlipConflict(
                    "That slip already belongs to a different guest.", request_ref=ref
                )
            kind = "entry-created" if created else "entry-reused"
            db.execute(
                "INSERT INTO events (page, at, kind, slip, receipt, request_ref, detail) "
                "VALUES (?, ?, ?, ?, ?, ?, ?)",
                (page, now, kind, row["slip"], row["receipt"], ref, "{}"),
            )
            return RegisterResult(row=dict(row), request_ref=ref, kind=kind)

    def _log_event(self, sql, params):
        # A short write connection of its own, committed as soon as the row is in.
        with closing(sqlite3.connect(self.path, timeout=10)) as db, db:
            db.execute("PRAGMA busy_timeout=10000")
            db.execute(sql, params)

    def log_reply(self, page, kind, request_ref, status=None, receipt=None):
        """Record a Reply_Event; the Slip is copied from the request's check-in-received event."""
        detail = {} if status is None else {"status": status}
        self._log_event(
            "INSERT INTO events (page, at, kind, slip, receipt, status, request_ref, detail) "
            "VALUES (?, ?, ?, (SELECT slip FROM events WHERE id = ?), ?, ?, ?, ?)",
            (page, iso_millis(), kind, request_ref, receipt, status, request_ref,
             json.dumps(detail)),
        )

    def log_carbon(self, page, count):
        """Record a carbon-read event with the Entry count; Request_Ref stays empty."""
        self._log_event(
            "INSERT INTO events (page, at, kind, detail) VALUES (?, ?, ?, ?)",
            (page, iso_millis(), "carbon-read", json.dumps({"count": count})),
        )

    def carbon(self, page):
        # Open an independent, read-only connection for every inspection.
        with closing(sqlite3.connect(self.path.as_uri() + "?mode=ro", uri=True)) as db:
            db.row_factory = sqlite3.Row
            rows = db.execute(
                "SELECT * FROM stays WHERE page = ? ORDER BY receipt", (page,)
            )
            return [dict(row) for row in rows]

    def trace(self, page):
        """Return one page's Events in ascending Event_Id order, through a read-only connection.

        Each Event carries its stored columns; `detail` is stored as JSON text and is
        returned as the object it encodes, so the reply holds no JSON inside a string.
        """
        with closing(sqlite3.connect(self.path.as_uri() + "?mode=ro", uri=True)) as db:
            db.row_factory = sqlite3.Row
            rows = db.execute("SELECT * FROM events WHERE page = ? ORDER BY id", (page,))
            return [dict(row, detail=json.loads(row["detail"])) for row in rows]

    def replay_record(self, page):
        """Return (scenario kind or None, Entries, Events) for one page, for the Replay_Verifier.

        One read-only connection and one read transaction, so the Entries and the Events
        come from the same snapshot. Entries are ordered as in carbon(), Events as in trace().
        """
        with closing(sqlite3.connect(self.path.as_uri() + "?mode=ro", uri=True)) as db:
            db.row_factory = sqlite3.Row
            db.execute("BEGIN")
            found = db.execute("SELECT kind FROM scenarios WHERE page = ?", (page,)).fetchone()
            entries = [dict(row) for row in db.execute(
                "SELECT * FROM stays WHERE page = ? ORDER BY receipt", (page,))]
            events = [dict(row, detail=json.loads(row["detail"])) for row in db.execute(
                "SELECT * FROM events WHERE page = ? ORDER BY id", (page,))]
            db.rollback()
        return (found["kind"] if found is not None else None), entries, events

    def is_ready(self):
        """True when every Ledger table exists. Reads only sqlite_master, never stays/events rows.

        Raises sqlite3.Error when the database file cannot be opened or read.
        """
        (count,) = self._read_one(
            "SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name IN (?, ?, ?, ?)",
            LEDGER_TABLES,
        )
        return count == len(LEDGER_TABLES)

    def create_scenario(self, kind):
        """Store a new Scenario_Session and return its Page_Id, a random version-4 UUID."""
        if kind not in SCENARIO_KINDS:
            raise ValueError("Unknown scenario kind")
        page = str(uuid.uuid4())
        with closing(sqlite3.connect(self.path, timeout=10)) as db, db:
            db.execute("PRAGMA busy_timeout=10000")
            db.execute(
                "INSERT INTO scenarios (page, kind, created_at) VALUES (?, ?, ?)",
                (page, kind, iso_millis()),
            )
        return page

    def issue_slip(self, page):
        """Store and return a new Slip_Id for an issued Page_Id; return None if it is unissued.

        The issued check, the per-page count and the insert share one IMMEDIATE
        transaction. On a UNIQUE collision the counter moves on and the insert is retried.
        """
        with closing(sqlite3.connect(self.path, timeout=10)) as db, db:
            db.execute("PRAGMA busy_timeout=10000")
            db.execute("BEGIN IMMEDIATE")
            if db.execute("SELECT 1 FROM scenarios WHERE page = ?", (page,)).fetchone() is None:
                return None
            (count,) = db.execute("SELECT count(*) FROM slips WHERE page = ?", (page,)).fetchone()
            number = count + 1
            while True:
                slip = SLIP_PREFIX + base36(number)
                if len(slip) > MAX_SLIP_CHARS:
                    raise RuntimeError("No Slip_Id of at most 12 characters is left on this page")
                inserted = db.execute(
                    "INSERT INTO slips (page, slip, issued_at) VALUES (?, ?, ?) "
                    "ON CONFLICT (page, slip) DO NOTHING",
                    (page, slip, iso_millis()),
                ).rowcount
                if inserted == 1:
                    return slip
                number += 1

    def _read_one(self, sql, params):
        # Independent read-only connection, as in carbon().
        with closing(sqlite3.connect(self.path.as_uri() + "?mode=ro", uri=True)) as db:
            return db.execute(sql, params).fetchone()

    def is_issued(self, page):
        """True if the Scenario_Issuer issued this Page_Id."""
        return self._read_one("SELECT 1 FROM scenarios WHERE page = ?", (page,)) is not None

    def slip_issued(self, page, slip):
        """True if the Slip_Issuer issued this Slip_Id for this Page_Id."""
        return self._read_one(
            "SELECT 1 FROM slips WHERE page = ? AND slip = ?", (page, slip)
        ) is not None


FAULT_SEND = "send-receipt"
FAULT_AFTER = "after-writing"
FAULTS = (FAULT_SEND, FAULT_AFTER)
MAX_BODY_BYTES = 8192
MAX_FIELD_CHARS = 150
SCENARIO_FLAG = "scenario"
UNKNOWN_SCENARIO = "unknown-scenario"
UNKNOWN_SCENARIO_MESSAGE = (
    "This page is not a scenario the desk issued. "
    "The server may have restarted and lost this night's records."
)


def is_scenario_request(query):
    """True when the query string carries the Scenario_Request flag `scenario=1` (design §8.2a)."""
    return "1" in urllib.parse.parse_qs(query).get(SCENARIO_FLAG, [])


def single_page(query):
    """Return the query's only `page` value when it is 1 to 150 characters, else None.

    The rule shared by the Carbon_Reader and the Trace_Reader: a missing, repeated,
    empty or longer page parameter is rejected.
    """
    pages = urllib.parse.parse_qs(query).get("page", [])
    if len(pages) != 1 or not 0 < len(pages[0]) <= MAX_FIELD_CHARS:
        return None
    return pages[0]


def read_json_object(headers, rfile):
    """Apply the body rules (Content-Length 1 to 8192, a JSON object); return the dict.

    Raises ValueError otherwise. The body is read only after the Content-Length check passes.
    """
    try:
        size = int(headers.get("Content-Length", ""))
    except (TypeError, ValueError):
        raise ValueError("Content-Length is missing or not an integer") from None
    if not 0 < size <= MAX_BODY_BYTES:
        raise ValueError("Body must be 1 to 8192 bytes")
    body = rfile.read(size)
    if len(body) != size:
        raise ValueError("Body is shorter than Content-Length")
    try:
        data = json.loads(body)
    except (json.JSONDecodeError, UnicodeDecodeError):
        raise ValueError("Body is not valid JSON") from None
    if not isinstance(data, dict):
        raise ValueError("Body must be a JSON object")
    return data


def validate_check_in(headers, rfile):
    """Return (page, slip, guest, fault) for a valid check-in body, else raise ValueError.

    Touches no database connection, so a rejected request cannot change the Ledger.
    """
    data = read_json_object(headers, rfile)
    try:
        page, slip, guest, fault = (data[k] for k in ("page", "slip", "guest", "fault"))
    except KeyError:
        raise ValueError("Missing a required field") from None
    if not all(isinstance(x, str) and 0 < len(x) <= MAX_FIELD_CHARS for x in (page, slip, guest)):
        raise ValueError("page, slip and guest must be strings of 1 to 150 characters")
    if not isinstance(fault, str) or fault not in FAULTS:
        raise ValueError("Unknown fault")
    return page, slip, guest, fault


def validate_scenario(headers, rfile):
    """Return the kind for a valid Scenario_Issuer body, else raise ValueError. No database."""
    kind = read_json_object(headers, rfile).get("kind")
    if not isinstance(kind, str) or kind not in SCENARIO_KINDS:
        raise ValueError("kind must be incident, reconstruction or replay")
    return kind


def validate_slip_request(headers, rfile):
    """Return the page for a valid Slip_Issuer body, else raise ValueError. No database."""
    page = read_json_object(headers, rfile).get("page")
    if not isinstance(page, str) or not 0 < len(page) <= MAX_FIELD_CHARS:
        raise ValueError("page must be a string of 1 to 150 characters")
    return page


VERIFY_CONDITIONS = ("a", "b", "c", "d", "e")
VERIFY_EVENT_IDS = ("first_received", "first_outcome", "withheld",
                    "second_received", "second_outcome", "reply_sent")
OUTCOME_KINDS = ("entry-created", "entry-reused", "conflict-rejected")
REREAD_WINDOW = 1.5    # seconds after the first read; every re-read starts within 2 s (Req. 8.8)
REREAD_INTERVAL = 0.1  # seconds between re-reads


def verify_replay(kind, entries, events):
    """Decide one page's Replay_Session from stored rows; return the Verification_Result.

    The pure core of the Replay_Verifier: kind is the page's `scenarios.kind` (None for a
    page the Scenario_Issuer did not issue), entries are its `stays` rows, events are its
    Event_Log rows in ascending Event_Id order. Conditions (a)-(e) of Requirement 8.2:
    (a) a replay page with exactly two check-in-received Events, both with the original
        Slip_Id and the same guest, the first with Fault after-writing;
    (b) the first attempt's outcome is entry-created and the second's entry-reused, both
        with the same Receipt;
    (c) a reply-withheld Event carries the first attempt's Request_Ref, and a reply-sent
        Event with status 200 and that Receipt carries the second attempt's Request_Ref;
    (d) exactly one Entry exists, carrying the original Slip_Id and that Receipt;
    (e) that Receipt equals the Receipt of the Entry carrying the original Slip_Id.
    The original Slip_Id is the first attempt's slip; the Receipt is the first attempt's
    outcome Receipt.
    """
    received = [event for event in events if event["kind"] == "check-in-received"]
    first = received[0] if received else None
    second = received[1] if len(received) > 1 else None

    def answers(attempt, kind_name):
        """Events of one kind whose Request_Ref is this attempt's Event_Id, in order."""
        if attempt is None:
            return []
        return [event for event in events
                if event["kind"] == kind_name and event["request_ref"] == attempt["id"]]

    def outcome(attempt):
        if attempt is None:
            return None
        return next((event for event in events if event["kind"] in OUTCOME_KINDS
                     and event["request_ref"] == attempt["id"]), None)

    first_outcome, second_outcome = outcome(first), outcome(second)
    slip = first["slip"] if first is not None else None
    receipt = first_outcome["receipt"] if first_outcome is not None else None
    withheld = next(iter(answers(first, "reply-withheld")), None)
    sent = answers(second, "reply-sent")
    reply_sent = next((event for event in sent if event["status"] == 200
                       and receipt is not None and event["receipt"] == receipt),
                      sent[0] if sent else None)
    original_entry = next((entry for entry in entries if entry["slip"] == slip), None)

    conditions = {
        "a": (kind == "replay" and len(received) == 2 and slip is not None
              and second["slip"] == slip
              and first["guest"] is not None and second["guest"] == first["guest"]
              and first["fault"] == FAULT_AFTER),
        "b": (first_outcome is not None and first_outcome["kind"] == "entry-created"
              and second_outcome is not None and second_outcome["kind"] == "entry-reused"
              and receipt is not None and second_outcome["receipt"] == receipt),
        "c": (withheld is not None and reply_sent is not None
              and reply_sent["status"] == 200
              and receipt is not None and reply_sent["receipt"] == receipt),
        "d": (len(entries) == 1 and slip is not None and entries[0]["slip"] == slip
              and receipt is not None and entries[0]["receipt"] == receipt),
        "e": (receipt is not None and original_entry is not None
              and original_entry["receipt"] == receipt),
    }
    found = (first, first_outcome, withheld, second, second_outcome, reply_sent)
    return {
        "passed": all(conditions.values()),
        "conditions": conditions,
        "failing": [name for name in VERIFY_CONDITIONS if not conditions[name]],
        "counts": {
            "request_attempts": len(received),
            "logical_operations": len({event["slip"] for event in received}),
            "entries": len(entries),
        },
        "receipt": receipt,
        "slip": slip,
        "event_ids": {name: (event["id"] if event is not None else None)
                      for name, event in zip(VERIFY_EVENT_IDS, found)},
    }


def failed_read_result():
    """The Verification_Result when the Ledger could not be read: failed, naming the read."""
    return {
        "passed": False,
        "conditions": {name: False for name in VERIFY_CONDITIONS},
        "failing": ["read"],
        "counts": {"request_attempts": None, "logical_operations": None, "entries": None},
        "receipt": None,
        "slip": None,
        "event_ids": {name: None for name in VERIFY_EVENT_IDS},
    }


def verify_page(ledger, page):
    """Replay_Verifier: read one page through a read-only connection and decide it.

    reply-sent is logged only after the reply bytes flush (design §8.3), so while a
    second attempt exists without a reply-sent Event the page is read again every
    REREAD_INTERVAL seconds: at least once, and no re-read starts later than 2 s after
    the first read. A read error gives a failed result naming the read. Writes nothing.
    """
    def needs_reread(result):
        ids = result["event_ids"]
        return ids["second_received"] is not None and ids["reply_sent"] is None

    try:
        deadline = time.monotonic() + REREAD_WINDOW
        result = verify_replay(*ledger.replay_record(page))
        while needs_reread(result):
            time.sleep(REREAD_INTERVAL)
            result = verify_replay(*ledger.replay_record(page))
            if time.monotonic() >= deadline:
                break
        return result
    except (sqlite3.Error, ValueError):
        return failed_read_result()


STATIC_DIR = APP_DIR / "static"
CONTENT_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css",
    ".js": "text/javascript",
    ".woff2": "font/woff2",
    ".mp3": "audio/mpeg",
    ".png": "image/png",
    ".svg": "image/svg+xml",
    ".webp": "image/webp",        # textures (design §10.6)
    ".m4a": "audio/mp4",          # voice lines delivered as AAC
    ".json": "application/json",  # the machine-readable assets.json
}
# Sub-folders of static/ whose files (at any depth) may be served; elsewhere only
# plain files directly inside static/ are served. geometry/ holds the 3D room's
# ES modules (textures, materials, room and hero objects).
STATIC_SUBDIRS = ("vendor", "assets", "geometry")


def static_file(rel):
    """Return the Path of an allow-listed file under static/, else None.

    rel is the URL path after "/static/", as sent (not percent-decoded). Allowed: a
    plain file directly inside static/, or a file at any depth under static/vendor/,
    static/assets/ or static/geometry/, with a suffix in CONTENT_TYPES. Rejected: an
    empty, absolute or backslash path, an empty, `.` , `..` or other hidden (dot-prefixed) segment,
    any symlink between static/ and the file, and any path whose resolved real path
    is not inside its allowed root (checked with os.path.commonpath).
    """
    if not rel or rel.startswith("/") or "\\" in rel or "\x00" in rel:
        return None
    parts = rel.split("/")
    if any(not part or part.startswith(".") for part in parts):
        return None
    if len(parts) > 1 and parts[0] not in STATIC_SUBDIRS:
        return None
    path = STATIC_DIR.joinpath(*parts)
    if path.suffix not in CONTENT_TYPES:
        return None
    current = STATIC_DIR
    for part in parts:
        current = current / part
        if current.is_symlink():
            return None
    root = os.path.realpath(STATIC_DIR / parts[0] if len(parts) > 1 else STATIC_DIR)
    real = os.path.realpath(path)
    if os.path.commonpath([root, real]) != root or not os.path.isfile(real):
        return None
    return path


PREFLIGHT_MAX_AGE = 600  # seconds a browser may reuse a preflight answer
NEVER_ALLOWED_ORIGINS = ("*", "null")


def clean_origins(values):
    """Return the allow-listed origins from an iterable of strings, in order, without repeats.

    Each value is stripped, lower-cased and loses a trailing "/". Empty values, the
    wildcard "*" and the opaque origin "null" are dropped, so the Desk_Server never
    grants access to every origin.
    """
    origins = []
    for value in values:
        origin = value.strip().rstrip("/").lower()
        if origin and origin not in NEVER_ALLOWED_ORIGINS and origin not in origins:
            origins.append(origin)
    return tuple(origins)


def parse_allowed_origins(text):
    """Parse a comma-separated ALLOWED_ORIGIN value; empty means same origin only."""
    return clean_origins(text.split(","))


class Reception(BaseHTTPRequestHandler):
    # Keep the default HTTP/1.0 protocol: one request per connection.

    def _allowed_origin(self):
        """The request's Origin header when it is on the server's allow-list, else None."""
        origin = self.headers.get("Origin")
        if origin and origin in self.server.allowed_origins:
            return origin
        return None

    def _send_cors_headers(self):
        """Add the CORS headers for an allowed Origin (Requirement 62.15). Never a wildcard,
        never credentials; a request without an allowed Origin gets no CORS headers."""
        origin = self._allowed_origin()
        if origin is None:
            return
        self.send_header("Access-Control-Allow-Origin", origin)
        self.send_header("Vary", "Origin")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")

    def _send_bytes(self, status, payload, content_type, api=False):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(payload)))
        if api:
            # Every /api/* reply, errors included, so a cross-origin page can read it.
            self.send_header("Cache-Control", "no-store")
            self._send_cors_headers()
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(payload)

    def _send_json(self, status, obj):
        payload = json.dumps(obj).encode()
        self._send_bytes(status, payload, "application/json", api=True)

    def _api_error(self, status, message, code=None):
        body = {"error": message}
        if code is not None:
            body["code"] = code
        self._send_json(status, body)

    def _unknown_scenario(self, page, status=404):
        """Reply `unknown-scenario` and return True when a Scenario_Request names an Unissued_Page_Id.

        Shared by check-in, carbon, slips, trace and verify. It reads through a read-only
        connection, so a rejected request stores nothing and records no Event. Requests
        without the flag return False and keep the baseline behaviour (Requirement 63.5).
        """
        if not is_scenario_request(urllib.parse.urlsplit(self.path).query):
            return False
        if self.server.ledger.is_issued(page):
            return False
        self._api_error(status, UNKNOWN_SCENARIO_MESSAGE, code=UNKNOWN_SCENARIO)
        return True

    def _guarded(self, handler):
        try:
            handler()
        except Exception:
            # One bad request must not stop the server.
            try:
                self.close_connection = True
                if self.path.startswith("/api/"):
                    self._api_error(500, "Internal error")
                else:
                    self.send_error(500)
            except Exception:
                pass

    def do_GET(self):
        self._guarded(self._get)

    def do_POST(self):
        self._guarded(self._post)

    def do_OPTIONS(self):
        self._guarded(self._options)

    def _other(self):
        self._guarded(self._not_found)

    do_HEAD = do_PUT = do_DELETE = do_PATCH = _other

    def _options(self):
        """CORS preflight (design §8.2b): 204 for /api/* from an allowed Origin.

        Any other OPTIONS keeps the baseline 404: JSON for /api/* (with no CORS
        headers, since the Origin is not allowed), the plain 404 page elsewhere.
        """
        if not self.path.startswith("/api/") or self._allowed_origin() is None:
            self._not_found()
            return
        self.send_response(204)
        self._send_cors_headers()
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Max-Age", str(PREFLIGHT_MAX_AGE))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()

    def _not_found(self):
        if self.path.startswith("/api/"):
            self._api_error(404, "Not found")
        else:
            self.send_error(404)

    def _get(self):
        parts = urllib.parse.urlsplit(self.path)
        route = parts.path
        if route == "/api/carbon":
            page = single_page(parts.query)
            if page is None:
                self._api_error(400, "page must be 1 to 150 characters")
                return
            if self._unknown_scenario(page):                   # before any carbon-read Event
                return
            entries = self.server.ledger.carbon(page)          # read-only connection
            self.server.ledger.log_carbon(page, len(entries))  # write connection
            self._send_json(200, entries)
            return
        if route == "/api/trace":
            # Trace_Reader: read-only, so it adds no Entry and no Event.
            page = single_page(parts.query)
            if page is None:
                self._api_error(400, "page must be 1 to 150 characters")
                return
            if self._unknown_scenario(page):
                return
            self._send_json(200, self.server.ledger.trace(page))
            return
        if route == "/api/verify":
            # Replay_Verifier: read-only, so it adds no Entry and no Event.
            page = single_page(parts.query)
            if page is None:
                self._api_error(400, "page must be 1 to 150 characters")
                return
            try:
                if self._unknown_scenario(page):
                    return
            except sqlite3.Error:
                # The issued-page read failed before any reply was sent (Requirement 8.3).
                self._send_json(200, failed_read_result())
                return
            self._send_json(200, verify_page(self.server.ledger, page))
            return
        if route == "/api/health":
            self._health()
            return
        if route.startswith("/api/"):
            self._not_found()
            return
        if route == "/":
            path = static_file("index.html")
        elif route.startswith("/static/"):
            path = static_file(route[len("/static/"):])
        else:
            path = None
        if path is None:
            self.send_error(404)
            return
        self._send_bytes(200, path.read_bytes(), CONTENT_TYPES[path.suffix])

    def _health(self):
        """Health_Check: 200 once the Ledger's tables are readable, 503 on a database error.

        The reply holds no Page_Id, Slip_Id, Entry or Event, and nothing is written.
        """
        try:
            ready = self.server.ledger.is_ready()
        except sqlite3.Error:
            ready = False
        if ready:
            self._send_json(200, {"ready": True})
        else:
            self._api_error(503, "The guesthouse ledger is not available.")

    def _post(self):
        route = urllib.parse.urlsplit(self.path).path
        if route == "/api/scenarios":
            self._post_scenario()
            return
        if route == "/api/slips":
            self._post_slip()
            return
        if route != "/api/check-in":
            self._not_found()
            return
        try:
            page, slip, guest, fault = validate_check_in(self.headers, self.rfile)
        except ValueError as error:
            self.close_connection = True
            self._api_error(400, str(error))
            return
        ledger = self.server.ledger
        # Both checks read only, so a rejection writes no Entry and no Event.
        if self._unknown_scenario(page):
            return
        if ledger.is_issued(page) and not ledger.slip_issued(page, slip):
            self._api_error(400, "That slip was not issued for this page.")
            return
        result = ledger.register_logged(page, slip, guest, fault)
        if isinstance(result, SlipConflict):
            # A 409 is a complete reply for either fault value.
            self._reply_then_log(page, result.request_ref, 409, {"error": str(result)})
            return
        row, ref = result.row, result.request_ref
        if fault == FAULT_AFTER:
            # The row is committed; drop the connection without sending any bytes.
            self.close_connection = True
            ledger.log_reply(page, "reply-withheld", ref, receipt=row["receipt"])
            return
        self._reply_then_log(page, ref, 200, row, receipt=row["receipt"])

    def _post_scenario(self):
        """Scenario_Issuer: return only the Page_Id this request created."""
        try:
            kind = validate_scenario(self.headers, self.rfile)
        except ValueError as error:
            self.close_connection = True
            self._api_error(400, str(error))
            return
        page = self.server.ledger.create_scenario(kind)
        self._send_json(200, {"page": page, "kind": kind})

    def _post_slip(self):
        """Slip_Issuer: return only the Slip_Id this request created, for an issued Page_Id."""
        try:
            page = validate_slip_request(self.headers, self.rfile)
        except ValueError as error:
            self.close_connection = True
            self._api_error(400, str(error))
            return
        if self._unknown_scenario(page, status=400):   # 400 for the Slip_Issuer (Requirement 4.6)
            return
        slip = self.server.ledger.issue_slip(page)
        if slip is None:
            self._api_error(400, "That page was not issued by the Scenario_Issuer.")
            return
        self._send_json(200, {"page": page, "slip": slip})

    def _reply_then_log(self, page, ref, status, obj, receipt=None):
        """Send the JSON reply, then record reply-sent, or reply-failed if the write fails."""
        try:
            self._send_json(status, obj)
            self.wfile.flush()
        except OSError:
            self.server.ledger.log_reply(page, "reply-failed", ref, status=status)
            raise
        self.server.ledger.log_reply(page, "reply-sent", ref, status=status, receipt=receipt)

    def log_message(self, *_):
        pass


class DeskServer(ThreadingHTTPServer):
    request_queue_size = 32
    daemon_threads = True
    allowed_origins = frozenset()   # same origin only unless make_server is given origins


def make_server(db_path, host, port, allowed_origins=()):
    """Return a bound DeskServer with a Ledger at db_path attached as server.ledger.

    allowed_origins are the Scene_Client origins granted cross-origin API access;
    empty (the default) means same origin only.
    """
    ledger = Ledger(db_path)
    server = DeskServer((host, port), Reception)
    server.ledger = ledger
    server.allowed_origins = frozenset(clean_origins(allowed_origins))
    return server


DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = 8000


def port_number(text):
    """argparse type: a TCP port from 0 to 65535."""
    try:
        port = int(text)
    except (TypeError, ValueError):
        raise argparse.ArgumentTypeError(
            f"not a port number: {text!r} (from --port or $PORT)") from None
    if not 0 <= port <= 65535:
        raise argparse.ArgumentTypeError(f"port must be 0 to 65535, not {port}")
    return port


def parse_args(argv=None, environ=None):
    """Parse the command line against the environment (os.environ when None).

    --host defaults to 127.0.0.1 (Requirement 44.5); --port defaults to $PORT when it
    is set and non-empty, else 8000 (Requirement 49.2); --allowed-origin defaults to
    $ALLOWED_ORIGIN, a comma-separated list where empty means same origin only
    (Requirement 62.15). The result's allowed_origins is a tuple of origins.
    """
    environ = os.environ if environ is None else environ
    parser = argparse.ArgumentParser(description="Run the BhootTrace opening scene.")
    parser.add_argument("--host", default=DEFAULT_HOST)
    # A string default goes through port_number, so a bad $PORT is a clear error,
    # and only when --port is not given.
    parser.add_argument("--port", type=port_number,
                        default=environ.get("PORT", "").strip() or DEFAULT_PORT)
    parser.add_argument("--allowed-origin", dest="allowed_origins",
                        type=parse_allowed_origins, metavar="ORIGINS",
                        default=environ.get("ALLOWED_ORIGIN", ""),
                        help="comma-separated origins allowed to call /api/* cross-origin")
    return parser.parse_args(argv)


def main(argv=None, environ=None):
    args = parse_args(argv, environ)

    server = make_server(DEFAULT_DB_PATH, args.host, args.port, args.allowed_origins)
    host, port = server.server_address[:2]
    shown = "127.0.0.1" if host in ("0.0.0.0", "") else host
    print(f"BhootTrace desk open at http://{shown}:{port}/", flush=True)
    if host in ("0.0.0.0", "", "::"):
        print(f"BhootTrace desk listening on all interfaces ({host or '0.0.0.0'}), "
              f"port {port}.", flush=True)
        print("Caution: other devices on your network can reach this server.", flush=True)
    if server.allowed_origins:
        listed = ", ".join(sorted(server.allowed_origins))
        print(f"Cross-origin API access allowed for: {listed}", flush=True)
    else:
        print("Cross-origin API access: none (same origin only).", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nBhootTrace desk closed.")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
