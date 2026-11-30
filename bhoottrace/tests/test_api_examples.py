"""Example tests for the BhootTrace Desk_Server API and static routes.

Every test uses a temporary SQLite file and port 0 through support.running_desk.
"""

import http.client
import json
import re
import tempfile
import unittest
from pathlib import Path

from support import (
    HOST,
    TIMEOUT,
    all_rows,
    carbon,
    check_in,
    get,
    new_page,
    post_raw,
    running_desk,
)

SEND = "send-receipt"
AFTER = "after-writing"
SAVED_AT_PATTERN = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}\+00:00$")


def raw_get(port, path):
    """Send a GET with the path bytes exactly as given (no normalisation)."""
    conn = http.client.HTTPConnection(HOST, port, timeout=TIMEOUT)
    try:
        conn.putrequest("GET", path, skip_accept_encoding=True)
        conn.endheaders()
        response = conn.getresponse()
        response.read()
        return response.status
    finally:
        conn.close()


def valid_body(**overrides):
    data = {"page": new_page(), "slip": "K-07", "guest": "Asha", "fault": SEND}
    data.update(overrides)
    return data


class CheckInExamples(unittest.TestCase):
    def setUp(self):
        self._desk = running_desk()
        self.desk = self._desk.__enter__()
        self.port = self.desk.port

    def tearDown(self):
        self._desk.__exit__(None, None, None)

    # 4.3
    def test_send_receipt_returns_entry_with_utc_millisecond_time(self):
        page = new_page()
        result = check_in(self.port, page, "K-07", "Asha", SEND)
        self.assertIsNotNone(result)
        status, body = result
        self.assertEqual(status, 200)
        for key in ("page", "slip", "guest", "receipt", "saved_at"):
            self.assertIn(key, body)
        self.assertEqual((body["page"], body["slip"], body["guest"]), (page, "K-07", "Asha"))
        self.assertIsInstance(body["receipt"], int)
        self.assertTrue(body["saved_at"].endswith("+00:00"))
        self.assertRegex(body["saved_at"], SAVED_AT_PATTERN)

    # 4.4, 4.5, 10.2
    def test_after_writing_drops_reply_and_carbon_shows_row(self):
        page = new_page()
        self.assertIsNone(check_in(self.port, page, "K-07", "Asha", AFTER))
        rows = carbon(self.port, page)
        self.assertEqual(len(rows), 1)
        self.assertEqual((rows[0]["slip"], rows[0]["guest"]), ("K-07", "Asha"))

    def test_lost_reply_leaves_one_saved_k07_entry(self):
        page = new_page()
        self.assertIsNone(check_in(self.port, page, "K-07", "Meera", AFTER))
        rows = carbon(self.port, page)
        self.assertEqual([(r["page"], r["slip"], r["guest"]) for r in rows],
                         [(page, "K-07", "Meera")])
        stored = [r for r in all_rows(self.desk.db_path) if r["page"] == page]
        self.assertEqual([(r["slip"], r["guest"]) for r in stored], [("K-07", "Meera")])

    def test_retry_same_slip_returns_original_receipt(self):
        page = new_page()
        self.assertIsNone(check_in(self.port, page, "K-07", "Meera", AFTER))
        stored = all_rows(self.desk.db_path)
        self.assertEqual(len(stored), 1)
        status, body = check_in(self.port, page, "K-07", "Meera", SEND)
        self.assertEqual(status, 200)
        self.assertEqual(body["receipt"], stored[0]["receipt"])
        self.assertEqual(body["saved_at"], stored[0]["saved_at"])
        self.assertEqual(all_rows(self.desk.db_path), stored)

        other = new_page()
        status1, first = check_in(self.port, other, "K-07", "Ravi", SEND)
        status2, second = check_in(self.port, other, "K-07", "Ravi", SEND)
        self.assertEqual((status1, status2), (200, 200))
        self.assertEqual(first, second)
        self.assertEqual(len(carbon(self.port, other)), 1)

    def test_each_playthrough_sees_only_its_own_entries(self):
        page_a, page_b = new_page(), new_page()
        self.assertIsNone(check_in(self.port, page_a, "K-07", "Asha", AFTER))
        self.assertEqual(check_in(self.port, page_a, "K-08", "Asha", SEND)[0], 200)
        self.assertIsNone(check_in(self.port, page_b, "K-07", "Ravi", AFTER))
        rows_a = carbon(self.port, page_a)
        rows_b = carbon(self.port, page_b)
        self.assertEqual([(r["page"], r["slip"], r["guest"]) for r in rows_a],
                         [(page_a, "K-07", "Asha"), (page_a, "K-08", "Asha")])
        self.assertEqual([(r["page"], r["slip"], r["guest"]) for r in rows_b],
                         [(page_b, "K-07", "Ravi")])

    # 1.2, 6.5
    def test_fresh_page_reads_empty(self):
        self.assertEqual(carbon(self.port, new_page()), [])

    # 9.1, 9.2
    def test_conflicting_guest_returns_409_and_rows_unchanged(self):
        page = new_page()
        self.assertEqual(check_in(self.port, page, "K-07", "Asha", SEND)[0], 200)
        before = all_rows(self.desk.db_path)
        for fault in (SEND, AFTER):
            with self.subTest(fault=fault):
                result = check_in(self.port, page, "K-07", "Ravi", fault)
                self.assertIsNotNone(result)
                self.assertEqual(result[0], 409)
                self.assertEqual(all_rows(self.desk.db_path), before)


class ValidationBoundaries(unittest.TestCase):
    """3.1 to 3.4: rejected bodies return 400 and leave the Ledger empty."""

    def setUp(self):
        self._desk = running_desk()
        self.desk = self._desk.__enter__()
        self.port = self.desk.port

    def tearDown(self):
        self._desk.__exit__(None, None, None)

    def assert_rejected(self, body_bytes):
        result = post_raw(self.port, body_bytes)
        self.assertIsNotNone(result)
        self.assertEqual(result[0], 400)
        self.assertIn("error", result[1])
        self.assertEqual(all_rows(self.desk.db_path), [])

    def test_rejected_bodies(self):
        cases = {
            "empty body": b"",
            "8193-byte body": b" " * 8193,
            "invalid JSON": b"{not json",
            "JSON list": json.dumps([valid_body()]).encode(),
            "151-character guest": json.dumps(valid_body(guest="g" * 151)).encode(),
            "empty slip": json.dumps(valid_body(slip="")).encode(),
            "non-string page": json.dumps(valid_body(page=42)).encode(),
            "fault before-writing": json.dumps(valid_body(fault="before-writing")).encode(),
        }
        for field in ("page", "slip", "guest", "fault"):
            data = valid_body()
            del data[field]
            cases[f"missing {field}"] = json.dumps(data).encode()
        for name, body in cases.items():
            with self.subTest(name):
                self.assert_rejected(body)

    def test_150_character_guest_accepted(self):
        status, body = check_in(self.port, new_page(), "K-07", "g" * 150, SEND)
        self.assertEqual(status, 200)
        self.assertEqual(body["guest"], "g" * 150)

    def test_8192_byte_body_accepted(self):
        raw = json.dumps(valid_body()).encode()
        padded = raw + b" " * (8192 - len(raw))
        self.assertEqual(len(padded), 8192)
        result = post_raw(self.port, padded)
        self.assertIsNotNone(result)
        self.assertEqual(result[0], 200)
        self.assertEqual(len(all_rows(self.desk.db_path)), 1)


class RoutingExamples(unittest.TestCase):
    def setUp(self):
        self._desk = running_desk()
        self.desk = self._desk.__enter__()
        self.port = self.desk.port

    def tearDown(self):
        self._desk.__exit__(None, None, None)

    # 3.5
    def test_unknown_api_route_404_for_get_and_post(self):
        status, _, _ = get(self.port, "/api/nope")
        self.assertEqual(status, 404)
        conn = http.client.HTTPConnection(HOST, self.port, timeout=TIMEOUT)
        try:
            conn.request("POST", "/api/nope", body=b"{}",
                         headers={"Content-Type": "application/json"})
            response = conn.getresponse()
            response.read()
            self.assertEqual(response.status, 404)
        finally:
            conn.close()

    # 3.6
    def test_scene_page_and_asset_served(self):
        status, ctype, body = get(self.port, "/")
        self.assertEqual(status, 200)
        self.assertTrue(ctype.startswith("text/html"))
        self.assertTrue(body)
        status, ctype, body = get(self.port, "/static/scene.js")
        self.assertEqual(status, 200)
        self.assertTrue(ctype.startswith("text/javascript"))
        self.assertTrue(body)

    def test_traversal_and_missing_file_404(self):
        self.assertEqual(raw_get(self.port, "/static/../server.py"), 404)
        self.assertEqual(raw_get(self.port, "/static/missing.js"), 404)

    def test_carbon_without_page_400(self):
        status, _, body = get(self.port, "/api/carbon")
        self.assertEqual(status, 400)
        self.assertIn("error", json.loads(body))


class PersistenceExample(unittest.TestCase):
    # 10.3
    def test_entry_survives_restart(self):
        with tempfile.TemporaryDirectory() as tmp:
            db_path = Path(tmp) / "persist.sqlite"
            page = new_page()
            with running_desk(db_path) as first:
                status, row = check_in(first.port, page, "K-07", "Asha", SEND)
                self.assertEqual(status, 200)
            with running_desk(db_path) as second:
                self.assertEqual(carbon(second.port, page), [row])


if __name__ == "__main__":
    unittest.main()
