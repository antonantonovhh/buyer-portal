"""Automated tests for order data integrity, SQLite persistence, and REST API endpoints."""

import json
import os
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path

from backend.app import build_server
from backend.db import ROOT_DIR, fetch_order, init_db


class OrderDataIntegrityTests(unittest.TestCase):
    def setUp(self) -> None:
        with open(ROOT_DIR / "data" / "order.json", "r", encoding="utf-8") as f:
            self.order = json.load(f)

    def test_order_totals_and_counts_exact_kopecks(self) -> None:
        items = self.order["items"]
        self.assertEqual(len(items), 10)
        self.assertEqual(self.order["totalCount"], 10)

        matched = [i for i in items if i["status"] == "matched"]
        pending = [i for i in items if i["status"] == "pending"]
        self.assertEqual(len(matched), 9)
        self.assertEqual(len(pending), 1)
        self.assertEqual(self.order["processedCount"], 9)

        computed_sum = 0
        for item in matched:
            self.assertIsNotNone(item["supplierName"])
            self.assertIsNotNone(item["supplierSku"])
            self.assertEqual(item["quantity"] * item["unitPriceKopecks"], item["lineTotalKopecks"])
            computed_sum += item["lineTotalKopecks"]

        # Exact expected total from brief: 131 786 RUB = 13 178 600 kopecks
        self.assertEqual(computed_sum, 13178600)
        self.assertEqual(self.order["totalKopecks"], 13178600)

        # Pending item #10 must not masquerade as zero-cost
        p10 = pending[0]
        self.assertEqual(p10["id"], 10)
        self.assertIsNone(p10["unitPriceKopecks"])
        self.assertIsNone(p10["lineTotalKopecks"])
        self.assertIsNone(p10["supplierName"])


class BackendApiTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        os.environ["PORTAL_QUIET"] = "1"
        cls.tmp_dir = tempfile.TemporaryDirectory()
        cls.db_path = Path(cls.tmp_dir.name) / "test_portal.db"
        cls.server = build_server("127.0.0.1", 0, db_path=cls.db_path, root_dir=ROOT_DIR)
        cls.port = cls.server.server_address[1]
        cls.base_url = f"http://127.0.0.1:{cls.port}"
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls) -> None:
        cls.server.shutdown()
        cls.server.server_close()
        cls.tmp_dir.cleanup()

    def test_health_endpoint(self) -> None:
        with urllib.request.urlopen(f"{self.base_url}/api/v1/health") as resp:
            self.assertEqual(resp.status, 200)
            data = json.loads(resp.read().decode("utf-8"))
            self.assertEqual(data["status"], "ok")
            self.assertEqual(data["ordersCount"], 1)

    def test_order_endpoint_matches_seed_json(self) -> None:
        with urllib.request.urlopen(f"{self.base_url}/api/v1/orders/853933") as resp:
            self.assertEqual(resp.status, 200)
            self.assertEqual(resp.headers.get("X-Content-Type-Options"), "nosniff")
            data = json.loads(resp.read().decode("utf-8"))
            self.assertEqual(data["number"], "853933")
            self.assertEqual(data["totalKopecks"], 13178600)
            self.assertEqual(data["processedCount"], 9)
            self.assertEqual(data["totalCount"], 10)
            self.assertEqual(len(data["items"]), 10)

    def test_unknown_order_returns_404(self) -> None:
        with self.assertRaises(urllib.error.HTTPError) as ctx:
            urllib.request.urlopen(f"{self.base_url}/api/v1/orders/999999")
        self.assertEqual(ctx.exception.code, 404)

    def test_invoice_pdf_download_and_headers(self) -> None:
        url = f"{self.base_url}/api/v1/orders/853933/invoice.pdf?download=1"
        with urllib.request.urlopen(url) as resp:
            self.assertEqual(resp.status, 200)
            self.assertEqual(resp.headers.get("Content-Type"), "application/pdf")
            self.assertIn("attachment", resp.headers.get("Content-Disposition", ""))
            body = resp.read()
            self.assertTrue(body.startswith(b"%PDF-"))
            self.assertGreater(len(body), 50000)

    def test_index_html_served_and_backend_source_blocked(self) -> None:
        with urllib.request.urlopen(f"{self.base_url}/") as resp:
            self.assertEqual(resp.status, 200)
            html = resp.read().decode("utf-8")
            self.assertIn("Кабинет покупателя", html)

        with self.assertRaises(urllib.error.HTTPError) as ctx:
            urllib.request.urlopen(f"{self.base_url}/backend/app.py")
        self.assertEqual(ctx.exception.code, 403)

    def test_idempotent_db_reseed(self) -> None:
        init_db(db_path=self.db_path, seed_json_path=ROOT_DIR / "data" / "order.json")
        order = fetch_order("853933", db_path=self.db_path)
        self.assertIsNotNone(order)
        self.assertEqual(order["totalKopecks"], 13178600)

    def test_messages_post_get_delete_and_validation(self) -> None:
        url = f"{self.base_url}/api/v1/orders/853933/messages"

        # Create valid message
        req = urllib.request.Request(
            url,
            data=json.dumps({"kind": "payment_notice", "text": "Оплата отправлена"}).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req) as resp:
            self.assertEqual(resp.status, 201)
            created = json.loads(resp.read().decode("utf-8"))
            self.assertEqual(created["kind"], "payment_notice")
            self.assertEqual(created["text"], "Оплата отправлена")

        # Verify persisted via GET
        with urllib.request.urlopen(url) as resp:
            self.assertEqual(resp.status, 200)
            items = json.loads(resp.read().decode("utf-8"))["items"]
            self.assertEqual(len(items), 1)
            self.assertEqual(items[0]["text"], "Оплата отправлена")

        # Reject invalid empty text
        bad_req = urllib.request.Request(
            url,
            data=json.dumps({"kind": "question", "text": " "}).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with self.assertRaises(urllib.error.HTTPError) as ctx:
            urllib.request.urlopen(bad_req)
        self.assertEqual(ctx.exception.code, 400)

        # Clear via DELETE
        del_req = urllib.request.Request(url, method="DELETE")
        with urllib.request.urlopen(del_req) as resp:
            self.assertEqual(resp.status, 200)
            self.assertEqual(json.loads(resp.read().decode("utf-8"))["deleted"], 1)


if __name__ == "__main__":
    unittest.main()
