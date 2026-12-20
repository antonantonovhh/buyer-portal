#!/usr/bin/env python3
"""
Optional REST API + static server for the Buyer Portal prototype.
Uses only Python standard library + SQLite (zero external runtime dependencies).
"""

import argparse
import json
import mimetypes
import os
import re
import socketserver
import urllib.parse
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from typing import Tuple

try:
    from backend.db import (
        DEFAULT_DB_PATH,
        ROOT_DIR,
        clear_messages,
        count_orders,
        create_message,
        fetch_messages,
        fetch_order,
        init_db,
    )
except ImportError:
    from db import (
        DEFAULT_DB_PATH,
        ROOT_DIR,
        clear_messages,
        count_orders,
        create_message,
        fetch_messages,
        fetch_order,
        init_db,
    )

mimetypes.add_type("application/javascript; charset=utf-8", ".js")
mimetypes.add_type("text/css; charset=utf-8", ".css")
mimetypes.add_type("application/json; charset=utf-8", ".json")
mimetypes.add_type("application/pdf", ".pdf")

ALLOWED_STATIC_PREFIXES = ("assets", "data", "materials")
ORDER_API_RE = re.compile(r"^/api/v1/orders/([A-Za-z0-9_-]+)$")
INVOICE_API_RE = re.compile(r"^/api/v1/orders/([A-Za-z0-9_-]+)/invoice\.pdf$")
MESSAGES_API_RE = re.compile(r"^/api/v1/orders/([A-Za-z0-9_-]+)/messages$")
ALLOWED_MESSAGE_KINDS = {"question", "payment_notice"}
MAX_POST_BODY_BYTES = 4096


class ThreadingHTTPServer(socketserver.ThreadingMixIn, HTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def create_handler(db_path: Path, root_dir: Path):
    materials_dir = (root_dir / "materials").resolve()

    class PortalHandler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def _send_security_headers(self) -> None:
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("X-Frame-Options", "SAMEORIGIN")
            self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")

        def _send_json(self, status: int, payload: dict) -> None:
            body = json.dumps(payload, ensure_ascii=False, indent=2).encode("utf-8")
            self.send_response(status)
            self._send_security_headers()
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def _send_file(
            self,
            file_path: Path,
            content_type: str,
            disposition: str = "",
        ) -> None:
            data = file_path.read_bytes()
            self.send_response(HTTPStatus.OK)
            self._send_security_headers()
            self.send_header("Content-Type", content_type)
            if disposition:
                self.send_header("Content-Disposition", disposition)
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def _resolve_static(self, raw_path: str) -> Tuple[int, Path]:
            clean = urllib.parse.unquote(raw_path).lstrip("/")
            if clean in ("", "index.html"):
                target = (root_dir / "index.html").resolve()
                return (HTTPStatus.OK, target) if target.is_file() else (HTTPStatus.NOT_FOUND, target)

            parts = Path(clean).parts
            if not parts or parts[0] not in ALLOWED_STATIC_PREFIXES:
                return HTTPStatus.FORBIDDEN, root_dir

            target = (root_dir / clean).resolve()
            try:
                common = os.path.commonpath([str(root_dir.resolve()), str(target)])
            except ValueError:
                return HTTPStatus.FORBIDDEN, root_dir

            if common != str(root_dir.resolve()):
                return HTTPStatus.FORBIDDEN, root_dir
            if not target.is_file():
                return HTTPStatus.NOT_FOUND, target
            return HTTPStatus.OK, target

        def do_GET(self) -> None:
            parsed = urllib.parse.urlparse(self.path)
            path = parsed.path
            query = urllib.parse.parse_qs(parsed.query)

            if path == "/api/v1/health":
                self._send_json(
                    HTTPStatus.OK,
                    {
                        "status": "ok",
                        "storage": "sqlite",
                        "ordersCount": count_orders(db_path),
                    },
                )
                return

            m_order = ORDER_API_RE.match(path)
            if m_order:
                order = fetch_order(m_order.group(1), db_path)
                if order is None:
                    self._send_json(HTTPStatus.NOT_FOUND, {"error": "Order not found"})
                    return
                self._send_json(HTTPStatus.OK, order)
                return

            m_invoice = INVOICE_API_RE.match(path)
            if m_invoice:
                order = fetch_order(m_invoice.group(1), db_path)
                if order is None:
                    self._send_json(HTTPStatus.NOT_FOUND, {"error": "Order not found"})
                    return
                filename = os.path.basename(order["invoice"]["filename"])
                pdf_path = (materials_dir / filename).resolve()
                if not pdf_path.is_file() or os.path.commonpath([str(materials_dir), str(pdf_path)]) != str(materials_dir):
                    self._send_json(HTTPStatus.NOT_FOUND, {"error": "Invoice PDF not found"})
                    return
                as_attachment = query.get("download", ["0"])[0] in ("1", "true", "yes")
                disposition = f'{"attachment" if as_attachment else "inline"}; filename="{filename}"'
                self._send_file(pdf_path, "application/pdf", disposition=disposition)
                return

            m_messages = MESSAGES_API_RE.match(path)
            if m_messages:
                order_num = m_messages.group(1)
                if fetch_order(order_num, db_path) is None:
                    self._send_json(HTTPStatus.NOT_FOUND, {"error": "Order not found"})
                    return
                self._send_json(HTTPStatus.OK, {"items": fetch_messages(order_num, db_path)})
                return

            if path.startswith("/api/"):
                self._send_json(HTTPStatus.NOT_FOUND, {"error": "Unknown API endpoint"})
                return

            status, target = self._resolve_static(path)
            if status != HTTPStatus.OK:
                self._send_json(status, {"error": "Forbidden" if status == HTTPStatus.FORBIDDEN else "Not Found"})
                return

            ctype, _ = mimetypes.guess_type(str(target))
            self._send_file(target, ctype or "application/octet-stream")

        def do_POST(self) -> None:
            parsed = urllib.parse.urlparse(self.path)
            m_messages = MESSAGES_API_RE.match(parsed.path)
            if not m_messages:
                self._send_json(HTTPStatus.NOT_FOUND, {"error": "Unknown API endpoint"})
                return

            order_num = m_messages.group(1)
            order = fetch_order(order_num, db_path)
            if order is None:
                self._send_json(HTTPStatus.NOT_FOUND, {"error": "Order not found"})
                return

            try:
                content_len = int(self.headers.get("Content-Length", "0"))
            except ValueError:
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid Content-Length"})
                return
            if content_len <= 0 or content_len > MAX_POST_BODY_BYTES:
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Payload size out of bounds"})
                return

            try:
                payload = json.loads(self.rfile.read(content_len).decode("utf-8"))
            except (UnicodeDecodeError, json.JSONDecodeError):
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid JSON body"})
                return

            if not isinstance(payload, dict):
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Expected JSON object"})
                return

            kind = str(payload.get("kind", "question")).strip()
            text = str(payload.get("text", "")).strip()
            if kind not in ALLOWED_MESSAGE_KINDS:
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Unsupported message kind"})
                return
            if len(text) < 2 or len(text) > 500:
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Message text must be 2–500 characters"})
                return

            created = create_message(
                order_number=order_num,
                kind=kind,
                text=text,
                author=order["payer"]["name"],
                db_path=db_path,
            )
            self._send_json(HTTPStatus.CREATED, created)

        def do_DELETE(self) -> None:
            parsed = urllib.parse.urlparse(self.path)
            m_messages = MESSAGES_API_RE.match(parsed.path)
            if not m_messages:
                self._send_json(HTTPStatus.NOT_FOUND, {"error": "Unknown API endpoint"})
                return

            order_num = m_messages.group(1)
            if fetch_order(order_num, db_path) is None:
                self._send_json(HTTPStatus.NOT_FOUND, {"error": "Order not found"})
                return

            deleted = clear_messages(order_num, db_path)
            self._send_json(HTTPStatus.OK, {"deleted": deleted})

        def log_message(self, fmt: str, *args) -> None:
            # Quiet in tests when PORTAL_QUIET=1
            if os.environ.get("PORTAL_QUIET") == "1":
                return
            super().log_message(fmt, *args)

    return PortalHandler


def build_server(host: str, port: int, db_path: Path = DEFAULT_DB_PATH, root_dir: Path = ROOT_DIR) -> ThreadingHTTPServer:
    init_db(db_path=db_path, seed_json_path=root_dir / "data" / "order.json")
    handler = create_handler(db_path=db_path, root_dir=root_dir)
    return ThreadingHTTPServer((host, port), handler)


def main() -> None:
    parser = argparse.ArgumentParser(description="Buyer Portal REST API & static server")
    parser.add_argument("--host", default=os.environ.get("HOST", "0.0.0.0"))
    parser.add_argument("--port", type=int, default=int(os.environ.get("PORT", "8080")))
    parser.add_argument("--db", default=os.environ.get("DB_PATH", str(DEFAULT_DB_PATH)))
    args = parser.parse_args()

    server = build_server(args.host, args.port, db_path=Path(args.db), root_dir=ROOT_DIR)
    print(f"Buyer Portal server listening on http://{args.host}:{args.port} (SQLite: {args.db})")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
