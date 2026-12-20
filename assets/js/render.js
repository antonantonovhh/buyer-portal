import { ORDER_STAGES, PAYMENT_STATUSES } from "./statuses.js";
import {
  escapeHtml,
  formatMoneyFromKopecks,
  parseEtaShort,
  pluralize,
  pluralizePositions,
} from "./formatters.js";

/**
 * Рендерит верхнюю демо-панель переключения состояний.
 */
export function renderDemoControls(stageId, paymentId, onStageChange, onPaymentChange) {
  const stageContainer = document.getElementById("demo-stage-controls");
  const paymentContainer = document.getElementById("demo-payment-controls");

  stageContainer.innerHTML = ORDER_STAGES.map(
    (s) => `
      <button type="button" class="demo-pill ${s.id === stageId ? "is-active" : ""}" data-stage="${escapeHtml(s.id)}">
        ${escapeHtml(s.shortLabel)}
      </button>
    `
  ).join("");

  paymentContainer.innerHTML = PAYMENT_STATUSES.map(
    (p) => `
      <button type="button" class="demo-pill demo-pill--pay ${p.id === paymentId ? "is-active" : ""}" data-payment="${escapeHtml(p.id)}">
        ${escapeHtml(p.label)}
      </button>
    `
  ).join("");

  stageContainer.querySelectorAll("[data-stage]").forEach((btn) => {
    btn.addEventListener("click", () => onStageChange(btn.dataset.stage));
  });
  paymentContainer.querySelectorAll("[data-payment]").forEach((btn) => {
    btn.addEventListener("click", () => onPaymentChange(btn.dataset.payment));
  });
}

/**
 * Рендерит шапку заявки, статусы, баннер действия и степпер этапов.
 */
export function renderOrderHero(vm) {
  const { baseOrder, stage, stageIndex, payment, matchedCount, totalCount, actionSummary } = vm;

  document.title = `Заявка № ${baseOrder.number} — Кабинет покупателя`;
  document.getElementById("order-title").textContent = `Заявка № ${baseOrder.number}`;
  document.getElementById("hero-buyer-line").textContent =
    `${baseOrder.payer.name} · ИНН ${baseOrder.payer.inn} / КПП ${baseOrder.payer.kpp}`;

  const stageBadge = document.getElementById("hero-stage-badge");
  stageBadge.className = `badge badge--${stage.badgeTone}`;
  stageBadge.textContent =
    stage.id === "sourcing"
      ? `${stage.label} (${matchedCount}/${totalCount})`
      : stage.label;

  const payBadge = document.getElementById("hero-payment-badge");
  payBadge.className = `badge badge--${payment.badgeTone}`;
  payBadge.textContent = payment.label;

  const banner = document.getElementById("action-banner");
  banner.className = `action-banner action-banner--${actionSummary.tone}`;
  banner.innerHTML = `
    <div class="action-banner__body">
      <div class="action-banner__kicker">${escapeHtml(actionSummary.kicker)}</div>
      <h2 class="action-banner__title">${escapeHtml(actionSummary.title)}</h2>
      <p class="action-banner__desc">${escapeHtml(actionSummary.description)}</p>
      <div class="action-banner__next"><strong>Что дальше:</strong> ${escapeHtml(actionSummary.nextStep)}</div>
    </div>
  `;

  document.getElementById("stepper-progress-text").textContent =
    `Этап ${stageIndex + 1} из ${ORDER_STAGES.length} · Подобрано ${matchedCount} из ${totalCount}`;

  const stepper = document.getElementById("status-stepper");
  stepper.innerHTML = ORDER_STAGES.map((step, idx) => {
    const stateClass =
      idx < stageIndex
        ? "step--done"
        : idx === stageIndex
          ? "step--current"
          : "step--upcoming";
    const marker = idx < stageIndex ? "✓" : String(idx + 1);
    const subText =
      step.id === "sourcing" && stage.id === "sourcing"
        ? `Подобрано ${matchedCount} из ${totalCount}, 1 позиция в работе`
        : step.stepDesc;

    return `
      <li class="step ${stateClass}" aria-current="${idx === stageIndex ? "step" : "false"}">
        <div class="step__head">
          <span class="step__num" aria-hidden="true">${marker}</span>
          <span class="step__label">${escapeHtml(step.label)}</span>
        </div>
        <span class="step__sub">${escapeHtml(subText)}</span>
      </li>
    `;
  }).join("");
}

/**
 * Рендерит карточку итога, сроков поставки и PDF-счёта + карточку реквизитов.
 */
export function renderSummaryAndPayer(vm, invoiceUrls) {
  const {
    baseOrder,
    stage,
    payment,
    items,
    matchedCount,
    pendingCount,
    totalCount,
    totalKopecks,
    invoiceAvailable,
    hasPending,
  } = vm;

  // Чип в заголовке карточки счёта
  const statusChip = document.getElementById("invoice-status-chip");
  if (!invoiceAvailable) {
    statusChip.className = "chip";
    statusChip.textContent = "Счёт ещё формируется";
  } else if (hasPending) {
    statusChip.className = "chip chip--amber";
    statusChip.textContent = `По ${matchedCount} из ${totalCount} позиций`;
  } else if (payment.id === "paid") {
    statusChip.className = "chip chip--green";
    statusChip.textContent = "Счёт оплачен (10 из 10)";
  } else {
    statusChip.className = "chip chip--blue";
    statusChip.textContent = `Финальный расчёт (${totalCount} из ${totalCount})`;
  }

  // Итоговая сумма
  const totalLabel = document.getElementById("total-label");
  const totalAmount = document.getElementById("total-amount");
  if (!invoiceAvailable) {
    totalLabel.textContent = "Сумма заявки рассчитывается";
    totalAmount.textContent = "Ожидает оценки";
  } else if (hasPending) {
    totalLabel.textContent = `Предварительный итог по ${matchedCount} оценённым позициям`;
    totalAmount.textContent = formatMoneyFromKopecks(totalKopecks);
  } else {
    totalLabel.textContent = `Итого по всем ${totalCount} позициям (демо-расчёт)`;
    totalAmount.textContent = formatMoneyFromKopecks(totalKopecks);
  }

  // Пояснение об изменении итога
  const caveat = document.getElementById("total-caveat");
  if (!invoiceAvailable) {
    caveat.className = "callout callout--slate";
    caveat.innerHTML =
      "Позиции находятся на первичном подборе. Сумма появится, как только менеджер получит цены от поставщиков.";
  } else if (hasPending) {
    const pendingList = items
      .filter((i) => i.status !== "matched")
      .map((i) => `«${escapeHtml(i.clientName)}» (${i.quantity} ${escapeHtml(i.unit)})`)
      .join(", ");
    caveat.className = "callout callout--amber";
    caveat.innerHTML =
      `<strong>Итог может увеличиться:</strong> ${pluralizePositions(pendingCount)} ещё на подборе (${pendingList}) и <strong>не включена</strong> в сумму ${formatMoneyFromKopecks(totalKopecks)} и текущий счёт. Отсутствие цены означает ожидание предложения, а не бесплатный товар.`;
  } else {
    caveat.className = "callout callout--green";
    caveat.innerHTML =
      `<strong>Все ${totalCount} позиций оценены</strong> (включая демонстрационную оценку 10-й позиции на 5 800 ₽ поверх базовых 131 786 ₽). Приложенный PDF-файл остаётся исходным учебным счётом на 9 позиций из материалов задания.`;
  }

  // Сводка по срокам отгрузки
  const shippingSummary = document.getElementById("shipping-summary");
  const etaGroups = new Map();
  items.forEach((item) => {
    if (item.status === "matched" && item.shippingEta) {
      const parsed = parseEtaShort(item.shippingEta);
      const key = parsed.short;
      etaGroups.set(key, (etaGroups.get(key) || 0) + 1);
    }
  });

  if (etaGroups.size === 0) {
    shippingSummary.innerHTML =
      `<span class="eta-pill">Сроки отгрузки будут указаны после подбора поставщиков</span>`;
  } else {
    const pills = Array.from(etaGroups.entries())
      .map(([eta, cnt]) => `<span class="eta-pill">${escapeHtml(eta)}: <strong>${cnt} поз.</strong></span>`)
      .join("");
    const suffix =
      stage.id === "shipped"
        ? "Все позиции отгружены"
        : payment.id === "paid"
          ? "Отсчёт сроков запущен после оплаты"
          : "Сроки отсчитываются после поступления оплаты";
    shippingSummary.innerHTML = `<span>Сроки отгрузки:</span> ${pills} <span>· ${escapeHtml(suffix)}</span>`;
  }

  // Блок PDF-счёта
  const invNumber = (baseOrder.invoice && baseOrder.invoice.number) || `DEMO-${baseOrder.number}`;
  document.getElementById("invoice-number-label").textContent = `Счёт № ${invNumber}`;
  document.getElementById("invoice-note-label").textContent = !invoiceAvailable
    ? "Станет доступен после подбора первых позиций"
    : hasPending
      ? `PDF-счёт на 9 подобранных позиций (${formatMoneyFromKopecks(baseOrder.totalKopecks)}) · учебный документ`
      : `Учебный PDF-счёт (${baseOrder.invoice.filename}) · в проде здесь перевыпускается финальный счёт на 10 позиций`;

  const downloadBtn = document.getElementById("download-invoice-btn");
  const previewBtn = document.getElementById("preview-invoice-btn");
  const downloadText = document.getElementById("download-invoice-text");

  downloadBtn.href = invoiceUrls.invoiceDownloadUrl;
  downloadBtn.setAttribute("download", baseOrder.invoice.filename || "invoice-demo.pdf");
  previewBtn.href = invoiceUrls.invoicePreviewUrl;

  if (!invoiceAvailable) {
    downloadBtn.classList.add("is-disabled");
    downloadBtn.setAttribute("aria-disabled", "true");
    previewBtn.classList.add("is-disabled");
    previewBtn.setAttribute("aria-disabled", "true");
    downloadText.textContent = "Счёт формируется";
  } else {
    downloadBtn.classList.remove("is-disabled");
    downloadBtn.removeAttribute("aria-disabled");
    previewBtn.classList.remove("is-disabled");
    previewBtn.removeAttribute("aria-disabled");
    downloadText.textContent = hasPending ? "Скачать счёт PDF (9 поз.)" : "Скачать счёт PDF";
  }

  // Реквизиты покупателя
  const payer = baseOrder.payer;
  document.getElementById("payer-details").innerHTML = `
    <div class="kv-row"><dt>Организация</dt><dd><strong>${escapeHtml(payer.name)}</strong></dd></div>
    <div class="kv-row"><dt>ИНН / КПП</dt><dd>${escapeHtml(payer.inn)} / ${escapeHtml(payer.kpp)}</dd></div>
    <div class="kv-row"><dt>Адрес</dt><dd>${escapeHtml(payer.address)}</dd></div>
    <div class="kv-row"><dt>Email</dt><dd><a href="mailto:${escapeHtml(payer.email)}" class="link-btn">${escapeHtml(payer.email)}</a></dd></div>
  `;
  document.getElementById("payer-fictional-note").textContent =
    payer.note || "Вымышленные учебные реквизиты. Не для реальных платежей.";
}

/**
 * Рендерит таблицу позиций (десктоп) и карточки позиций (мобилка) с учётом фильтров и поиска.
 */
export function renderItems(vm, filterMode, searchQuery) {
  const { items, matchedCount, pendingCount, totalCount, totalKopecks, stage, payment } = vm;

  document.getElementById("count-all").textContent = String(totalCount);
  document.getElementById("count-matched").textContent = String(matchedCount);
  document.getElementById("count-pending").textContent = String(pendingCount);

  document.getElementById("items-subtitle").textContent =
    pendingCount > 0
      ? `Подобрано ${matchedCount} из ${totalCount} позиций · ${pluralizePositions(pendingCount)} ожидает ответа поставщика`
      : `Все ${totalCount} из ${totalCount} позиций подобраны и оценены`;

  // Обновление активного таба фильтра
  document.querySelectorAll("#items-filter-tabs .filter-tab").forEach((tab) => {
    const active = tab.dataset.filter === filterMode;
    tab.classList.toggle("is-active", active);
    tab.setAttribute("aria-selected", active ? "true" : "false");
  });

  const q = searchQuery.trim().toLowerCase();
  const filtered = items.filter((item) => {
    if (filterMode === "matched" && item.status !== "matched") return false;
    if (filterMode === "pending" && item.status === "matched") return false;
    if (!q) return true;
    const haystack = [
      item.clientName,
      item.supplierName,
      item.supplierSku,
      String(item.id),
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return haystack.includes(q);
  });

  const tbody = document.getElementById("items-table-body");
  const mobileList = document.getElementById("items-mobile-list");
  const emptyState = document.getElementById("items-empty");

  if (filtered.length === 0) {
    tbody.innerHTML = "";
    mobileList.innerHTML = "";
    emptyState.hidden = false;
  } else {
    emptyState.hidden = true;
    tbody.innerHTML = filtered.map((item) => renderTableRow(item, stage, payment)).join("");
    mobileList.innerHTML = filtered.map((item) => renderMobileCard(item, stage, payment)).join("");
  }

  // Подвал таблицы с итогом
  const footer = document.getElementById("items-footer");
  let footerNote;
  if (matchedCount === 0) {
    footerNote =
      "Все позиции находятся на первичном подборе у поставщиков — расчёт появится после поступления первых предложений.";
  } else if (pendingCount > 0) {
    const pricedWord = `${matchedCount} ${pluralize(matchedCount, "оценённая позиция", "оценённые позиции", "оценённых позиций")}`;
    footerNote = `В итоговую сумму включены только ${pricedWord}. Неоценённые позиции выделены отдельно и не считаются бесплатными.`;
  } else {
    footerNote = `Сумма рассчитана по всем ${totalCount} позициям заявки (в целых копейках, без ошибок округления).`;
  }

  footer.innerHTML = `
    <div class="items-footer__note">${escapeHtml(footerNote)}</div>
    <div class="items-footer__total">
      <div class="items-footer__total-label">${pendingCount > 0 ? `Предварительный итог (${matchedCount} из ${totalCount} поз.)` : `Итого по заявке (${totalCount} поз.)`}</div>
      <div class="items-footer__total-val">${matchedCount > 0 ? formatMoneyFromKopecks(totalKopecks) : "Ожидает оценки"}</div>
    </div>
  `;
}

function buildEtaBlock(item, stage, payment) {
  if (item.status !== "matched") {
    return `<span class="eta-badge eta-badge--pending"><strong>Уточняется</strong><span class="eta-badge__sub">после подбора</span></span>`;
  }
  if (stage.id === "shipped") {
    return `<span class="eta-badge eta-badge--done"><strong>Отгружено</strong><span class="eta-badge__sub">в доставке / выдано</span></span>`;
  }
  const eta = parseEtaShort(item.shippingEta);
  const sub =
    payment.id === "paid"
      ? stage.id === "preparing"
        ? "в комплектации"
        : "отсчёт запущен"
      : eta.sub;
  return `<span class="eta-badge eta-badge--${eta.tone}"><strong>${escapeHtml(eta.short)}</strong>${sub ? `<span class="eta-badge__sub">${escapeHtml(sub)}</span>` : ""}</span>`;
}

function renderSupplierSubBlock(item) {
  if (item.status !== "matched") {
    return `
      <div class="item-supplier item-supplier--pending">
        <span class="item-supplier__arrow" aria-hidden="true">⏳</span>
        <div class="item-supplier__body">
          <span class="pending-title">Ожидает подбора поставщика</span>
          <span class="pending-note">Менеджер запрашивает наличие и актуальную цену — позиция пока не включена в счёт</span>
        </div>
      </div>
    `;
  }

  return `
    <div class="item-supplier ${item.isDemoSimulated ? "item-supplier--demo" : ""}">
      <span class="item-supplier__arrow" aria-hidden="true">↳</span>
      <div class="item-supplier__body">
        <span class="item-supplier__name">${escapeHtml(item.supplierName)}</span>
        <div class="item-supplier__meta">
          ${item.supplierSku ? `<span class="sku-tag">Арт. ${escapeHtml(item.supplierSku)}</span>` : ""}
          ${item.isDemoSimulated ? `<span class="demo-item-tag">демо-оценка этапа</span>` : ""}
        </div>
      </div>
    </div>
  `;
}

function renderTableRow(item, stage, payment) {
  const isPending = item.status !== "matched";
  return `
    <tr class="${isPending ? "row--pending" : ""}">
      <td class="col-num">${item.id}</td>
      <td class="col-name">
        <div class="item-pair">
          <div class="item-client">
            <span class="item-role-label">Ваш запрос</span>
            <span class="item-client__name">${escapeHtml(item.clientName)}</span>
          </div>
          ${renderSupplierSubBlock(item)}
        </div>
      </td>
      <td class="col-qty"><strong>${item.quantity}</strong> ${escapeHtml(item.unit)}</td>
      <td class="col-price">
        ${isPending ? `<span class="pending-value">Ожидает расчёта</span>` : `<span class="price-main">${formatMoneyFromKopecks(item.unitPriceKopecks)}</span>`}
      </td>
      <td class="col-total">
        ${isPending ? `<span class="pending-value">Будет уточнена</span>` : `<span class="total-main">${formatMoneyFromKopecks(item.lineTotalKopecks)}</span>`}
      </td>
      <td class="col-eta">${buildEtaBlock(item, stage, payment)}</td>
    </tr>
  `;
}

function renderMobileCard(item, stage, payment) {
  const isPending = item.status !== "matched";
  const statusPill = isPending
    ? `<span class="chip chip--amber">Ожидает подбора</span>`
    : `<span class="chip chip--green">Подобрано</span>`;

  return `
    <article class="m-card ${isPending ? "m-card--pending" : ""}">
      <div class="m-card__top">
        <span class="m-card__index">Позиция № ${item.id}</span>
        ${statusPill}
      </div>

      <div class="item-pair">
        <div class="item-client">
          <span class="item-role-label">Ваш запрос</span>
          <span class="item-client__name">${escapeHtml(item.clientName)}</span>
        </div>
        ${renderSupplierSubBlock(item)}
      </div>

      <div class="m-card__metrics">
        <div class="m-metric">
          <span class="m-metric__label">Кол-во</span>
          <span class="m-metric__val">${item.quantity} ${escapeHtml(item.unit)}</span>
        </div>
        <div class="m-metric">
          <span class="m-metric__label">Цена за ед.</span>
          <span class="m-metric__val ${isPending ? "m-metric__val--pending" : ""}">
            ${isPending ? "Расчёт…" : formatMoneyFromKopecks(item.unitPriceKopecks)}
          </span>
        </div>
        <div class="m-metric">
          <span class="m-metric__label">Сумма</span>
          <span class="m-metric__val ${isPending ? "m-metric__val--pending" : ""}">
            ${isPending ? "Уточняется" : formatMoneyFromKopecks(item.lineTotalKopecks)}
          </span>
        </div>
      </div>

      <div class="m-card__eta">
        <span>Срок отгрузки:</span>
        ${buildEtaBlock(item, stage, payment)}
      </div>
    </article>
  `;
}

export function renderMessages(messages) {
  const listEl = document.getElementById("messages-list");
  const clearBtn = document.getElementById("clear-messages-btn");
  if (!listEl) return;

  if (!messages || messages.length === 0) {
    clearBtn.hidden = true;
    listEl.innerHTML = `<div class="messages-empty">Обращений по заявке пока нет.</div>`;
    return;
  }

  clearBtn.hidden = false;
  listEl.innerHTML = messages
    .map((m) => {
      const isPay = m.kind === "payment_notice";
      const tag = isPay ? "Уведомление об оплате" : "Вопрос менеджеру";
      let timeStr = "";
      try {
        timeStr = new Intl.DateTimeFormat("ru-RU", {
          day: "2-digit",
          month: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
        }).format(new Date(m.createdAt));
      } catch {
        timeStr = m.createdAt || "";
      }
      return `
        <div class="msg-item ${isPay ? "msg-item--payment" : ""}">
          <div class="msg-item__head">
            <span class="msg-item__tag">${escapeHtml(tag)}</span>
            <span class="msg-item__time">${escapeHtml(timeStr)}</span>
          </div>
          <div class="msg-item__text">${escapeHtml(m.text)}</div>
        </div>
      `;
    })
    .join("");
}
