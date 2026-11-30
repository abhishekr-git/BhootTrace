"""Shared helpers for the BhootTrace server tests.

Every test server runs on port 0 with a SQLite file inside a temporary folder,
so the tests never touch bhoottrace/bhoottrace.sqlite or port 8000.
"""

import http.client
import json
import sqlite3
import sys
import tempfile
import threading
import uuid
from contextlib import closing, contextmanager
from pathlib import Path
from types import SimpleNamespace

TESTS_DIR = Path(__file__).resolve().parent
APP_DIR = TESTS_DIR.parent
for folder in (str(APP_DIR), str(TESTS_DIR)):
    if folder not in sys.path:
        sys.path.insert(0, folder)

import server  # noqa: E402

HOST = "127.0.0.1"
TIMEOUT = 10


@contextmanager
def running_desk(db_path=None, allowed_origins=()):
    """Start a DeskServer in a thread; yield an object with .port, .db_path and .server.

    With no db_path, the database lives in a temporary folder that is removed on exit.
    Pass db_path to start a second server on an existing file (persistence tests).
    Pass allowed_origins to grant those origins cross-origin API access (CORS tests);
    the default, empty, means same origin only, as when ALLOWED_ORIGIN is unset.
    """
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(db_path) if db_path is not None else Path(tmp) / "test.sqlite"
        desk = server.make_server(path, HOST, 0, allowed_origins)
        thread = threading.Thread(target=desk.serve_forever, daemon=True)
        thread.start()
        try:
            yield SimpleNamespace(
                port=desk.server_address[1],
                db_path=desk.ledger.path,
                server=desk,
            )
        finally:
            desk.shutdown()
            desk.server_close()
            thread.join(TIMEOUT)


def new_page():
    return uuid.uuid4().hex


def _body(raw):
    try:
        return json.loads(raw)
    except (json.JSONDecodeError, UnicodeDecodeError):
        return raw


def post_raw(port, body_bytes, headers=None):
    """POST arbitrary bytes to /api/check-in. Return (status, body), or None on a Lost_Reply.

    http.client adds Content-Length for the body unless headers already set it.
    """
    conn = http.client.HTTPConnection(HOST, port, timeout=TIMEOUT)
    try:
        conn.request("POST", "/api/check-in", body=body_bytes,
                     headers={"Content-Type": "application/json", **(headers or {})})
        try:
            response = conn.getresponse()
        except http.client.RemoteDisconnected:
            return None
        return response.status, _body(response.read())
    finally:
        conn.close()


def check_in(port, page, slip, guest, fault):
    """Send one check-in. Return (status, body), or None when no reply arrives (Lost_Reply)."""
    payload = json.dumps({"page": page, "slip": slip, "guest": guest, "fault": fault})
    return post_raw(port, payload.encode())


def get(port, path):
    """GET a path. Return (status, content_type, body_bytes)."""
    conn = http.client.HTTPConnection(HOST, port, timeout=TIMEOUT)
    try:
        conn.request("GET", path)
        response = conn.getresponse()
        return response.status, response.getheader("Content-Type"), response.read()
    finally:
        conn.close()


def carbon(port, page):
    """Read the carbon copy for a page and return the parsed list."""
    from urllib.parse import quote
    status, _, raw = get(port, "/api/carbon?page=" + quote(page, safe=""))
    if status != 200:
        raise AssertionError(f"carbon read returned {status}: {raw!r}")
    return json.loads(raw)


def all_rows(db_path):
    """Return every row in the Ledger, ordered by receipt, through a read-only connection."""
    uri = Path(db_path).resolve().as_uri() + "?mode=ro"
    with closing(sqlite3.connect(uri, uri=True)) as db:
        db.row_factory = sqlite3.Row
        return [dict(row) for row in db.execute("SELECT * FROM stays ORDER BY receipt")]


def trace_raw(port, query):
    """GET /api/trace with an arbitrary query string (without the "?"). Return (status, body)."""
    path = "/api/trace" + ("?" + query if query else "")
    status, _, raw = get(port, path)
    return status, _body(raw)


def trace(port, page):
    """Read the Event_Log for one page. Return (status, parsed body)."""
    from urllib.parse import quote
    return trace_raw(port, "page=" + quote(page, safe=""))


def all_events(db_path):
    """Return every row in the events table, ordered by id, through a read-only connection.

    Returns [] when the events table does not exist yet (database from before the Event_Log).
    """
    uri = Path(db_path).resolve().as_uri() + "?mode=ro"
    with closing(sqlite3.connect(uri, uri=True)) as db:
        db.row_factory = sqlite3.Row
        try:
            rows = db.execute("SELECT * FROM events ORDER BY id").fetchall()
        except sqlite3.OperationalError as error:
            if "no such table" in str(error):
                return []
            raise
        return [dict(row) for row in rows]


def concurrent_check_ins(port, requests):
    """Send several check-ins from threads that start together.

    Each request is a dict with page, slip, guest and fault keys, or a (page, slip, guest,
    fault) tuple. Returns one result per request in input order: (status, body), or None
    for a Lost_Reply. An exception raised in any thread is re-raised here.
    """
    requests = [r if isinstance(r, dict) else dict(zip(("page", "slip", "guest", "fault"), r))
                for r in requests]
    if not requests:
        return []
    results = [None] * len(requests)
    errors = [None] * len(requests)
    barrier = threading.Barrier(len(requests))

    def send(index, request):
        try:
            barrier.wait(TIMEOUT)
            results[index] = check_in(port, request["page"], request["slip"],
                                      request["guest"], request["fault"])
        except BaseException as error:  # noqa: BLE001 - reported to the caller below
            errors[index] = error

    threads = [threading.Thread(target=send, args=(i, r), daemon=True)
               for i, r in enumerate(requests)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(TIMEOUT * 3)
        if thread.is_alive():
            raise AssertionError("a concurrent check-in did not finish in time")
    for error in errors:
        if error is not None:
            raise error
    return results
