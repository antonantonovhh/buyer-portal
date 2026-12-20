"""SQLite persistence layer for the Buyer Portal optional backend."""

import json
import os
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

ROOT_DIR = Path(__file__).resolve().parent.parent
DEFAULT_ORDER_JSON = ROOT_DIR / "data" / "order.json"
DEFAULT_DB_PATH = ROOT_DIR / "backend" / "portal.db"


SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS orders (
    number TEXT PRIMARY KEY,
    payment_status TEXT NOT NULL,
    currency TEXT NOT NULL,
    payer_name TEXT NOT NULL,
    payer_inn TEXT NOT NULL,
    payer_kpp TEXT NOT NULL,
    payer_address TEXT NOT NULL,
    payer_email TEXT NOT NULL,
    payer_is_fictional INTEGER NOT NULL DEFAULT 1,
    payer_note TEXT NOT NULL,
    invoice_number TEXT NOT NULL,
    invoice_filename TEXT NOT NULL,
    invoice_url TEXT NOT NULL,
    invoice_is_training INTEGER NOT NULL DEFAULT 1,
    invoice_note TEXT NOT NULL,
    processing_note TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS order_items (
    order_number TEXT NOT NULL,
    id INTEGER NOT NULL,
    client_name TEXT NOT NULL,
    supplier_name TEXT,
    supplier_sku TEXT,
    quantity INTEGER NOT NULL,
    unit TEXT NOT NULL,
    unit_price_kopecks INTEGER,
    line_total_kopecks INTEGER,
    shipping_eta TEXT,
    status TEXT NOT NULL,
    PRIMARY KEY (order_number, id),
    FOREIGN KEY (order_number) REFERENCES orders(number) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS order_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_number TEXT NOT NULL,
    kind TEXT NOT NULL,
    author TEXT NOT NULL,
    text TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (order_number) REFERENCES orders(number) ON DELETE CASCADE
);
"""


def get_connection(db_path: Path = DEFAULT_DB_PATH) -> sqlite3.Connection:
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(db_path))
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    return conn


def init_db(
    db_path: Path = DEFAULT_DB_PATH,
    seed_json_path: Path = DEFAULT_ORDER_JSON,
) -> None:
    """Create schema and idempotently seed order data from order.json."""
    with open(seed_json_path, "r", encoding="utf-8") as f:
        seed = json.load(f)

    conn = get_connection(db_path)
    try:
        conn.executescript(SCHEMA_SQL)
        payer = seed["payer"]
        invoice = seed["invoice"]

        conn.execute(
            """
            INSERT OR REPLACE INTO orders (
                number, payment_status, currency,
                payer_name, payer_inn, payer_kpp, payer_address, payer_email,
                payer_is_fictional, payer_note,
                invoice_number, invoice_filename, invoice_url,
                invoice_is_training, invoice_note, processing_note
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                seed["number"],
                seed["paymentStatus"],
                seed["currency"],
                payer["name"],
                payer["inn"],
                payer["kpp"],
                payer["address"],
                payer["email"],
                1 if payer.get("isFictional", True) else 0,
                payer.get("note", ""),
                invoice["number"],
                invoice["filename"],
                invoice.get("url", "/materials/invoice-demo.pdf"),
                1 if invoice.get("isTraining", True) else 0,
                invoice.get("note", ""),
                seed.get("processingNote", ""),
            ),
        )

        conn.execute("DELETE FROM order_items WHERE order_number = ?", (seed["number"],))
        for item in seed["items"]:
            conn.execute(
                """
                INSERT INTO order_items (
                    order_number, id, client_name, supplier_name, supplier_sku,
                    quantity, unit, unit_price_kopecks, line_total_kopecks,
                    shipping_eta, status
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    seed["number"],
                    int(item["id"]),
                    item["clientName"],
                    item.get("supplierName"),
                    item.get("supplierSku"),
                    int(item["quantity"]),
                    item["unit"],
                    item.get("unitPriceKopecks"),
                    item.get("lineTotalKopecks"),
                    item.get("shippingEta"),
                    item["status"],
                ),
            )
        conn.commit()
    finally:
        conn.close()


def fetch_order(order_number: str, db_path: Path = DEFAULT_DB_PATH) -> Optional[Dict[str, Any]]:
    """Load an order and compute totals directly from integer kopeck line items."""
    conn = get_connection(db_path)
    try:
        order_row = conn.execute(
            "SELECT * FROM orders WHERE number = ?", (order_number,)
        ).fetchone()
        if order_row is None:
            return None

        item_rows = conn.execute(
            "SELECT * FROM order_items WHERE order_number = ? ORDER BY id ASC",
            (order_number,),
        ).fetchall()

        items = []
        processed_count = 0
        total_kopecks = 0
        for row in item_rows:
            is_matched = row["status"] == "matched"
            if is_matched:
                processed_count += 1
                if row["line_total_kopecks"] is not None:
                    total_kopecks += int(row["line_total_kopecks"])
            items.append(
                {
                    "id": row["id"],
                    "clientName": row["client_name"],
                    "supplierName": row["supplier_name"],
                    "supplierSku": row["supplier_sku"],
                    "quantity": row["quantity"],
                    "unit": row["unit"],
                    "unitPriceKopecks": row["unit_price_kopecks"],
                    "lineTotalKopecks": row["line_total_kopecks"],
                    "shippingEta": row["shipping_eta"],
                    "status": row["status"],
                }
            )

        return {
            "number": order_row["number"],
            "paymentStatus": order_row["payment_status"],
            "processedCount": processed_count,
            "totalCount": len(items),
            "currency": order_row["currency"],
            "totalKopecks": total_kopecks,
            "payer": {
                "name": order_row["payer_name"],
                "inn": order_row["payer_inn"],
                "kpp": order_row["payer_kpp"],
                "address": order_row["payer_address"],
                "email": order_row["payer_email"],
                "isFictional": bool(order_row["payer_is_fictional"]),
                "note": order_row["payer_note"],
            },
            "invoice": {
                "number": order_row["invoice_number"],
                "filename": order_row["invoice_filename"],
                "url": f"/api/v1/orders/{order_row['number']}/invoice.pdf",
                "isTraining": bool(order_row["invoice_is_training"]),
                "note": order_row["invoice_note"],
            },
            "items": items,
            "processingNote": order_row["processing_note"],
        }
    finally:
        conn.close()


def count_orders(db_path: Path = DEFAULT_DB_PATH) -> int:
    conn = get_connection(db_path)
    try:
        row = conn.execute("SELECT COUNT(*) AS cnt FROM orders").fetchone()
        return int(row["cnt"]) if row else 0
    finally:
        conn.close()


def fetch_messages(order_number: str, db_path: Path = DEFAULT_DB_PATH) -> List[Dict[str, Any]]:
    conn = get_connection(db_path)
    try:
        rows = conn.execute(
            """
            SELECT id, order_number, kind, author, text, created_at
            FROM order_messages
            WHERE order_number = ?
            ORDER BY id DESC
            LIMIT 30
            """,
            (order_number,),
        ).fetchall()
        return [
            {
                "id": row["id"],
                "orderNumber": row["order_number"],
                "kind": row["kind"],
                "author": row["author"],
                "text": row["text"],
                "createdAt": row["created_at"],
            }
            for row in rows
        ]
    finally:
        conn.close()


def create_message(
    order_number: str,
    kind: str,
    text: str,
    author: str = "ООО Учебный покупатель",
    db_path: Path = DEFAULT_DB_PATH,
) -> Dict[str, Any]:
    now_iso = datetime.now(timezone.utc).isoformat(timespec="seconds")
    conn = get_connection(db_path)
    try:
        cur = conn.execute(
            """
            INSERT INTO order_messages (order_number, kind, author, text, created_at)
            VALUES (?, ?, ?, ?, ?)
            """,
            (order_number, kind, author, text, now_iso),
        )
        msg_id = int(cur.lastrowid)
        # Keep demo table bounded to latest 30 entries per order
        conn.execute(
            """
            DELETE FROM order_messages
            WHERE order_number = ? AND id NOT IN (
                SELECT id FROM order_messages WHERE order_number = ? ORDER BY id DESC LIMIT 30
            )
            """,
            (order_number, order_number),
        )
        conn.commit()
        return {
            "id": msg_id,
            "orderNumber": order_number,
            "kind": kind,
            "author": author,
            "text": text,
            "createdAt": now_iso,
        }
    finally:
        conn.close()


def clear_messages(order_number: str, db_path: Path = DEFAULT_DB_PATH) -> int:
    conn = get_connection(db_path)
    try:
        cur = conn.execute("DELETE FROM order_messages WHERE order_number = ?", (order_number,))
        conn.commit()
        return cur.rowcount
    finally:
        conn.close()
