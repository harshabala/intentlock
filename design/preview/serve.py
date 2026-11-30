"""Serve the IntentLock repo for design previews, with a fixture chrome.* shim injected into every page.

Usage: python3 -I design/preview/serve.py [port]   (default 8799, binds 127.0.0.1 only)

Every .html response gets <script src="/design/preview/chrome-shim.js"></script> as the first thing in <head>, so the
real extension pages (newtab.html, popup.html, ...) run unchanged against fixture data chosen by the query string:
  ?fx=<fixture>&theme=light|dark|auto&do=<actions>     (see chrome-shim.js)
No product file is modified; nothing leaves the machine.
"""

import http.server
import socketserver
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SHIM = b'<script src="/design/preview/chrome-shim.js"></script>'


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def log_message(self, fmt, *args):
        if self.server.verbose:
            sys.stderr.write(fmt % args + "\n")

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def do_GET(self):
        path = self.path.split("?", 1)[0]
        if path.endswith(".html"):
            file = (ROOT / path.lstrip("/")).resolve()
            if ROOT in file.parents and file.is_file():
                body = file.read_bytes().replace(b"<head>", b"<head>\n  " + SHIM, 1)
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return
        super().do_GET()


class Server(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True
    request_queue_size = 64
    verbose = False


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 and sys.argv[1].isdigit() else 8799
    with Server(("127.0.0.1", port), Handler) as httpd:
        httpd.verbose = "-v" in sys.argv
        print(f"serving {ROOT} on http://127.0.0.1:{port}", flush=True)
        httpd.serve_forever()
