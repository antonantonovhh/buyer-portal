import { clearOrderMessages, loadMessages, loadOrder, postMessage } from "./api.js";
import { buildOrderViewModel } from "./statuses.js";
import {
  renderDemoControls,
  renderItems,
  renderMessages,
  renderOrderHero,
  renderSummaryAndPayer,
} from "./render.js";

const state = {
  baseOrder: null,
  sourceMode: "static",
  invoiceUrls: null,
  messages: [],
  stageId: "sourcing", // По умолчанию — точное состояние из order.json (9 из 10)
  paymentId: "unpaid", // По умолчанию — из order.json
  filterMode: "all",
  searchQuery: "",
};

let toastTimer = null;

function showToast(message) {
  const toast = document.getElementById("toast");
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.hidden = true;
  }, 2400);
}

async function copyText(text, successMsg) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
    } else {
      const area = document.createElement("textarea");
      area.value = text;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      document.execCommand("copy");
      document.body.removeChild(area);
    }
    showToast(successMsg);
  } catch {
    showToast("Не удалось скопировать текст");
  }
}

function renderAll() {
  if (!state.baseOrder) return;
  const vm = buildOrderViewModel(state.baseOrder, state.stageId, state.paymentId);

  renderDemoControls(
    state.stageId,
    state.paymentId,
    (nextStage) => {
      state.stageId = nextStage;
      // Для удобства демонстрации: при переходе в комплектацию/отгрузку логично показать paid,
      // но оставляем пользователю полную свободу переключить оплату обратно вручную.
      renderAll();
    },
    (nextPayment) => {
      state.paymentId = nextPayment;
      renderAll();
    }
  );

  renderOrderHero(vm);
  renderSummaryAndPayer(vm, state.invoiceUrls);
  renderItems(vm, state.filterMode, state.searchQuery);
}

function bindStaticEvents() {
  document.getElementById("demo-reset-btn").addEventListener("click", () => {
    state.stageId = "sourcing";
    state.paymentId = (state.baseOrder && state.baseOrder.paymentStatus) || "unpaid";
    state.filterMode = "all";
    state.searchQuery = "";
    document.getElementById("items-search").value = "";
    renderAll();
    showToast("Возвращено исходное состояние из order.json");
  });

  document.querySelectorAll("#items-filter-tabs .filter-tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      state.filterMode = tab.dataset.filter;
      renderAll();
    });
  });

  document.getElementById("items-search").addEventListener("input", (event) => {
    state.searchQuery = event.target.value;
    renderAll();
  });

  document.getElementById("clear-filters-btn").addEventListener("click", () => {
    state.filterMode = "all";
    state.searchQuery = "";
    document.getElementById("items-search").value = "";
    renderAll();
  });

  document.getElementById("copy-order-btn").addEventListener("click", () => {
    if (!state.baseOrder) return;
    copyText(state.baseOrder.number, `Номер заявки ${state.baseOrder.number} скопирован`);
  });

  document.getElementById("copy-requisites-btn").addEventListener("click", () => {
    if (!state.baseOrder) return;
    const p = state.baseOrder.payer;
    const text = `${p.name}\nИНН ${p.inn} / КПП ${p.kpp}\nАдрес: ${p.address}\nEmail: ${p.email}`;
    copyText(text, "Реквизиты плательщика скопированы");
  });

  document.getElementById("retry-btn").addEventListener("click", () => {
    init();
  });

  async function submitBuyerMessage(kind, text) {
    if (!state.baseOrder) return;
    const trimmed = text.trim();
    if (trimmed.length < 2) {
      showToast("Введите текст сообщения (минимум 2 символа)");
      return;
    }
    const submitBtn = document.getElementById("message-submit-btn");
    submitBtn.disabled = true;
    try {
      const created = await postMessage(state.baseOrder.number, kind, trimmed, state.sourceMode);
      state.messages = [created, ...state.messages].slice(0, 30);
      renderMessages(state.messages);
      if (kind === "payment_notice" && state.paymentId === "unpaid") {
        state.paymentId = "payment_sent";
        renderAll();
      }
      document.getElementById("message-input").value = "";
      showToast(
        state.sourceMode === "api"
          ? "Обращение сохранено в SQLite через REST API"
          : "Обращение сохранено локально"
      );
    } catch (err) {
      showToast(`Ошибка отправки: ${err.message}`);
    } finally {
      submitBtn.disabled = false;
    }
  }

  document.getElementById("message-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const input = document.getElementById("message-input");
    submitBuyerMessage("question", input.value);
  });

  document.getElementById("quick-payment-btn").addEventListener("click", () => {
    const inv = (state.baseOrder && state.baseOrder.invoice && state.baseOrder.invoice.number) || "DEMO-853933";
    submitBuyerMessage("payment_notice", `Счёт № ${inv} оплачен, платёжное поручение отправлено в банк.`);
  });

  document.getElementById("quick-item10-btn").addEventListener("click", () => {
    const input = document.getElementById("message-input");
    input.value = "Подскажите, когда ориентировочно появится предложение по позиции № 10 (Тройник DN160/110 45°)?";
    input.focus();
  });

  document.getElementById("clear-messages-btn").addEventListener("click", async () => {
    if (!state.baseOrder) return;
    await clearOrderMessages(state.baseOrder.number, state.sourceMode);
    state.messages = [];
    renderMessages(state.messages);
    showToast("История обращений очищена");
  });
}

async function init() {
  const loadingEl = document.getElementById("loading-state");
  const errorEl = document.getElementById("error-state");
  const contentEl = document.getElementById("portal-content");
  const sourceBadge = document.getElementById("data-source-badge");

  loadingEl.hidden = false;
  errorEl.hidden = true;
  contentEl.hidden = true;

  try {
    const result = await loadOrder("853933");
    state.baseOrder = result.order;
    state.sourceMode = result.sourceMode;
    state.paymentId = result.order.paymentStatus || "unpaid";
    state.invoiceUrls = {
      invoiceDownloadUrl: result.invoiceDownloadUrl,
      invoicePreviewUrl: result.invoicePreviewUrl,
    };
    state.messages = await loadMessages(result.order.number, result.sourceMode);

    sourceBadge.textContent = `Источник данных: ${result.sourceLabel}`;
    loadingEl.hidden = true;
    contentEl.hidden = false;
    renderAll();
    renderMessages(state.messages);
  } catch (err) {
    loadingEl.hidden = true;
    errorEl.hidden = false;
    document.getElementById("error-message").textContent =
      err instanceof Error ? err.message : "Неизвестная ошибка загрузки данных.";
    sourceBadge.textContent = "Источник данных: ошибка загрузки";
  }
}

bindStaticEvents();
init();
