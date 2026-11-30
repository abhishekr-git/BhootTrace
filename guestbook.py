"""Play the BhootTrace judging rehearsal, or run it with --verify."""

import argparse
import http.client
import json
import random
import sqlite3
import tempfile
import threading
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing, contextmanager
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from uuid import uuid4


BEFORE = "before-writing"
AFTER = "after-writing"
NORMAL = "send-receipt"


class SlipConflict(Exception):
    pass


class Ledger:
    def __init__(self, path):
        self.path = path
        with closing(sqlite3.connect(path)) as db:
            db.execute("PRAGMA journal_mode=WAL")
            db.execute("""
                CREATE TABLE stays (
                    receipt INTEGER PRIMARY KEY,
                    page TEXT NOT NULL,
                    slip TEXT NOT NULL,
                    guest TEXT NOT NULL,
                    saved_at TEXT NOT NULL,
                    UNIQUE (page, slip)
                )
            """)
            db.commit()

    def register(self, page, slip, guest):
        saved_at = datetime.now(timezone.utc).isoformat(timespec="milliseconds")
        with closing(sqlite3.connect(self.path, timeout=10)) as db, db:
            db.row_factory = sqlite3.Row
            db.execute("""
                INSERT INTO stays (page, slip, guest, saved_at) VALUES (?, ?, ?, ?)
                ON CONFLICT (page, slip) DO NOTHING
            """, (page, slip, guest, saved_at))
            row = db.execute(
                "SELECT * FROM stays WHERE page = ? AND slip = ?", (page, slip)
            ).fetchone()
            if row["guest"] != guest:
                raise SlipConflict("That slip already belongs to a different guest.")
            return dict(row)

    def carbon(self, page):
        # Open an independent, read-only connection for every inspection.
        with closing(sqlite3.connect(self.path.as_uri() + "?mode=ro", uri=True)) as db:
            db.row_factory = sqlite3.Row
            rows = db.execute(
                "SELECT * FROM stays WHERE page = ? ORDER BY receipt", (page,)
            )
            return [dict(row) for row in rows]


class Reception(BaseHTTPRequestHandler):
    def do_POST(self):
        if self.path != "/check-in":
            self.send_error(404)
            return
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 8192:
                raise ValueError
            data = json.loads(self.rfile.read(size))
            page, slip, guest, fault = (data[k] for k in ("page", "slip", "guest", "fault"))
            if not all(isinstance(x, str) and 0 < len(x) <= 150 for x in (page, slip, guest)):
                raise ValueError
            if fault not in (NORMAL, BEFORE, AFTER):
                raise ValueError
        except (KeyError, ValueError, TypeError):
            self.send_error(400, "Invalid check-in")
            return

        # Each fault closes a real loopback connection without sending HTTP headers.
        if fault == BEFORE:
            self.close_connection = True
            return
        try:
            row = self.server.ledger.register(page, slip, guest)
        except SlipConflict:
            self.send_error(409, "Slip already belongs to another guest")
            return
        if fault == AFTER:
            self.close_connection = True
            return

        payload = json.dumps(row).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def log_message(self, *_):
        pass


class DeskServer(ThreadingHTTPServer):
    request_queue_size = 32


class Desk:
    def __init__(self, port, ledger):
        self.port = port
        self.carbon = ledger.carbon

    def send(self, page, slip, guest, fault=NORMAL):
        data = json.dumps(dict(page=page, slip=slip, guest=guest, fault=fault))
        with closing(http.client.HTTPConnection("127.0.0.1", self.port, timeout=15)) as conn:
            conn.request("POST", "/check-in", data, {"Content-Type": "application/json"})
            try:
                response = conn.getresponse()
            except http.client.RemoteDisconnected:
                return None
            body = response.read()
            if response.status == 409:
                raise SlipConflict("That slip already belongs to another guest.")
            if response.status != 200:
                raise RuntimeError(f"The desk returned HTTP {response.status}.")
            return json.loads(body)


@contextmanager
def open_desk():
    with tempfile.TemporaryDirectory(prefix="bhoottrace-") as folder:
        ledger = Ledger(Path(folder).resolve() / "guestbook.sqlite")
        with DeskServer(("127.0.0.1", 0), Reception) as server:
            server.ledger = ledger
            thread = threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.05})
            thread.start()
            try:
                yield Desk(server.server_port, ledger)
            finally:
                server.shutdown()
                thread.join()


def check(condition, message):
    if not condition:
        raise AssertionError(message)


def silent_arrival(desk, fault, name):
    page = uuid4().hex
    check(desk.send(page, "K-07", name, fault) is None, "A receipt unexpectedly arrived")
    return page


def show_copy(rows):
    if not rows:
        print("  [blank carbon paper]")
    for row in rows:
        print(f'  Entry {row["receipt"]}  |  {row["guest"]}  |  {row["slip"]}  |  {row["saved_at"]}')


def choose(question, options):
    print("\n" + question)
    for index, option in enumerate(options, 1):
        print(f"  {index}. {option}")
    choices = [str(i) for i in range(1, len(options) + 1)]
    while True:
        answer = input("> ").strip()
        if answer in choices:
            return int(answer)
        print("Choose " + " or ".join(choices) + ".")


def play_pair(desk, name, action):
    faults = [BEFORE, AFTER]
    random.shuffle(faults)
    # Both recordings start with a real request and the same missing reply.
    pages = [silent_arrival(desk, fault, name) for fault in faults]
    print("\nBoth carbon sheets slide out from under the blotter.")
    totals = []
    for label, page in zip(("Left", "Right"), pages):
        starting = len(desk.carbon(page))
        if action in (1, 2):
            slip = "K-08" if action == 1 else "K-07"
            desk.send(page, slip, name)
        ending = desk.carbon(page)
        totals.append(len(ending))
        print(f"  {label} sheet | Entries at the silence: {starting} | After your choice: {len(ending)}")
        show_copy(ending)
    return totals == [1, 1]


def play(desk):
    print("BHOOTTRACE 1.0  /  THE MIDNIGHT GUESTBOOK")
    print("31 October. A guesthouse in Kerala. The last ferry has gone.")
    name = input("What name do you sign? [Kiro] ").strip()[:80] or "Kiro"
    page = silent_arrival(desk, AFTER, name)
    print("\nThe clerk takes your slip, K-07. You wait for the brass bell.")
    print("NO CONFIRMATION")
    choice = choose("Your key hasn't arrived. What do you do?", [
        "Sign a fresh slip for the same stay.",
        "Lift the carbon paper under the guestbook.",
    ])
    if choice == 1:
        desk.send(page, "K-08", name)
        print(f'\nTwo keys slide across the desk. From upstairs, your own voice asks, "If you are {name}, who checked me in?"')
    else:
        print("\nA line of wet ink shows through. It was there before you touched the paper.")
    print("On the carbon copy")
    show_copy(desk.carbon(page))
    print("Your first signature reached the book. The bell never sounded.")
    print("\nThe clerk opens two pages from different versions of the same night.")
    print("On each page you handed in K-07. Both times the desk said NO CONFIRMATION.")
    print("You get one rule for both pages. Each real stay must end with one entry.")
    action = choose("What should the clerk do after the silence?", [
        "Issue a fresh slip and send the check-in again.",
        "Send the check-in again with its original slip number.",
        "Leave the book alone.",
    ])
    if not play_pair(desk, name, action):
        print("\nOne page still has a missing or extra guest. Try the original slip on two fresh pages.")
        play_pair(desk, name, 2)
    print("\nOne key in either history. The clerk unlocks the stairs.")
    next_night = choose("Tomorrow you return for another stay under the same name. Which slip?", [
        "Keep the first stay's slip.",
        "Take a fresh slip for the new stay.",
    ])
    final_page = uuid4().hex
    first = desk.send(final_page, "K-07", name)
    next_slip = "K-08" if next_night == 2 else "K-07"
    receipt = desk.send(final_page, next_slip, name)
    if receipt["receipt"] == first["receipt"]:
        print("That returned last night's entry. The clerk tears a fresh slip for the new stay.")
        desk.send(final_page, "K-08", name)
    show_copy(desk.carbon(final_page))
    print("\nAt dawn there are two dates in your diary and two entries in the book.")
    print("The slip identifies one intended stay. Reusing it makes a retry safe. Engineers call this idempotency.")


def verify(desk, rounds):
    name = "Anu"
    print("Condition              At silence   After same slip")
    for fault, expected in ((BEFORE, 0), (AFTER, 1)):
        page = silent_arrival(desk, fault, name)
        before = desk.carbon(page)
        receipt = desk.send(page, "K-07", name)
        after = desk.carbon(page)
        check(len(before) == expected and len(after) == 1, fault)
        check(after[0] == receipt and (not before or before == after), "Receipt changed")
        print(f"{fault:22} {len(before):>6} {len(after):>17}")

    page = silent_arrival(desk, AFTER, name)
    desk.send(page, "K-08", name)
    doubles = desk.carbon(page)
    check(len(doubles) == 2, "The fresh-slip counterexample should create two entries")
    print(f"Fresh slip for the same stay after a lost reply: {len(doubles)} entries")

    for index in range(rounds):
        fault = (BEFORE, AFTER)[index % 2]
        page = silent_arrival(desk, fault, name)
        start = threading.Barrier(10, timeout=15)

        def retry(_):
            start.wait()
            return desk.send(page, "K-07", name)["receipt"]

        with ThreadPoolExecutor(max_workers=10) as pool:
            receipts = list(pool.map(retry, range(10)))
        rows = desk.carbon(page)
        check(len(rows) == 1 and set(receipts) == {rows[0]["receipt"]}, "Concurrent retry mismatch")
    print(f"{rounds} rounds x 10 concurrent retries: one saved entry and one receipt ID in every round")

    page = uuid4().hex
    first = desk.send(page, "K-07", name)
    second = desk.send(page, "K-08", name)
    check(first["receipt"] != second["receipt"] and len(desk.carbon(page)) == 2, "Return stay lost")
    try:
        desk.send(page, "K-07", "Maya")
    except SlipConflict:
        pass
    else:
        raise AssertionError("Reassigned someone else's slip")
    check(desk.carbon(page) == [first, second], "Conflict altered records")
    print("Same name, two genuine stays: two entries. Changed guest on an old slip: HTTP 409, rows intact.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--verify", action="store_true", help="run the repeatable engineering checks")
    parser.add_argument("--rounds", type=int, default=10, help="number of ten-retry rounds in verification")
    args = parser.parse_args()
    if args.rounds < 1:
        parser.error("--rounds must be positive")
    with open_desk() as desk:
        if args.verify:
            verify(desk, args.rounds)
        else:
            play(desk)


if __name__ == "__main__":
    try:
        main()
    except (EOFError, KeyboardInterrupt):
        print("\nGuestbook closed.")
