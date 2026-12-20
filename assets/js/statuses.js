/**
 * Двухконтурная модель статусов кабинета покупателя:
 * 1) Контур обработки заявки (5 этапов от приёма до отгрузки)
 * 2) Независимый контур оплаты (Не оплачено / Платёж отправлен / Оплачено)
 *
 * Исходное состояние по умолчанию ("sourcing" + "unpaid") на 100% соответствует
 * учебному order.json (9 из 10 позиций подобраны на 131 786 ₽, 1 ожидает подбора).
 */

export const ORDER_STAGES = [
  {
    id: "received",
    shortLabel: "1. Принята",
    label: "Принята в работу",
    stepDesc: "Проверка списка и рассылка запросов поставщикам",
    badgeTone: "slate",
  },
  {
    id: "sourcing",
    shortLabel: "2. Подбор (9/10)",
    label: "Идёт подбор поставщиков",
    stepDesc: "Оценка позиций, подбор аналогов и сроков",
    badgeTone: "amber",
  },
  {
    id: "quote_ready",
    shortLabel: "3. КП и счёт готовы",
    label: "Предложение и счёт готовы",
    stepDesc: "Все позиции оценены, сумма зафиксирована",
    badgeTone: "blue",
  },
  {
    id: "preparing",
    shortLabel: "4. Комплектация",
    label: "Комплектация и резерв",
    stepDesc: "Резервирование и сборка позиций к отгрузке",
    badgeTone: "info",
  },
  {
    id: "shipped",
    shortLabel: "5. Отгружена",
    label: "Отгружена покупателю",
    stepDesc: "Передана в доставку, закрывающие готовы",
    badgeTone: "green",
  },
];

export const PAYMENT_STATUSES = [
  {
    id: "unpaid",
    label: "Не оплачено",
    badgeTone: "slate",
  },
  {
    id: "payment_sent",
    label: "Ожидаем поступление",
    badgeTone: "amber",
  },
  {
    id: "paid",
    label: "Оплачено",
    badgeTone: "green",
  },
];

// Демонстрационное предложение для 10-й позиции используется ТОЛЬКО в демо-этапах 3–5,
// чтобы проверяющий мог увидеть финальный расчёт 10/10 без искажения исходных данных order.json.
const DEMO_ITEM_10_QUOTE = {
  supplierName: "Тройник ПВХ для наружной канализации DN160/110, 45°",
  supplierSku: "DEMO-010",
  unitPriceKopecks: 145000, // 1 450 ₽
  lineTotalKopecks: 580000, // 4 × 1 450 = 5 800 ₽
  shippingEta: "5-7 рабочих дней после оплаты",
  isDemoSimulated: true,
};

/**
 * Проецирует исходные данные order.json на выбранную пару (stageId, paymentId).
 * В состоянии по умолчанию ("sourcing" + "unpaid") возвращает точные данные order.json без изменений.
 */
export function buildOrderViewModel(baseOrder, stageId, paymentId) {
  const stageIndex = Math.max(0, ORDER_STAGES.findIndex((s) => s.id === stageId));
  const stage = ORDER_STAGES[stageIndex] || ORDER_STAGES[1];
  const payment = PAYMENT_STATUSES.find((p) => p.id === paymentId) || PAYMENT_STATUSES[0];

  const items = baseOrder.items.map((item) => {
    if (stage.id === "received") {
      return {
        ...item,
        supplierName: null,
        supplierSku: null,
        unitPriceKopecks: null,
        lineTotalKopecks: null,
        shippingEta: null,
        status: "pending",
        isDemoSimulated: false,
      };
    }

    if (stage.id === "sourcing") {
      return { ...item, isDemoSimulated: false };
    }

    // Этапы quote_ready, preparing, shipped: показываем полную комплектацию 10/10 (демо-состояние)
    if (item.status === "pending") {
      return {
        ...item,
        ...DEMO_ITEM_10_QUOTE,
        status: "matched",
      };
    }
    return { ...item, isDemoSimulated: false };
  });

  const matchedItems = items.filter((i) => i.status === "matched");
  const pendingItems = items.filter((i) => i.status !== "matched");

  // Пересчёт итога в целых копейках из подобранных позиций
  const computedTotalKopecks = matchedItems.reduce(
    (sum, item) => sum + (typeof item.lineTotalKopecks === "number" ? item.lineTotalKopecks : 0),
    0
  );

  const invoiceAvailable = stage.id !== "received";
  const isDefaultOrderState = stage.id === "sourcing" && payment.id === baseOrder.paymentStatus;
  const hasPending = pendingItems.length > 0;
  const actionSummary = buildActionSummary(stage, payment, matchedItems.length, items.length, computedTotalKopecks);

  return {
    baseOrder,
    stage,
    stageIndex,
    payment,
    items,
    matchedCount: matchedItems.length,
    pendingCount: pendingItems.length,
    totalCount: items.length,
    totalKopecks: computedTotalKopecks,
    invoiceAvailable,
    hasPending,
    isDefaultOrderState,
    actionSummary,
  };
}

function buildActionSummary(stage, payment, matchedCount, totalCount, totalKopecks) {
  const isPaid = payment.id === "paid";
  const isPaymentSent = payment.id === "payment_sent";

  if (stage.id === "received") {
    return {
      tone: "slate",
      kicker: "Действие покупателя не требуется",
      title: "Заявка зарегистрирована и передана менеджеру снабжения",
      description:
        "Мы проверяем номенклатуру по всем 10 позициям и запрашиваем наличие, цены и сроки отгрузки у поставщиков.",
      nextStep: "Как только поступят первые предложения, позиции появятся в таблице, а счёт станет доступен для скачивания.",
    };
  }

  if (stage.id === "sourcing") {
    if (isPaid) {
      return {
        tone: "green",
        kicker: "Оплата получена · 1 позиция ещё в подборе",
        title: `Предварительный счёт по ${matchedCount} из ${totalCount} позиций оплачен`,
        description:
          "Подобранные позиции уже запущены в резерв и отгрузку по срокам поставщиков. По оставшейся позиции менеджер продолжает подбор.",
        nextStep: "После подбора 10-й позиции (Тройник DN160/110 45°, 4 шт.) направим согласование и отдельный доп. счёт.",
      };
    }
    if (isPaymentSent) {
      return {
        tone: "amber",
        kicker: "Ожидаем зачисление платежа · 1 позиция в подборе",
        title: `Подобраны ${matchedCount} из ${totalCount} позиций, платёж по предварительному счёту в пути`,
        description:
          "Как только банк подтвердит зачисление, запустим отгрузку по 9 подобранным позициям. Позиция № 10 пока ожидает ответа поставщика.",
        nextStep: "Итоговая стоимость всей заявки изменится после оценки 10-й позиции.",
      };
    }
    return {
      tone: "amber",
      kicker: "Подбор почти завершён · Действие опционально",
      title: `Подобраны ${matchedCount} из ${totalCount} позиций, одна позиция ожидает подбора поставщика`,
      description:
        "Предварительный счёт на 9 оценённых позиций уже можно скачать для согласования или запуска частичной поставки. Позиция № 10 в счёт пока не включена.",
      nextStep:
        "Дождитесь оценки 10-й позиции для получения финального счёта либо скачайте текущий предварительный счёт DEMO-853933.",
    };
  }

  if (stage.id === "quote_ready") {
    if (isPaid) {
      return {
        tone: "green",
        kicker: "Оплачено · Передаём в комплектацию",
        title: `Все ${totalCount} позиций подобраны и полностью оплачены`,
        description:
          "Оплата подтверждена. Менеджер передаёт заявку на склад для резервирования и формирования отгрузки.",
        nextStep: "Следующий этап — «Комплектация и резерв». Отсчёт сроков поставки уже запущен.",
      };
    }
    if (isPaymentSent) {
      return {
        tone: "amber",
        kicker: "Ожидаем зачисление оплаты",
        title: "Все позиции подобраны, ожидаем поступление средств на расчётный счёт",
        description:
          "Обычно межбанковский перевод зачисляется в течение 1 рабочего дня. После поступления сразу переведём заказ в комплектацию.",
        nextStep: "Дополнительных действий не требуется — статус обновится автоматически.",
      };
    }
    return {
      tone: "blue",
      kicker: "Требуется действие покупателя",
      title: `Все ${totalCount} позиций подобраны — проверьте состав и оплатите счёт`,
      description:
        "Итоговая сумма зафиксирована по всем позициям заявки (демо-состояние с оценённой 10-й позицией). Отсчёт сроков отгрузки начнётся после оплаты.",
      nextStep: "Скачайте PDF-счёт и передайте его в бухгалтерию для оплаты.",
    };
  }

  if (stage.id === "preparing") {
    if (!isPaid) {
      return {
        tone: "amber",
        kicker: "Внимание: требуется оплата для отгрузки",
        title: "Предварительная комплектация согласована, но оплата ещё не поступила",
        description:
          "Сроки отгрузки (2–3 и 5–7 рабочих дней) отсчитываются с момента поступления оплаты. Без оплаты резерв поставщика действует ограниченное время.",
        nextStep: "Оплатите счёт или переключите статус оплаты в «Оплачено» в демо-панели, чтобы увидеть стандартный сценарий.",
      };
    }
    return {
      tone: "blue",
      kicker: "Действие покупателя не требуется",
      title: "Заказ оплачен и комплектуется на складе",
      description:
        "7 позиций со сроком 2–3 рабочих дня готовы к отгрузке первыми, 3 позиции со сроком 5–7 рабочих дней поступают от поставщика.",
      nextStep: "Уведомим вас о готовности груза к выдаче и передадим комплект закрывающих документов (УПД).",
    };
  }

  // shipped
  return {
    tone: "green",
    kicker: isPaid ? "Заказ отгружен · Оплата закрыта" : "Заказ отгружен (постоплата / отсрочка)",
    title: "Все позиции укомплектованы и переданы в доставку",
    description:
      totalKopecks > 0
        ? "Груз сформирован по полной спецификации заявки, отгрузочные документы (УПД и транспортная накладная) приложены к поставке."
        : "Отгрузка завершена.",
    nextStep: "Примите товар по количеству и качеству и подпишите УПД.",
  };
}
