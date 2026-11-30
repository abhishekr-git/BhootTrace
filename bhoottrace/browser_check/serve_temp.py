"""Temporary BhootTrace server for the headless browser checks.

Starts the real server on 127.0.0.1 and prints one JSON line
{"port": ..., "db": ..., "static": ..., "allowed_origins": [...]}, then serves
until SIGTERM or Ctrl+C and shuts down. It never uses port 8000 and never opens
bhoottrace/bhoottrace.sqlite.

Options (all optional; with none, the behaviour is the original one):
  --port N              listen on port N (default 0: an OS-chosen port). Used to
                        restart a Desk_Server on the same port, or to start one on
                        a port a static copy's config.js already points at.
  --db PATH             use this SQLite file and keep it on exit (default: a fresh
                        file in a temporary folder that is removed on exit).
  --allowed-origin ORIGINS
                        comma-separated origins granted cross-origin API access
                        (default: $ALLOWED_ORIGIN, as server.py reads it; empty
                        means same origin only).
  --static-dir DIR      serve /static/ and / from DIR instead of bhoottrace/static/
                        (a throwaway copy made by the check).

Run from the workspace root: .venv/bin/python bhoottrace/browser_check/serve_temp.py
"""

import argparse
import json
import os
import shutil
import signal
import sys
import tempfile
import threading
from pathlib import Path

APP_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(APP_DIR))

import server  # noqa: E402

FORBIDDEN_PORT = 8000  # the owner's local-play port


def parse_args(argv=None):
    parser = argparse.ArgumentParser(description="Throwaway BhootTrace server for browser checks.")
    parser.add_argument("--port", type=server.port_number, default=0)
    parser.add_argument("--db", type=Path, default=None)
    parser.add_argument("--allowed-origin", dest="allowed_origins",
                        type=server.parse_allowed_origins, metavar="ORIGINS",
                        default=os.environ.get("ALLOWED_ORIGIN", ""))
    parser.add_argument("--static-dir", type=Path, default=None)
    args = parser.parse_args(argv)
    if args.port == FORBIDDEN_PORT:
        parser.error("port 8000 is reserved for local play; use another port or 0")
    if args.db is not None:
        real_db = server.DEFAULT_DB_PATH.resolve()
        db = args.db.resolve()
        if db.parent == real_db.parent and db.name.startswith(real_db.name):
            parser.error(f"refusing to use the real Ledger {real_db}")
        if not db.parent.is_dir():
            parser.error(f"--db folder does not exist: {db.parent}")
        args.db = db
    if args.static_dir is not None:
        if not args.static_dir.is_dir():
            parser.error(f"--static-dir is not a folder: {args.static_dir}")
        args.static_dir = args.static_dir.resolve()
    return args


def main(argv=None):
    args = parse_args(argv)
    if args.static_dir is not None:
        server.STATIC_DIR = args.static_dir  # static_file() reads it on every request
    tmp = None
    stop = threading.Event()
    desk = None
    try:
        if args.db is None:
            tmp = Path(tempfile.mkdtemp(prefix="bhoottrace-check-"))
            db_path = tmp / "check.sqlite"
        else:
            db_path = args.db
        desk = server.make_server(db_path, "127.0.0.1", args.port, args.allowed_origins)
        port = desk.server_address[1]

        for sig in (signal.SIGTERM, signal.SIGINT):
            signal.signal(sig, lambda *_: stop.set())

        worker = threading.Thread(target=desk.serve_forever, daemon=True)
        worker.start()
        print(json.dumps({
            "port": port,
            "db": str(db_path),
            "static": str(server.STATIC_DIR),
            "allowed_origins": sorted(desk.allowed_origins),
        }), flush=True)

        # Wait with a timeout so signal handlers get a chance to run.
        while not stop.wait(0.2):
            pass

        desk.shutdown()
        worker.join(timeout=5)
    finally:
        if desk is not None:
            desk.server_close()
        if tmp is not None:
            shutil.rmtree(tmp, ignore_errors=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
