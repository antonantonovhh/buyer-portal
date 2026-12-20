/**
 * Клиент данных с двойным режимом:
 * 1. Если приложение запущено через встроенный Python REST API / Docker — читает /api/v1/orders/{number}.
 * 2. Если приложение открыто на статическом хостинге (GitHub Pages) — читает ./data/order.json.
 */

const DEFAULT_ORDER_NUMBER = "853933";

async function tryFetchJson(url, timeoutMs = 1500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const contentType = response.headers.get("content-type") || "";
    if (!contentType.includes("application/json")) return null;
    return await response.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function loadOrder(orderNumber = DEFAULT_ORDER_NUMBER) {
  const isStaticPagesHost =
    window.location.hostname.endsWith(".github.io") ||
    window.location.protocol === "file:";

  // Режим 1: Живой Python REST API (локальный запуск backend/app.py или Docker)
  if (!isStaticPagesHost) {
    const apiUrl = `./api/v1/orders/${encodeURIComponent(orderNumber)}`;
    const apiData = await tryFetchJson(apiUrl, 1200);
    if (apiData && apiData.number && Array.isArray(apiData.items)) {
      return {
        order: apiData,
        sourceMode: "api",
        sourceLabel: "REST API (Python + SQLite)",
        invoiceDownloadUrl: `./api/v1/orders/${encodeURIComponent(apiData.number)}/invoice.pdf?download=1`,
        invoicePreviewUrl: `./api/v1/orders/${encodeURIComponent(apiData.number)}/invoice.pdf`,
      };
    }
  }

  // Режим 2: Статический хостинг (GitHub Pages / локальный static server)
  const staticResponse = await fetch("./data/order.json", {
    headers: { Accept: "application/json" },
  });
  if (!staticResponse.ok) {
    throw new Error(`HTTP ${staticResponse.status} при загрузке ./data/order.json`);
  }
  const staticData = await staticResponse.json();
  if (!staticData || !Array.isArray(staticData.items)) {
    throw new Error("Некорректный формат файла data/order.json");
  }

  const filename = (staticData.invoice && staticData.invoice.filename) || "invoice-demo.pdf";
  const staticPdfPath = `./materials/${encodeURIComponent(filename)}`;

  return {
    order: staticData,
    sourceMode: "static",
    sourceLabel: "Статический JSON (order.json)",
    invoiceDownloadUrl: staticPdfPath,
    invoicePreviewUrl: staticPdfPath,
  };
}

const LOCAL_MSG_KEY = "buyer_portal_messages_v1";

export async function loadMessages(orderNumber, sourceMode) {
  if (sourceMode === "api") {
    const res = await fetch(`./api/v1/orders/${encodeURIComponent(orderNumber)}/messages`, {
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data.items) ? data.items : [];
  }
  try {
    const raw = localStorage.getItem(`${LOCAL_MSG_KEY}_${orderNumber}`);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export async function postMessage(orderNumber, kind, text, sourceMode) {
  if (sourceMode === "api") {
    const res = await fetch(`./api/v1/orders/${encodeURIComponent(orderNumber)}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ kind, text }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || `HTTP ${res.status}`);
    }
    return await res.json();
  }
  const item = {
    id: Date.now(),
    orderNumber,
    kind,
    author: "ООО Учебный покупатель",
    text,
    createdAt: new Date().toISOString(),
  };
  const existing = await loadMessages(orderNumber, "static");
  const next = [item, ...existing].slice(0, 30);
  try {
    localStorage.setItem(`${LOCAL_MSG_KEY}_${orderNumber}`, JSON.stringify(next));
  } catch {
    // ignore quota errors
  }
  return item;
}

export async function clearOrderMessages(orderNumber, sourceMode) {
  if (sourceMode === "api") {
    await fetch(`./api/v1/orders/${encodeURIComponent(orderNumber)}/messages`, {
      method: "DELETE",
    });
    return;
  }
  try {
    localStorage.removeItem(`${LOCAL_MSG_KEY}_${orderNumber}`);
  } catch {
    // ignore
  }
}
