const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const assert = require("node:assert/strict");

const root = path.resolve(__dirname, "..");
const chromePath = process.env.CHROME_PATH || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const userDataDir = path.join(root, "tmp", `chrome-cover-browser-tests-${Date.now()}`);
const appUrl = `file:///${path.join(root, "Web", "index.html").replaceAll("\\", "/")}`;

fs.mkdirSync(userDataDir, { recursive: true });

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForJson(url, timeoutMs = 10000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(url);
      if (response.ok) return response.json();
    } catch (_) {
      await sleep(150);
    }
  }
  throw new Error(`Chrome DevTools did not start: ${url}`);
}

async function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  const pending = new Map();
  let id = 0;
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", reject, { once: true });
  });
  ws.addEventListener("message", (event) => {
    const msg = JSON.parse(event.data);
    if (!msg.id || !pending.has(msg.id)) return;
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(msg.error.message));
    else resolve(msg.result);
  });
  return {
    command(method, params = {}) {
      const callId = ++id;
      ws.send(JSON.stringify({ id: callId, method, params }));
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { pending.delete(callId); reject(new Error("Browser command timed out: " + method)); }, 30000);
        pending.set(callId, {
          resolve: (value) => { clearTimeout(timer); resolve(value); },
          reject: (error) => { clearTimeout(timer); reject(error); },
        });
      });
    },
    close() {
      ws.close();
    },
  };
}

async function waitForApp(cdp) {
  let last = null;
  for (let i = 0; i < 150; i += 1) {
    const result = await cdp.command("Runtime.evaluate", {
      expression: `({
        ready: document.readyState,
        href: location.href,
        hasReports: !!window.LINE_ENERGY_REPORTS,
        title: document.title,
        body: document.body ? document.body.innerText.slice(0, 160) : ""
      })`,
      returnByValue: true,
    });
    last = result.result.value;
    if (last.ready === "complete" && last.hasReports) return;
    await sleep(100);
  }
  throw new Error(`Application did not become ready: ${JSON.stringify(last)}`);
}

async function evaluate(cdp, expression) {
  const result = await cdp.command("Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  return result.result.value;
}

const browserExpression = `
(() => {
  const reports = window.LINE_ENERGY_REPORTS;
  const f = reports.formatters;
  const fakePanel = { brand: "Jinko", model: "JKM575", power_stc_w: 575 };
  const fakeHybrid = { brand: "Deye", model: "SUN-8K", series: "Hybrid", nominal_ac_power_w: 8000 };
  const fakeBattery = { brand: "Pylontech", model: "US5000", nominal_energy_kwh: 4.8, dod_pct: 90 };
  const baseState = {
    rows: {},
    selectedPanel: fakePanel,
    selectedInverter: fakeHybrid,
    selectedBattery: fakeBattery,
    batteryQuantity: 2,
    panelQuantity: 16,
    annualConsumption: 12000,
    tariffValues: { retail: 8.5, export: 3.5 },
    standard: { kwp: 9.2, annual: 10752 },
    estimate: [
      { section: "Материал", qty: 1, unitPrice: 900000 },
      { section: "Работа", qty: 1, unitPrice: 150000 },
      { section: "Доставка и разгрузка", qty: 1, unitPrice: 44120 },
    ],
    validationStatus: "PASS",
    validationMessages: [],
  };
  const makeHtml = (patch) => reports.coverMarkup({ ...baseState, ...patch }, new Date("2026-07-20T12:00:00"));
  const textFromHtml = (html) => {
    const node = document.createElement("div");
    node.innerHTML = html;
    return node.innerText;
  };
  const fullVm = reports.buildCommercialCoverViewModel(baseState, new Date("2026-07-20T12:00:00"));
  const noBatteryHtml = makeHtml({ selectedBattery: { model: "Без АКБ", nominal_energy_kwh: 0 }, batteryQuantity: 0 });
  const warningText = textFromHtml(makeHtml({ validationStatus: "WARNING" }));
  const errorText = textFromHtml(makeHtml({ validationStatus: "ERROR" }));
  const unknownText = textFromHtml(makeHtml({ validationStatus: "UNKNOWN" }));
  const missingHtml = makeHtml({ standard: { kwp: 0, annual: 0 }, selectedInverter: { series: "Grid", nominal_ac_power_w: 0 } });
  const imageHtml = reports.coverMarkup({ ...baseState }, new Date("2026-07-20T12:00:00"));
  const defaultMode = reports.selectedReportMode();
  document.getElementById("reportModeEngineering").checked = true;
  document.getElementById("reportModeEngineering").dispatchEvent(new Event("change", { bubbles: true }));
  const fullMode = reports.selectedReportMode();
  const commercialText = textFromHtml(reports.reportMarkup("commercial"));
  const fullText = textFromHtml(reports.reportMarkup("full"));
  return {
    formatters: {
      rub: f.formatCurrencyRub(1091720),
      energy: f.formatEnergyKwh(7429, "кВт·ч/год"),
      power: f.formatPowerKw(9.2, "кВтп"),
      percent: f.formatPercent(62),
      date: f.formatDateRu(new Date("2026-07-20T12:00:00")),
      proposal: f.formatProposalNumber(""),
    },
    vm: {
      companyName: fullVm.company.name,
      pv: fullVm.system.pvPowerKw,
      inverter: fullVm.system.inverterPowerKw,
      battery: fullVm.system.batteryEnergyKwh,
      total: fullVm.pricing.total,
      deliveryIncluded: fullVm.pricing.deliveryIncluded,
      status: fullVm.proposal.status,
    },
    conditional: {
      withBattery: textFromHtml(makeHtml({})).includes("Ёмкость АКБ"),
      noBattery: !textFromHtml(noBatteryHtml).includes("Ёмкость АКБ"),
      hasCoverImage: imageHtml.includes("projectCoverImage") && imageHtml.includes("cover-solar-house.png"),
      noClientLabel: !textFromHtml(makeHtml({})).includes("Клиент"),
      warning: warningText.includes("Требуется уточнение отдельных параметров"),
      error: errorText.includes("Конфигурация требует корректировки"),
      unknown: unknownText.includes("Параметры требуют подтверждения"),
      missing: textFromHtml(missingHtml).includes("Не рассчитано"),
      defaultReportMode: defaultMode === "commercial",
      fullReportMode: fullMode === "full",
      commercialHasNoEngineering: !commercialText.includes("Инженерное приложение"),
      fullHasEngineering: fullText.includes("Инженерное приложение"),
      noCommercialEconomy: !commercialText.includes("Годовая экономия") && !commercialText.includes("Ориентировочная годовая экономия"),
      educationalAppendixHidden: !commercialText.includes("Часто задаваемые вопросы") && !fullText.includes("Часто задаваемые вопросы"),
    },
    leaks: /Voc|Vmp|Isc|Imp|MPPT|datasheet|по чертежу|undefined|null|NaN/.test(textFromHtml(makeHtml({}))),
  };
})()
`;

const batteryCatalogExpression = `
(() => {
  const battery = document.getElementById("battery");
  const options = () => [...battery.options].map((entry) => entry.value);
  const activeModels = options();
  const defaultModel = battery.value;
  localStorage.setItem("lineEnergyProposalArchive", JSON.stringify([{
    id: "legacy-battery-proposal",
    number: "LE-LEGACY",
    controls: {
      battery: { value: "US5000" },
      batteryQty: { value: "2" },
      systemMode: { value: "backup" },
      inverter: { value: document.getElementById("inverter").value },
    },
    estimateState: { overrides: { inverter: { unitPrice: 111111 } } },
  }]));
  document.getElementById("archiveCloseBtn").click();
  document.getElementById("archiveToggleBtn").click();
  document.querySelector('[data-proposal-id="legacy-battery-proposal"][data-proposal-action="open"]').click();
  const archivedModel = battery.value;
  const archivedDisabled = battery.selectedOptions[0].disabled;
  const archivedEstimateQty = document.querySelector('#estimateTable input[data-row-id="battery"][data-field="qty"]').value;
  const report = document.createElement("div");
  report.innerHTML = window.LINE_ENERGY_REPORTS.reportMarkup("commercial");
  const archivedReport = report.textContent.includes("US5000") && report.textContent.includes("9,6 кВт·ч");
  const estimatePrice = () => document.querySelector('#estimateTable input[data-row-id="inverter"][data-field="unitPrice"]').value;
  const archivedPrice = estimatePrice();
  const inverter = document.getElementById("inverter");
  inverter.value = "SUN-6K-SG05LP1-EU-AM2-P";
  inverter.dispatchEvent(new Event("change", { bubbles: true }));
  const priceNotTransferred = estimatePrice() !== archivedPrice;
  battery.value = "QPW-ST314";
  battery.dispatchEvent(new Event("change", { bubbles: true }));
  const modelsAfterChange = options();
  document.getElementById("resetBtn").click();
  return { activeModels, defaultModel, archivedModel, archivedDisabled, archivedEstimateQty, archivedReport, archivedPrice, priceNotTransferred, modelsAfterChange };
})()
`;

const renamedBatteryExpression = `
(async () => {
  localStorage.setItem("lineEnergyProposalArchive", JSON.stringify([{
    id: "renamed-battery-proposal", number: "LE-RENAME",
    controls: {
      battery: { value: "51V 314 Ah ячейки EVE" },
      batteryQty: { value: "3" }, systemMode: { value: "backup" },
      inverter: { value: document.getElementById("inverter").value },
    },
    estimateState: { overrides: { battery: {
      unitPrice: 234567, equipmentModel: "51V 314 Ah ячейки EVE",
    } } },
  }]));
  document.getElementById("archiveCloseBtn").click();
  document.getElementById("archiveToggleBtn").click();
  document.querySelector('[data-proposal-id="renamed-battery-proposal"][data-proposal-action="open"]').click();
  const report = document.createElement("div");
  report.innerHTML = window.LINE_ENERGY_REPORTS.reportMarkup("commercial");
  const result = {
    selection: document.getElementById("battery").value === "51V 314 Ah ячейки RJEtech",
    quantity: document.querySelector('#estimateTable input[data-row-id="battery"][data-field="qty"]').value === "3",
    price: document.querySelector('#estimateTable input[data-row-id="battery"][data-field="unitPrice"]').value === "234567",
    report: report.textContent.includes("51V 314 Ah ячейки RJEtech") && !report.textContent.includes("ячейки EVE"),
    photo: report.innerHTML.includes("rjetech-51v-314ah.jpg"),
    specs: report.textContent.includes("48,0") || report.textContent.includes("48 кВт·ч"),
    batteryDescription: report.textContent.includes("RJEtech LFP314Ah-0.5P") && report.textContent.includes("паспорту готовой батареи"),
    compatibility: report.textContent.includes("инверторами разных производителей") &&
      report.textContent.includes("АКБ класса 48/51 В") &&
      document.getElementById("batterySpecsTable").textContent.includes("совместимость конкретной модели проверяется"),
    physicalPackData: report.textContent.includes("Масса одной АКБ") && report.textContent.includes("125 кг") &&
      report.textContent.includes("Габариты одной АКБ") && report.textContent.includes("44 × 27 × 84 см"),
    separateCellSpecs: document.getElementById("batterySpecsTable").textContent.includes("Ресурс ячейки (не готовой АКБ)") &&
      document.getElementById("batterySpecsTable").textContent.includes("8 000 циклов"),
  };
  const photo = document.getElementById("batteryPhoto");
  await photo.decode();
  result.photoDecoded = photo.naturalWidth === 1024 && photo.naturalHeight === 1280;
  document.getElementById("resetBtn").click();
  return result;
})()
`;

const embeddedArchiveExpression = `
(async () => {
  const frame = document.createElement("iframe");
  frame.style.cssText = "width:1200px;height:800px";
  const loaded = () => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Embedded calculator did not load")), 10000);
    frame.onload = () => { clearTimeout(timer); resolve(); };
  });
  let ready = loaded();
  frame.src = location.href;
  document.body.append(frame);
  await ready;
  let child = frame.contentWindow;
  const storage = localStorage;
  const previous = storage.getItem("lineEnergyProposalArchive");
  const result = {};
  try {
    storage.removeItem("lineEnergyProposalArchive");
    const byId = (id) => child.document.getElementById(id);
    const waitFor = async (condition) => {
      for (let i = 0; i < 100; i++) {
        if (condition()) return;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      throw new Error("Embedded archive action timed out: " + byId("exportStatus").textContent);
    };
    const change = (id, value) => {
      byId(id).value = value;
      byId(id).dispatchEvent(new child.Event("change", { bubbles: true }));
    };
    result.buttonsVisible = child.getComputedStyle(byId("saveProposalBtn")).display !== "none" &&
      child.getComputedStyle(byId("archiveToggleBtn")).display !== "none";
    const toolbarNodes = ["calculateBtn", "reportModeStandard", "reportModeEngineering", "printCompanyContacts", "saveProposalBtn", "archiveToggleBtn", "printBtn", "resetBtn"]
      .map((id) => byId(id).matches("input") ? byId(id).closest("label") : byId(id));
    const toolbarRects = toolbarNodes.map((node) => node.getBoundingClientRect());
    const tops = [...new Set(toolbarRects.map((rect) => Math.round(rect.top)))];
    result.twoToolbarRows = tops.length === 2 && tops.every((top) => toolbarRects.filter((rect) => Math.round(rect.top) === top).length === 4);
    result.equalToolbarButtons = toolbarRects.every((rect) => Math.abs(rect.height - 48) < 0.1 && Math.abs(rect.width - toolbarRects[0].width) < 0.5) &&
      toolbarNodes.every((node) => child.getComputedStyle(node).borderRadius === "6px");
    byId("archiveCloseBtn").click();
    result.hiddenArchiveState = byId("proposalArchivePanel").hidden && byId("archiveToggleBtn").textContent === "Показать архив КП" &&
      byId("archiveToggleBtn").getAttribute("aria-expanded") === "false";
    byId("archiveToggleBtn").click();
    await waitFor(() => !byId("archiveToggleBtn").disabled);
    result.archiveReopens = !byId("proposalArchivePanel").hidden && byId("archiveToggleBtn").textContent === "Скрыть архив КП" &&
      byId("archiveToggleBtn").getAttribute("aria-expanded") === "true";
    byId("archiveToggleBtn").click();
    result.mainArchiveToggleHides = byId("proposalArchivePanel").hidden && byId("archiveToggleBtn").textContent === "Показать архив КП";
    result.contactFieldsProtected = byId("objectAddress").disabled && byId("objectContact").disabled;
    change("systemMode", "backup");
    change("batteryQty", "3");
    change("monthlyConsumption", "1700");
    change("layoutRoofWidth", "12");
    const price = child.document.querySelector('#estimateTable input[data-row-id="battery"][data-field="unitPrice"]');
    price.value = "123456";
    price.dispatchEvent(new child.Event("change", { bubbles: true }));
    byId("printCompanyContacts").checked = false;
    byId("printCompanyContacts").dispatchEvent(new child.Event("change", { bubbles: true }));
    byId("saveProposalBtn").click();
    await waitFor(() => byId("exportStatus").textContent.startsWith("Сохранено КП"));
    let archive = JSON.parse(storage.getItem("lineEnergyProposalArchive"));
    const saved = archive[0];
    result.saved = archive.length === 1 && !!saved.number && !byId("proposalArchivePanel").hidden && byId("archiveToggleBtn").textContent === "Скрыть архив КП";
    result.contactValuesNotSaved = saved.controls.objectAddress.value === "" && saved.controls.objectContact.value === "";
    change("batteryQty", "1");
    change("monthlyConsumption", "2000");
    byId("saveProposalBtn").click();
    await waitFor(() => !byId("saveProposalBtn").disabled);
    archive = JSON.parse(storage.getItem("lineEnergyProposalArchive"));
    result.updatedWithoutDuplicate = archive.length === 1 && archive[0].number === saved.number && archive[0].controls.monthlyConsumption.value === "2000";
    ready = loaded();
    child.location.reload();
    await ready;
    child = frame.contentWindow;
    result.visibleAfterReload = !byId("proposalArchivePanel").hidden && byId("proposalArchiveTable").textContent.includes(saved.number) &&
      byId("archiveToggleBtn").textContent === "Скрыть архив КП";
    child.document.querySelector('[data-proposal-id="' + saved.id + '"][data-proposal-action="open"]').click();
    result.restored = byId("batteryQty").value === "1" && byId("monthlyConsumption").value === "2000" &&
      byId("layoutRoofWidth").value === "12" && !byId("printCompanyContacts").checked &&
      child.document.querySelector('#estimateTable input[data-row-id="battery"][data-field="unitPrice"]').value === "123456";
    child.document.querySelector('[data-proposal-id="' + saved.id + '"][data-proposal-action="copy"]').click();
    await waitFor(() => !byId("saveProposalBtn").disabled);
    archive = JSON.parse(storage.getItem("lineEnergyProposalArchive"));
    result.copied = archive.length === 2 && archive[0].number !== saved.number;
    let exported;
    child.URL.createObjectURL = (blob) => { exported = blob; return "blob:archive-test"; };
    child.URL.revokeObjectURL = () => {};
    const originalClick = child.HTMLAnchorElement.prototype.click;
    child.HTMLAnchorElement.prototype.click = function () {};
    byId("exportProposalsBtn").click();
    child.HTMLAnchorElement.prototype.click = originalClick;
    const payload = JSON.parse(await exported.text());
    result.exported = payload.proposals.length === 2 && payload.app === "Line-Energy Solar Designer";
    const file = new child.File([JSON.stringify(payload)], "archive.json", { type: "application/json" });
    const transfer = new child.DataTransfer();
    transfer.items.add(file);
    byId("proposalImportFile").files = transfer.files;
    byId("proposalImportFile").dispatchEvent(new child.Event("change", { bubbles: true }));
    await waitFor(() => byId("exportStatus").textContent.startsWith("Импортировано КП"));
    result.importedWithoutDuplicates = JSON.parse(storage.getItem("lineEnergyProposalArchive")).length === 2;
    child.confirm = () => true;
    child.document.querySelector('[data-proposal-id="' + saved.id + '"][data-proposal-action="delete"]').click();
    await waitFor(() => !byId("saveProposalBtn").disabled);
    result.deleted = JSON.parse(storage.getItem("lineEnergyProposalArchive")).length === 1;
    return result;
  } finally {
    if (previous === null) storage.removeItem("lineEnergyProposalArchive");
    else storage.setItem("lineEnergyProposalArchive", previous);
    frame.remove();
  }
})()
`;

const fchaoExpression = `
(async () => {
  const get = (id) => document.getElementById(id);
  const change = (id, value) => {
    get(id).value = value;
    get(id).dispatchEvent(new Event("change", { bubbles: true }));
  };
  get("resetBtn").click();
  change("inverterBrand", "FCHAO");
  change("inverterType", "hybrid");
  change("inverterPhase", "single-phase");
  change("inverter", "0918KHP-6.2KW-03A");
  for (const id of ["includeMicrogenerationBenefit", "hasBidirectionalMetering", "hasMicrogenerationConnection"]) {
    get(id).checked = true;
    get(id).dispatchEvent(new Event("change", { bubbles: true }));
  }
  await get("inverterPhoto").decode();
  const specs = get("inverterSpecsTable").textContent;
  const report = document.createElement("div");
  report.innerHTML = window.LINE_ENERGY_REPORTS.reportMarkup("commercial");
  const result = {
    selected: get("inverter").value === "0918KHP-6.2KW-03A" && [...get("inverter").options].some((option) => option.value === "0918KHP-6.2KW-HL"),
    photo: get("inverterPhoto").naturalWidth === 762 && get("inverterPhoto").getAttribute("src").includes("fchao-0918khp-6-2kw-03a.jpg"),
    noSideBreakers: specs.includes("Нет; стандартный корпус 03A") && specs.includes("без бокового блока автоматов"),
    sourceConflict: specs.includes("90 А") && specs.includes("100 А ±5 А") && specs.includes("45–450 В"),
    pdfLink: !!get("inverterSpecsTable").querySelector('a[href*="0918khp-6-2kw-03a.pdf"]'),
    unknownMpptCount: get("layoutMpptInfo").textContent.includes("Количество MPPT не подтверждено"),
    noExportRevenue: get("generationSurplusSummary").textContent.includes("не поддерживает отдачу энергии в сеть") &&
      !get("generationSurplusSummary").querySelector(".surplusAmount"),
    noExportPromise: !get("tariffEfficiencyBlock").textContent.includes("передача излишков в сеть") &&
      !get("tariffEfficiencyBlock").textContent.includes("примерно с 5,1 до 7"),
    report: report.textContent.includes("0918KHP-6.2KW-03A") && report.textContent.includes("без бокового блока автоматов") &&
      report.innerHTML.includes("fchao-0918khp-6-2kw-03a.jpg") && !report.textContent.includes("Продажа излишков"),
  };
  change("inverter", "0918KHP-6.2KW-HL");
  await get("inverterPhoto").decode();
  result.hlUnchanged = get("inverterPhoto").getAttribute("src").includes("fchao-0918khp-6-2kw-hl.jpg") &&
    get("layoutMpptInfo").textContent.includes("1 MPPT");
  get("resetBtn").click();
  return result;
})()
`;

const objectRuntimeExpression = `
(async () => {
  const get = (id) => document.getElementById(id);
  const change = (id, value) => {
    get(id).value = value;
    get(id).dispatchEvent(new Event("change", { bubbles: true }));
  };
  const check = (id, value) => {
    get(id).checked = value;
    get(id).dispatchEvent(new Event("change", { bubbles: true }));
  };
  const report = (mode = "commercial") => {
    const node = document.createElement("div");
    node.innerHTML = window.LINE_ENERGY_REPORTS.reportMarkup(mode);
    return node;
  };
  const runtime = () => report().querySelector('[data-report-section="batteryRuntime"]');
  const ui = () => get("backupRuntimeResult").textContent;
  get("resetBtn").click();
  change("systemMode", "backup");
  change("battery", "51V 314 Ah ячейки RJEtech");
  change("batteryQty", "1");
  change("generatorChargingEnabled", "false");
  change("backupAverageLoadKw", "2");
  const result = {
    manualWithoutGenerator: !get("backupAutonomyPanel").hidden && get("generatorChargingPanel").hidden &&
      get("houseAverageLoadW").value === "2000" && ui().includes("6,3 ч"),
    noApplianceTable: get("backupApplianceSection").hidden && !runtime().textContent.includes("Холодильник") &&
      !runtime().textContent.includes("Расчёт резервных электроприборов"),
    noDefaultHouseholdTables: !runtime().textContent.includes("Обычный режим дома") &&
      !runtime().textContent.includes("Сравнение вариантов аккумуляторной системы"),
    sameCoverRuntime: report().querySelector('[data-report-section="cover"]').textContent.includes("около 6,3 ч") &&
      report().querySelector('[data-report-section="cover"]').textContent.includes("Автономность объекта"),
  };
  check("printBackupComparison", true);
  result.comparisonPrint = runtime().textContent.includes("Сравнение вариантов аккумуляторной системы") &&
    runtime().textContent.includes("Время при нагрузке 2 кВт") && !runtime().textContent.includes("Экономичный режим");
  check("printBackupScenarios", true);
  result.scenarioPrint = runtime().textContent.includes("Типовые режимы нагрузки") && runtime().textContent.includes("Обычный режим дома");
  check("printBackupSummary", false);
  result.summaryIndependent = !runtime().textContent.includes("Расчёт по выбранной нагрузке объекта") &&
    runtime().textContent.includes("Сравнение вариантов аккумуляторной системы");
  check("printBackupComparison", false);
  check("printBackupScenarios", false);
  result.emptySectionOmitted = !runtime();
  check("printBackupAdvice", true);
  result.adviceIndependent = runtime().textContent.includes("Как увеличить время работы") &&
    !runtime().textContent.includes("Расчёт по выбранной нагрузке объекта");
  check("printBackupAdvice", false);
  check("printBackupSummary", true);
  change("backupLoadSource", "appliances");
  result.appliancesOptIn = !get("backupApplianceSection").hidden && runtime().textContent.includes("Холодильник");
  const applianceTime = ui();
  check("printBackupAppliances", false);
  result.appliancePrintOnly = !runtime().textContent.includes("Холодильник") && ui() === applianceTime;
  change("backupAverageLoadKw", "2");
  change("batteryQty", "2");
  result.quantityRuntime = ui().includes("12,6 ч");
  const quantity = document.querySelector('#estimateTable input[data-row-id="battery"][data-field="qty"]');
  quantity.value = "3";
  quantity.dispatchEvent(new Event("change", { bubbles: true }));
  result.estimateRuntime = get("batteryQty").value === "3" && ui().includes("18,9 ч");
  change("batteryQty", "1");
  result.quantityOverrideCleared = ui().includes("6,3 ч");
  change("backupAverageLoadKw", "9");
  result.overload = ui().includes("превышает номинальную мощность") && runtime().textContent.includes("Не определено") &&
    report().querySelector('[data-report-section="cover"]').textContent.includes("Рассчитывается индивидуально");
  change("backupAverageLoadKw", "0");
  result.zeroInvalid = ui().includes("Укажите положительную") && runtime().textContent.includes("Не определено");
  change("backupAverageLoadKw", "");
  result.blankInvalid = get("houseAverageLoadW").value === "" && ui().includes("Укажите положительную");
  change("backupDailyConsumptionKwh", "48");
  result.dailyInput = get("backupLoadSource").value === "daily" && get("dailyBackupKwh").value === "48" &&
    ui().includes("6,3 ч") && !runtime().textContent.includes("Холодильник");
  change("backupAverageLoadKw", "2");
  change("batteryComparisonDod", "80");
  change("batteryComparisonEfficiency", "90");
  change("batteryComparisonReserve", "100");
  result.lossSettings = ui().includes("5,8 ч") && runtime().textContent.includes("5,8 ч");
  change("batteryComparisonDod", "90");
  change("batteryComparisonEfficiency", "92");
  change("batteryComparisonReserve", "95");
  check("printBackupComparison", true);
  check("printReport_generatorCharging", false);
  get("saveProposalBtn").click();
  await new Promise((resolve) => setTimeout(resolve, 100));
  const saved = JSON.parse(localStorage.getItem("lineEnergyProposalArchive")).find((row) =>
    row.controls?.backupAverageLoadKw?.value === "2" && row.controls?.printBackupComparison?.checked);
  change("backupAverageLoadKw", "5");
  check("printBackupComparison", false);
  check("printBackupSummary", false);
  document.querySelector('[data-proposal-id="' + saved.id + '"][data-proposal-action="open"]').click();
  result.archivePrintSettings = get("backupAverageLoadKw").value === "2" && get("printBackupSummary").checked &&
    get("printBackupComparison").checked && !get("printBackupScenarios").checked && !get("printBackupAppliances").checked &&
    !get("printReport_generatorCharging").checked && ui().includes("6,3 ч");
  check("printReport_batteryRuntime", false);
  result.masterPrint = !runtime() && !report("full").querySelector('[data-report-section="batteryRuntime"]');
  check("printReport_generatorCharging", true);
  get("resetBtn").click();
  return result;
})()
`;

const proposalTermsExpression = `
(async () => {
  const get = (id) => document.getElementById(id);
  const change = (id, value) => {
    get(id).value = value;
    get(id).dispatchEvent(new Event("change", { bubbles: true }));
  };
  const report = () => {
    const node = document.createElement("div");
    node.innerHTML = window.LINE_ENERGY_REPORTS.reportMarkup("commercial");
    return node;
  };
  const terms = () => report().querySelector('[data-report-section="termsWarranty"]');
  get("resetBtn").click();
  change("systemMode", "backup");
  const result = { defaults: get("termsPayment").value.includes("50%") && get("termsIncludedWorks").value.includes("резервных линий") };
  const custom = {
    termsDeliveryTime: "Поставка: 20 рабочих дней после аванса.",
    termsInstallationTime: "Монтаж: 7 рабочих дней после допуска на объект.",
    termsPayment: "Предоплата 150 000 ₽ при подписании.\\nОстаток после поставки. Монтаж оплачивается после приёмки.",
    termsEquipmentWarranty: "Гарантия по договору поставки № 18.",
    termsInstallationWarranty: "24 месяца на монтаж.",
    termsIncludedWorks: "Монтаж резервного питания стоматологии.\\nПодключение согласованных линий.",
    termsExcludedWorks: "Реконструкция щита и строительные работы.",
    termsSurvey: "Стоимость подтверждена после осмотра объекта 30.12.2026.",
  };
  for (const [id, value] of Object.entries(custom)) change(id, value);
  change("proposalIssueDate", "2026-12-30");
  change("proposalValidityDays", "10");
  result.allEditable = Object.values(custom).every((text) => text.split("\\n").every((line) => terms().textContent.includes(line)));
  result.validitySynced = get("proposalValidUntil").value === "2027-01-09" && terms().textContent.includes("10 дней") &&
    (report().querySelector('[data-report-section="cover"]').textContent.match(/09.01.2027/g) || []).length === 2;
  result.footerSynced = report().querySelector(".commercialCoverFooter").textContent.includes(custom.termsSurvey);
  change("systemMode", "hybrid");
  change("systemMode", "backup");
  result.customSurvivesMode = Object.entries(custom).every(([id, value]) => get(id).value === value);
  change("termsExcludedWorks", "");
  change("termsSurvey", "");
  result.emptyOmitted = !terms().textContent.includes("Не включено") && !terms().textContent.includes("Осмотр объекта") &&
    !report().querySelector(".commercialCoverFooter").textContent.includes("Финальная стоимость подтверждается");
  change("termsSurvey", custom.termsSurvey);
  change("termsPayment", '<img src=x onerror="window.termsInjected=true">');
  result.safeText = !terms().querySelector("img") && terms().innerHTML.includes("&lt;img") && !window.termsInjected;
  change("termsPayment", custom.termsPayment);
  change("proposalValidityDays", "0");
  result.invalidPeriod = get("proposalValidUntil").value === "" && !get("proposalTermsStatus").hidden &&
    report().querySelector('[data-report-section="cover"]').textContent.includes("Уточняется") && !report().textContent.includes("1970");
  change("proposalValidityDays", "10");
  change("proposalIssueDate", "");
  result.invalidDate = get("proposalValidUntil").value === "" && !get("proposalTermsStatus").hidden;
  change("proposalIssueDate", "2026-12-30");
  get("saveProposalBtn").click();
  await new Promise((resolve) => setTimeout(resolve, 100));
  const saved = JSON.parse(localStorage.getItem("lineEnergyProposalArchive")).find((row) => row.controls?.termsPayment?.value === custom.termsPayment);
  result.snapshotHasTerms = saved.controls.termsPayment.type === "textarea" && saved.controls.proposalValidityDays.value === "10";
  for (const id of Object.keys(custom)) change(id, "Другие условия");
  change("proposalIssueDate", "2027-02-01");
  change("proposalValidityDays", "3");
  document.querySelector('[data-proposal-id="' + saved.id + '"][data-proposal-action="open"]').click();
  result.archiveRestored = Object.entries(custom).every(([id, value]) => get(id).value === (id === "termsExcludedWorks" ? "" : value)) &&
    get("proposalIssueDate").value === "2026-12-30" && get("proposalValidUntil").value === "2027-01-09";
  get("printReport_termsWarranty").checked = false;
  result.printToggle = !terms();
  get("printReport_termsWarranty").checked = true;
  const all = JSON.parse(localStorage.getItem("lineEnergyProposalArchive"));
  localStorage.setItem("lineEnergyProposalArchive", JSON.stringify([{
    id: "legacy-terms-proposal", number: "LE-OLD-TERMS", createdAt: "2026-11-01T10:00:00+03:00",
    controls: { systemMode: { value: "backup" }, inverter: { value: get("inverter").value } },
  }, ...all]));
  get("archiveCloseBtn").click();
  get("archiveToggleBtn").click();
  document.querySelector('[data-proposal-id="legacy-terms-proposal"][data-proposal-action="open"]').click();
  result.legacyDefaults = get("termsPayment").value.includes("50%") && get("termsIncludedWorks").value.includes("резервных линий") &&
    get("proposalValidityDays").value === "5" && get("proposalValidUntil").value === "2026-11-06";
  change("batteryQty", "2");
  change("termsDeliveryTime", "Собственный срок");
  const oldConfirm = window.confirm;
  window.confirm = () => true;
  get("resetProposalTermsBtn").click();
  window.confirm = oldConfirm;
  result.termsResetOnly = get("termsDeliveryTime").value.includes("5-15 рабочих дней") && get("batteryQty").value === "2";
  get("resetBtn").click();
  return result;
})()
`;

const dailyBackupExpression = `
(() => {
  const byId = (id) => document.getElementById(id);
  const change = (id, value) => {
    byId(id).value = value;
    byId(id).dispatchEvent(new Event("change", { bubbles: true }));
  };
  const apply = byId("applyDailyBackupBtn");
  const estimateBatteryField = (field) => document.querySelector('#estimateTable input[data-row-id="battery"][data-field="' + field + '"]');
  change("systemMode", "backup");
  change("dailyBackupKwh", "15");
  const needsPeak = apply.disabled;
  const inverterBefore = byId("inverter").value;
  change("dailyBackupPeakKw", "4");
  const onePhase = !apply.disabled && getComputedStyle(byId("dailyBackupPhaseField")).display === "none";
  const previewOnly = byId("inverter").value === inverterBefore;
  change("battery", "QPW-ST314");
  for (const [field, value] of [["qty", "5"], ["unitPrice", "200000"]]) {
    const input = estimateBatteryField(field);
    input.value = value;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }
  apply.click();
  const result = {
    needsPeak, onePhase, previewOnly,
    inverter: byId("inverter").value,
    battery: byId("battery").value,
    batteryQty: byId("batteryQty").value,
    estimateQty: estimateBatteryField("qty").value,
    estimatePrice: estimateBatteryField("unitPrice").value,
    source: byId("backupLoadSource").value,
    noCalculationError: !byId("statusNote").textContent.includes("остановился"),
  };
  const report = document.createElement("div");
  report.innerHTML = window.LINE_ENERGY_REPORTS.reportMarkup("commercial");
  result.dailyReport = report.textContent.includes("при потреблении 15 кВт·ч/сутки") &&
    report.textContent.includes("около 40,5 ч") &&
    report.textContent.includes("Расчёт по суточному потреблению");
  change("systemMode", "hybrid");
  change("inverterPhase", "three-phase");
  result.requiresPhasePeak = !byId("dailyBackupSizing").hidden && !byId("dailyBackupPhaseField").hidden && apply.disabled;
  change("dailyBackupPhaseKw", "3");
  result.threePhase = !apply.disabled && byId("dailyBackupResult").textContent.includes("до 4 кВт на фазу");
  change("systemMode", "grid");
  result.hiddenForGrid = byId("dailyBackupSizing").hidden;
  return result;
})()
`;

const completedProjectsExpression = `
(async () => {
  const get = (id) => document.getElementById(id);
  const checkbox = get("printCompletedProjects");
  const selector = '[data-report-section="completedProjects"]';
  const report = (mode = "commercial") => {
    const node = document.createElement("div");
    node.innerHTML = window.LINE_ENERGY_REPORTS.reportMarkup(mode);
    return node;
  };
  const waitFor = async (predicate) => {
    const deadline = Date.now() + 5000;
    while (!predicate()) {
      if (Date.now() > deadline) throw new Error("Completed projects timeout");
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  };
  const lastSectionIsGallery = (node) => [...node.querySelectorAll("[data-report-section]")].at(-1)?.matches(selector);
  const preview = [...get("completedProjectsPreview").querySelectorAll("img")];
  await Promise.all(preview.map((image) => image.decode()));
  const result = {
    enabledByDefault: checkbox.checked,
    fullWidthPanel: Math.abs(get("completedProjectsPanel").getBoundingClientRect().width - document.querySelector(".inputs").getBoundingClientRect().width) < 1,
    panelAtEnd: get("completedProjectsPanel").getBoundingClientRect().top > get("proposalTermsPanel").getBoundingClientRect().top,
    preview: preview.length === 5 && preview.every((image) => image.naturalWidth >= 720 && image.naturalHeight === 1280),
    lastCommercialPage: lastSectionIsGallery(report()),
    lastFullPage: lastSectionIsGallery(report("full")),
    notInEngineering: !report("engineering").querySelector(selector),
  };
  const photos = [...report().querySelectorAll(selector + " img")];
  await Promise.all(photos.map((image) => image.decode()));
  result.reportPhotos = photos.length === 5 && new Set(photos.map((image) => image.src)).size === 5;
  checkbox.checked = false;
  result.disabled = !report().querySelector(selector) && !report("full").querySelector(selector);
  get("saveProposalBtn").click();
  await waitFor(() => !get("saveProposalBtn").disabled);
  const saved = JSON.parse(localStorage.getItem("lineEnergyProposalArchive")).find((item) => item.controls?.printCompletedProjects?.checked === false);
  result.archiveSaved = !!saved;
  checkbox.checked = true;
  document.querySelector('[data-proposal-id="' + saved.id + '"][data-proposal-action="open"]').click();
  await waitFor(() => !get("saveProposalBtn").disabled);
  result.archiveRestored = !checkbox.checked && !report().querySelector(selector);
  const legacy = JSON.parse(JSON.stringify(saved));
  legacy.id = "legacy-gallery-default";
  delete legacy.controls.printCompletedProjects;
  localStorage.setItem("lineEnergyProposalArchive", JSON.stringify([legacy]));
  get("archiveCloseBtn").click();
  get("archiveToggleBtn").click();
  await waitFor(() => !get("saveProposalBtn").disabled);
  document.querySelector('[data-proposal-id="legacy-gallery-default"][data-proposal-action="open"]').click();
  await waitFor(() => !get("saveProposalBtn").disabled);
  result.legacyDefault = checkbox.checked;

  const originalDecode = HTMLImageElement.prototype.decode;
  const originalPrint = window.print;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let prints = 0;
  let loadedAtPrint = false;
  try {
    HTMLImageElement.prototype.decode = async function () {
      await originalDecode.call(this);
      if (this.src.includes("completed-projects/")) await gate;
    };
    window.print = () => {
      prints++;
      loadedAtPrint = [...get("reportView").querySelectorAll(selector + " img")].every((image) => image.complete && image.naturalWidth > 0);
    };
    window.LINE_ENERGY_REPORTS.exportReport("commercial");
    get("reportPrintBtn").click();
    await new Promise((resolve) => setTimeout(resolve, 400));
    result.printWaits = prints === 0;
    release();
    await waitFor(() => prints > 0);
    result.printLoaded = prints === 1 && loadedAtPrint;
  } finally {
    release();
    HTMLImageElement.prototype.decode = originalDecode;
    window.print = originalPrint;
    get("reportBackBtn")?.click();
  }
  return result;
})()
`;

const deyeSg05PhotoExpression = `
(async () => {
  const get = (id) => document.getElementById(id);
  const change = (id, value) => {
    get(id).value = value;
    get(id).dispatchEvent(new Event("change", { bubbles: true }));
  };
  change("systemMode", "backup");
  change("inverterBrand", "Deye");
  change("inverterType", "hybrid");
  change("inverterPhase", "three-phase");
  const expected = "assets/equipment/inverters/deye-sg05lp3-eu-sm2-14-20kw.png";
  const models = window.SOLAR_DATA.inverters.filter((row) => row.model.includes("-SG05LP3-EU-SM2") && +row.nominal_ac_power_w >= 14000);
  const results = [];
  for (const inverter of models) {
    change("inverter", inverter.model);
    await get("inverterPhoto").decode();
    const report = document.createElement("div");
    report.innerHTML = window.LINE_ENERGY_REPORTS.reportMarkup("commercial");
    const photo = [...report.querySelectorAll("img")].find((image) => image.alt.includes(inverter.model));
    results.push(inverter.image_url === expected && !get("inverterPhotoBox").hidden &&
      get("inverterPhoto").naturalWidth === 254 && get("inverterPhoto").naturalHeight === 444 &&
      photo?.getAttribute("src").endsWith(expected) && !photo.closest("figure").textContent.includes("типовое изображение"));
    await photo.decode();
  }
  change("inverter", "SUN-15K-SG05LP3-EU-SM2");
  await get("inverterPhoto").decode();
  return { allFiveModels: models.length === 5 && results.every(Boolean) };
})()
`;

const deyeHvExpression = `
(async () => {
  const get = (id) => document.getElementById(id);
  const change = (id, value) => {
    get(id).value = value;
    get(id).dispatchEvent(new Event("change", { bubbles: true }));
  };
  const inverterPrice = () => document.querySelector('#estimateTable input[data-row-id="inverter"][data-field="unitPrice"]');
  change("systemMode", "hybrid");
  change("inverterBrand", "Deye");
  change("inverterType", "hybrid");
  change("inverterPhase", "three-phase");
  change("batteryQty", "1");
  const models = window.SOLAR_DATA.inverters.filter((row) => row.battery_voltage_class === "HV");
  const rows = [];
  for (const inverter of models) {
    change("inverter", inverter.model);
    await get("inverterPhoto").decode();
    const engineering = document.createElement("div");
    engineering.innerHTML = window.LINE_ENERGY_REPORTS.reportMarkup("engineering");
    const commercial = document.createElement("div");
    commercial.innerHTML = window.LINE_ENERGY_REPORTS.reportMarkup("commercial");
    rows.push({
      model: inverter.model,
      price: +inverterPrice().value,
      expectedPrice: +inverter.price_rub,
      visible: !get("inverterPhotoBox").hidden && get("inverterPhoto").naturalWidth > 100,
      photo: get("inverterPhoto").getAttribute("src").endsWith(inverter.image_url),
      description: get("inverterSpecsTable").textContent.includes(inverter.description),
      pdfLink: !!get("inverterSpecsTable").querySelector('a[href$="' + inverter.datasheet_local_url + '"]'),
      hvWarning: !get("batteryVoltageWarning").hidden && get("batteryVoltageWarning").textContent.includes("несовместима"),
      draft: get("statusNote").textContent.includes("Конфигурация требует корректировки"),
      noFakeRuntime: !get("batteryRuntimeScenarios").textContent.trim() &&
        !get("generatorChargingMetrics").textContent.trim(),
      report: engineering.textContent.includes(inverter.model) &&
        commercial.textContent.includes(inverter.description) &&
        engineering.textContent.includes("несовместима") &&
        !/NaN|undefined/.test(engineering.textContent + commercial.textContent),
    });
  }
  const first = models[0];
  const second = models[1];
  change("inverter", first.model);
  inverterPrice().value = "123456";
  inverterPrice().dispatchEvent(new Event("change", { bubbles: true }));
  change("inverter", second.model);
  const otherModelPrice = +inverterPrice().value === +second.price_rub;
  change("inverter", first.model);
  const retainedManualPrice = +inverterPrice().value === 123456;
  change("batteryQty", "0");
  const noBatteryWarning = get("batteryVoltageWarning").hidden;
  change("inverterPhase", "single-phase");
  change("inverter", "SUN-8K-SG05LP1-EU-AM2-P");
  change("batteryQty", "1");
  const lvRestored = get("batteryVoltageWarning").hidden && !!get("batteryRuntimeScenarios").textContent.trim();
  return { rows, otherModelPrice, retainedManualPrice, noBatteryWarning, lvRestored };
})()
`;

const hvCabinetExpression = `
(() => {
  const get = (id) => document.getElementById(id);
  const change = (id, value) => {
    get(id).value = value;
    get(id).dispatchEvent(new Event("change", { bubbles: true }));
  };
  const priceField = () => document.querySelector('#estimateTable input[data-row-id="battery"][data-field="unitPrice"]');
  const reportText = (mode) => {
    const node = document.createElement("div");
    node.innerHTML = window.LINE_ENERGY_REPORTS.reportMarkup(mode);
    return node.textContent;
  };
  change("battery", "LB-261kW");
  change("batteryQty", "");
  const result = {
    lowVoltageBlocked: get("batteryVoltageWarning").textContent.includes("низковольтным"),
    noInventedPrice: priceField().value === "0",
    singleCabinet: document.querySelector('#estimateTable input[data-row-id="battery"][data-field="qty"]').value === "1",
    noInventedPhoto: get("batteryPhotoBox").hidden && !get("batteryPhoto").getAttribute("src"),
    correctGuide: get("batteryGuideGrid").textContent.includes("Высоковольтный") &&
      !get("batteryGuideGrid").textContent.includes("большинству домов"),
  };
  change("inverterPhase", "three-phase");
  change("inverter", "SUN-100K-SG02HP3-EU-GM10");
  result.unknownData = get("batteryVoltageWarning").textContent.includes("нет подтверждённого даташита");
  result.noFakeRuntime = !get("batteryRuntimeScenarios").textContent.trim() &&
    !get("generatorChargingMetrics").textContent.trim();
  result.noFinalPrice = reportText("commercial").includes("По запросу");
  priceField().value = "12300000";
  priceField().dispatchEvent(new Event("change", { bubbles: true }));
  get("calculateBtn").click();
  result.manualQuote = priceField().value === "12300000";
  result.unknownStatus = get("statusNote").textContent.includes("часть технических значений не подтверждена");
  const engineering = reportText("engineering");
  result.packagingSeparated = engineering.includes("Упаковка (не габариты оборудования)") &&
    engineering.includes("LB-261KW-A1") && engineering.includes("261 кВт·ч");
  result.noBadValues = !/NaN|undefined/.test(engineering);
  change("battery", "QPW-ST314");
  result.quoteNotTransferred = priceField().value !== "12300000";
  return result;
})()
`;

const storageEnergyExpression = `
(async () => {
  const get = (id) => document.getElementById(id);
  const change = (id, value) => {
    get(id).value = value;
    get(id).dispatchEvent(new Event("change", { bubbles: true }));
  };
  const text = () => get("storageEnergyResults").textContent;
  const reportText = () => {
    const node = document.createElement("div");
    node.innerHTML = window.LINE_ENERGY_REPORTS.reportMarkup("commercial");
    return node.textContent;
  };
  const estimateQty = () => document.querySelector('#estimateTable input[data-row-id="battery"][data-field="qty"]');
  change("inverterPhase", "three-phase");
  change("inverter", "SUN-100K-SG02HP3-EU-GM10");
  change("battery", "LB-261kW");
  change("batteryQty", "1");
  change("storageLoadSource", "manual");
  change("storageAverageLoadKw", "10");
  change("storageTargetHours", "24");
  change("storageInitialSoc", "100");
  change("storageDod", "90");
  change("storageEfficiency", "92");
  change("storageReserve", "95");
  change("storageAuxiliaryKw", "0");
  const result = {
    panelVisible: !get("storageEnergyPanel").hidden && get("dailyBackupSizing").hidden,
    oneCabinet: text().includes("205,3 кВт·ч") && text().includes("20,5 ч") && text().includes("305,1 кВт·ч"),
    loadSynchronized: get("houseAverageLoadW").value === "10000",
    preliminary: text().includes("не паспортные характеристики") && !get("batteryVoltageWarning").hidden,
    report: reportText().includes("Энергетическая оценка автономности АКБ") && reportText().includes("20,5 ч"),
    generatorStillBlocked: !get("generatorChargingMetrics").textContent.trim(),
  };
  get("applyStorageQuantityBtn").click();
  result.appliedQuantity = get("batteryQty").value === "2" && estimateQty().value === "2" &&
    text().includes("522 кВт·ч") && text().includes("41,1 ч") && reportText().includes("41,1 ч");
  get("saveProposalBtn").click();
  await new Promise((resolve) => setTimeout(resolve, 100));
  const saved = JSON.parse(localStorage.getItem("lineEnergyProposalArchive")).find((row) => row.controls?.battery?.value === "LB-261kW");
  change("storageAverageLoadKw", "20");
  change("storageInitialSoc", "50");
  const open = document.querySelector('[data-proposal-id="' + saved.id + '"][data-proposal-action="open"]');
  open.click();
  result.archiveRestored = get("storageAverageLoadKw").value === "10" && get("storageInitialSoc").value === "100" &&
    get("storageTargetHours").value === "24" && get("batteryQty").value === "2" && text().includes("41,1 ч");
  estimateQty().value = "3";
  estimateQty().dispatchEvent(new Event("change", { bubbles: true }));
  result.estimateQuantity = get("batteryQty").value === "3" && text().includes("783 кВт·ч") && text().includes("61,6 ч") &&
    reportText().includes("61,6 ч");
  change("batteryQty", "1");
  result.directQuantity = estimateQty().value === "1" && text().includes("20,5 ч");
  change("storageLoadSource", "daily");
  change("storageDailyKwh", "240");
  result.dailyLoad = get("dailyBackupKwh").value === "240" && text().includes("20,5 ч");
  document.querySelectorAll(".backupLoadRow").forEach((row) => { row.querySelector(".backupLoadEnabled").checked = false; });
  const fridge = document.querySelector(".backupLoadRow");
  for (const [selector, value] of [[".backupLoadWatts", 100], [".backupLoadQty", 1], [".backupLoadHours", 24],
    [".backupLoadKwhEach", 0], [".backupLoadCycles", 0]]) fridge.querySelector(selector).value = value;
  fridge.querySelector(".backupLoadEnabled").checked = true;
  fridge.querySelector(".backupLoadEnabled").dispatchEvent(new Event("change", { bubbles: true }));
  result.applianceLoad = get("storageLoadSource").value === "appliances" && text().includes("2 053 ч");
  change("storageAuxiliaryKw", "1");
  result.auxiliaryLoad = text().includes("186,6 ч");
  change("storageLoadSource", "manual");
  change("storageAuxiliaryKw", "0");
  change("storageAverageLoadKw", "101");
  result.overload = get("applyStorageQuantityBtn").disabled && text().includes("превышает номинальную мощность") &&
    get("statusNote").textContent.includes("Конфигурация требует корректировки");
  change("storageAverageLoadKw", "");
  result.emptyLoad = get("applyStorageQuantityBtn").disabled && text().includes("Укажите положительную нагрузку");
  change("storageAverageLoadKw", "10");
  change("systemMode", "backup");
  result.backupMode = !get("storageEnergyPanel").hidden && reportText().includes("Расчётная автономность") && reportText().includes("20,5 ч");
  change("systemMode", "hybrid");
  change("inverterPhase", "single-phase");
  change("inverter", "SUN-8K-SG05LP1-EU-AM2-P");
  result.incompatible = get("applyStorageQuantityBtn").disabled && get("batteryVoltageWarning").textContent.includes("низковольтным");
  change("battery", "QPW-ST314");
  result.hiddenForLv = get("storageEnergyPanel").hidden;
  return result;
})()
`;

(async () => {
  if (!fs.existsSync(chromePath)) throw new Error(`Chrome not found: ${chromePath}`);
  const port = 10400 + Math.floor(Math.random() * 1000);
  const chrome = spawn(chromePath, [
    "--headless=chrome",
    "--disable-gpu",
    "--disable-dev-shm-usage",
    "--no-sandbox",
    "--allow-file-access-from-files",
    "--no-first-run",
    "--no-default-browser-check",
    `--user-data-dir=${userDataDir}`,
    `--remote-debugging-port=${port}`,
    "about:blank",
  ], { stdio: "ignore" });

  try {
    const targets = await waitForJson(`http://127.0.0.1:${port}/json/list`);
    const pageTarget = targets.find((target) => target.type === "page" && target.webSocketDebuggerUrl);
    const cdp = await connect(pageTarget.webSocketDebuggerUrl);
    await cdp.command("Page.enable");
    await cdp.command("Runtime.enable");
    await cdp.command("Page.navigate", { url: appUrl });
    await waitForApp(cdp);

    const result = await evaluate(cdp, browserExpression);
    assert.equal(result.formatters.rub, "1 091 720 ₽");
    assert.equal(result.formatters.energy, "7 429 кВт·ч/год");
    assert.equal(result.formatters.power, "9,2 кВтп");
    assert.equal(result.formatters.percent, "62 %");
    assert.equal(result.formatters.date, "20.07.2026");
    assert.match(result.formatters.proposal, /^LE-\d{8}$/);
    assert.equal(result.vm.companyName, "Line-Energy");
    assert.equal(result.vm.pv, 9.2);
    assert.equal(result.vm.inverter, 8);
    assert.equal(result.vm.battery, 9.6);
    assert.equal(result.vm.total, 1094120);
    assert.equal(result.vm.deliveryIncluded, true);
    assert.equal(result.vm.status, "PASS");
    Object.entries(result.conditional).forEach(([name, passed]) => assert.equal(passed, true, `${name} condition failed`));
    assert.equal(result.leaks, false);
    const catalog = await evaluate(cdp, batteryCatalogExpression);
    assert.deepEqual(catalog.activeModels, ["Gobel Power 16.08kWh 51.2V 314Ah", "QPW-ST314", "W512100-L", "51V 314 Ah ячейки RJEtech", "LB-261kW"]);
    assert.equal(catalog.defaultModel, "W512100-L");
    assert.equal(catalog.archivedModel, "US5000");
    assert.equal(catalog.archivedDisabled, true);
    assert.equal(catalog.archivedEstimateQty, "2");
    assert.equal(catalog.archivedReport, true);
    assert.equal(catalog.archivedPrice, "111111");
    assert.equal(catalog.priceNotTransferred, true);
    assert.deepEqual(catalog.modelsAfterChange, catalog.activeModels);
    const renamedBattery = await evaluate(cdp, renamedBatteryExpression);
    for (const [key, passed] of Object.entries(renamedBattery)) assert.equal(passed, true, "renamed battery: " + key);
    const daily = await evaluate(cdp, dailyBackupExpression);
    assert.match(daily.inverter, /^SUN-5K-/);
    assert.equal(daily.battery, "QPW-ST314");
    assert.equal(daily.batteryQty, "2");
    assert.equal(daily.estimateQty, "2");
    assert.equal(daily.estimatePrice, "200000");
    assert.equal(daily.source, "daily");
    for (const key of ["needsPeak", "onePhase", "previewOnly", "noCalculationError", "dailyReport", "requiresPhasePeak", "threePhase", "hiddenForGrid"]) {
      assert.equal(daily[key], true, key);
    }
    const hv = await evaluate(cdp, deyeHvExpression);
    assert.equal(hv.rows.length, 14);
    for (const row of hv.rows) {
      assert.equal(row.price, row.expectedPrice, row.model + " price");
      for (const key of ["visible", "photo", "description", "pdfLink", "hvWarning", "draft", "noFakeRuntime", "report"]) {
        assert.equal(row[key], true, row.model + " " + key);
      }
    }
    for (const key of ["otherModelPrice", "retainedManualPrice", "noBatteryWarning", "lvRestored"]) {
      assert.equal(hv[key], true, key);
    }
    const cabinet = await evaluate(cdp, hvCabinetExpression);
    for (const [key, value] of Object.entries(cabinet)) assert.equal(value, true, "261 kWh cabinet: " + key);
    const storage = await evaluate(cdp, storageEnergyExpression);
    for (const [key, value] of Object.entries(storage)) assert.equal(value, true, "storage energy: " + key);
    const embeddedArchive = await evaluate(cdp, embeddedArchiveExpression);
    for (const [key, value] of Object.entries(embeddedArchive)) assert.equal(value, true, "embedded archive: " + key);
    const fchao = await evaluate(cdp, fchaoExpression);
    for (const [key, value] of Object.entries(fchao)) assert.equal(value, true, "FCHAO 03A: " + key);
    const objectRuntime = await evaluate(cdp, objectRuntimeExpression);
    for (const [key, value] of Object.entries(objectRuntime)) assert.equal(value, true, "object runtime: " + key);
    const proposalTerms = await evaluate(cdp, proposalTermsExpression);
    for (const [key, value] of Object.entries(proposalTerms)) assert.equal(value, true, "proposal terms: " + key);
    const sg05Photos = await evaluate(cdp, deyeSg05PhotoExpression);
    assert.equal(sg05Photos.allFiveModels, true, "SG05LP3 real photos in catalog and commercial report");
    const completedProjects = await evaluate(cdp, completedProjectsExpression);
    for (const [key, value] of Object.entries(completedProjects)) assert.equal(value, true, "completed projects: " + key);
    if (process.env.LINE_ENERGY_PROJECT_GALLERY_QA === "1") {
      const qaDir = path.join(root, "tmp", "completed-projects-qa");
      fs.mkdirSync(qaDir, { recursive: true });
      await cdp.command("Page.navigate", { url: appUrl });
      await waitForApp(cdp);
      await evaluate(cdp, `(() => {
        const change = (id, value) => {
          const node = document.getElementById(id);
          node.value = value;
          node.dispatchEvent(new Event("change", { bubbles: true }));
        };
        change("systemMode", "backup");
        change("inverterBrand", "Deye");
        change("inverterType", "hybrid");
        change("inverterPhase", "three-phase");
        change("inverter", "SUN-15K-SG05LP3-EU-SM2");
        change("battery", "51V 314 Ah ячейки RJEtech");
        change("batteryQty", "1");
      })()`);
      for (const width of [1440, 390]) {
        await cdp.command("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: false });
        await evaluate(cdp, `document.getElementById("completedProjectsPanel").scrollIntoView({ block: "start" })`);
        await evaluate(cdp, `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
        const fits = await evaluate(cdp, `(() => {
          const panel = document.getElementById("completedProjectsPanel");
          return panel.scrollWidth <= panel.clientWidth + 1 && [...panel.querySelectorAll("img")].every((image) => image.naturalWidth > 0);
        })()`);
        assert.equal(fits, true, "gallery overflow at " + width);
        const screenshot = await cdp.command("Page.captureScreenshot", { format: "png" });
        fs.writeFileSync(path.join(qaDir, "preview-" + width + ".png"), Buffer.from(screenshot.data, "base64"));
      }
      await cdp.command("Emulation.clearDeviceMetricsOverride");
      await evaluate(cdp, `(() => {
        const checkbox = document.getElementById("printCompletedProjects");
        checkbox.checked = true;
        window.galleryQaReports = {
          commercial: window.LINE_ENERGY_REPORTS.reportMarkup("commercial"),
          full: window.LINE_ENERGY_REPORTS.reportMarkup("full"),
        };
        checkbox.checked = false;
        window.galleryQaReports.disabled = window.LINE_ENERGY_REPORTS.reportMarkup("commercial");
      })()`);
      for (const mode of ["disabled", "commercial", "full"]) {
        await evaluate(cdp, `(async () => {
          document.body.classList.add("reportMode");
          document.body.innerHTML = '<section id="reportView" class="reportView">' + window.galleryQaReports[${JSON.stringify(mode)}] + '</section>';
          await Promise.all([...document.images].map((image) => image.decode().catch(() => {})));
          await document.fonts.ready;
        })()`);
        console.log("Printing completed projects QA: " + mode);
        const pdf = await cdp.command("Page.printToPDF", { printBackground: true, paperWidth: 210 / 25.4, paperHeight: 297 / 25.4 });
        fs.writeFileSync(path.join(qaDir, mode + ".pdf"), Buffer.from(pdf.data, "base64"));
      }
    }
    if (process.env.LINE_ENERGY_SG05_PHOTO_QA === "1") {
      const qaDir = path.join(root, "tmp", "deye-sg05-photo-qa");
      fs.mkdirSync(qaDir, { recursive: true });
      await evaluate(cdp, `(async () => {
        const html = window.LINE_ENERGY_REPORTS.reportMarkup("commercial");
        document.body.classList.add("reportMode");
        document.body.innerHTML = '<section id="reportView" class="reportView">' + html + '</section>';
        await Promise.all([...document.images].map((image) => image.decode().catch(() => {})));
        await document.fonts.ready;
      })()`);
      const pdf = await cdp.command("Page.printToPDF", { printBackground: true, paperWidth: 210 / 25.4, paperHeight: 297 / 25.4 });
      fs.writeFileSync(path.join(qaDir, "deye-15k-commercial.pdf"), Buffer.from(pdf.data, "base64"));
    }
    if (process.env.LINE_ENERGY_TOOLBAR_QA === "1") {
      const qaDir = path.join(root, "tmp", "toolbar-archive-qa");
      fs.mkdirSync(qaDir, { recursive: true });
      for (const width of [1440, 1024, 760, 390]) {
        await cdp.command("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: false });
        await evaluate(cdp, `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
        const layout = await evaluate(cdp, `(() => {
          window.scrollTo(0, 0);
          document.getElementById("archiveCloseBtn").click();
          const bar = document.querySelector(".topbar");
          const nodes = [...bar.querySelectorAll(".actions > button, .reportModeCard, .topbarCheck")];
          const rects = nodes.map((node) => node.getBoundingClientRect());
          return {
            count: nodes.length,
            rows: new Set(rects.map((rect) => Math.round(rect.top))).size,
            equal: rects.every((rect) => Math.abs(rect.height - 48) < 0.1 && Math.abs(rect.width - rects[0].width) < 0.5),
            fits: bar.scrollWidth <= bar.clientWidth + 1 && rects.every((rect) => rect.left >= 0 && rect.right <= innerWidth) &&
              nodes.every((node) => node.scrollWidth <= node.clientWidth + 1 && node.scrollHeight <= node.clientHeight + 1),
            height: bar.getBoundingClientRect().height,
          };
        })()`);
        assert.equal(layout.count, 8);
        assert.equal(layout.rows, width > 600 ? 2 : 4);
        assert.equal(layout.equal, true, "toolbar sizes at " + width);
        assert.equal(layout.fits, true, "toolbar overflow at " + width);
        const clip = { x: 0, y: 0, width, height: layout.height, scale: 1 };
        const hidden = await cdp.command("Page.captureScreenshot", { format: "png", clip });
        fs.writeFileSync(path.join(qaDir, "toolbar-" + width + "-hidden.png"), Buffer.from(hidden.data, "base64"));
        await evaluate(cdp, `(async () => {
          document.getElementById("archiveToggleBtn").click();
          await new Promise((resolve) => setTimeout(resolve, 20));
          if (document.getElementById("proposalArchivePanel").hidden) throw new Error("Archive did not reopen");
        })()`);
        const visible = await cdp.command("Page.captureScreenshot", { format: "png", clip });
        fs.writeFileSync(path.join(qaDir, "toolbar-" + width + "-visible.png"), Buffer.from(visible.data, "base64"));
      }
      await cdp.command("Emulation.clearDeviceMetricsOverride");
      console.log("Toolbar and archive screenshots saved to tmp/toolbar-archive-qa");
    }
    if (process.env.LINE_ENERGY_TERMS_QA === "1") {
      await evaluate(cdp, `(() => {
        const change = (id, value) => {
          const node = document.getElementById(id);
          node.value = value;
          node.dispatchEvent(new Event("change", { bubbles: true }));
        };
        change("systemMode", "backup");
        change("battery", "51V 314 Ah ячейки RJEtech");
        change("batteryQty", "1");
        change("backupAverageLoadKw", "2");
        change("generatorChargingEnabled", "false");
        change("proposalIssueDate", "2026-12-10");
        change("proposalValidityDays", "10");
        change("termsDeliveryTime", "20 рабочих дней после поступления аванса.");
        change("termsInstallationTime", "7 рабочих дней после допуска на объект.");
        change("termsPayment", "Предоплата 150 000 ₽ при подписании.\\nОстаток после поставки. Монтаж оплачивается после приёмки.");
        change("termsInstallationWarranty", "24 месяца на монтаж.");
        change("termsIncludedWorks", "Монтаж резервного питания стоматологии. Подключение согласованных линий, настройка и пусконаладка.");
        change("termsExcludedWorks", "Реконструкция щита и строительные работы.");
        change("termsSurvey", "Стоимость подтверждена после осмотра объекта 10.12.2026.");
      })()`);
      const qaDir = path.join(root, "tmp", "proposal-terms-qa");
      fs.mkdirSync(qaDir, { recursive: true });
      for (const width of [1440, 390]) {
        await cdp.command("Emulation.setDeviceMetricsOverride", { width, height: 1100, deviceScaleFactor: 1, mobile: false });
        await evaluate(cdp, `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
        const fits = await evaluate(cdp, `(() => {
          const panel = document.getElementById("proposalTermsPanel"), rect = panel.getBoundingClientRect();
          panel.scrollIntoView({ block: "start" });
          return rect.left >= 0 && rect.right <= innerWidth && panel.scrollWidth <= panel.clientWidth + 1;
        })()`);
        assert.equal(fits, true, "proposal terms overflow at width " + width);
        const screenshot = await cdp.command("Page.captureScreenshot", { format: "png" });
        fs.writeFileSync(path.join(qaDir, "editor-" + width + ".png"), Buffer.from(screenshot.data, "base64"));
      }
      await cdp.command("Emulation.clearDeviceMetricsOverride");
      await evaluate(cdp, `(async () => {
        const html = window.LINE_ENERGY_REPORTS.reportMarkup("commercial");
        document.body.classList.add("reportMode");
        document.body.innerHTML = '<section id="reportView" class="reportView">' + html + '</section>';
        await Promise.all([...document.images].map((image) => image.decode().catch(() => {})));
        await document.fonts.ready;
      })()`);
      const pdf = await cdp.command("Page.printToPDF", { printBackground: true, paperWidth: 210 / 25.4, paperHeight: 297 / 25.4 });
      fs.writeFileSync(path.join(qaDir, "custom-terms-commercial.pdf"), Buffer.from(pdf.data, "base64"));
      console.log("Proposal terms editor screenshots and PDF saved to tmp/proposal-terms-qa");
    }
    if (process.env.LINE_ENERGY_OBJECT_RUNTIME_QA === "1") {
      await evaluate(cdp, `(() => {
        const change = (id, value) => {
          const node = document.getElementById(id);
          node.value = value;
          node.dispatchEvent(new Event("change", { bubbles: true }));
        };
        change("systemMode", "backup");
        change("battery", "51V 314 Ah ячейки RJEtech");
        change("batteryQty", "1");
        change("generatorChargingEnabled", "false");
        change("backupAverageLoadKw", "2");
      })()`);
      const qaDir = path.join(root, "tmp", "object-runtime-qa");
      fs.mkdirSync(qaDir, { recursive: true });
      for (const width of [1440, 390]) {
        await cdp.command("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: false });
        await evaluate(cdp, `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
        const clip = await evaluate(cdp, `(() => {
          const panel = document.getElementById("backupAutonomyPanel"), rect = panel.getBoundingClientRect();
          return { x: rect.x + scrollX, y: rect.y + scrollY, width: rect.width, height: rect.height, scale: 1,
            fits: rect.left >= 0 && rect.right <= innerWidth && panel.scrollWidth <= panel.clientWidth + 1 };
        })()`);
        const fits = clip.fits;
        delete clip.fits;
        await evaluate(cdp, `document.getElementById("backupAutonomyPanel").scrollIntoView({ block: "start" })`);
        await evaluate(cdp, `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
        const screenshot = await cdp.command("Page.captureScreenshot", { format: "png" });
        fs.writeFileSync(path.join(qaDir, "manual-" + width + ".png"), Buffer.from(screenshot.data, "base64"));
        if (width === 390) {
          await evaluate(cdp, `document.getElementById("backupAutonomyPanel").lastElementChild.scrollIntoView({ block: "end" })`);
          const bottom = await cdp.command("Page.captureScreenshot", { format: "png" });
          fs.writeFileSync(path.join(qaDir, "manual-390-bottom.png"), Buffer.from(bottom.data, "base64"));
        }
        assert.equal(fits, true, "object runtime overflow at width " + width);
      }
      await cdp.command("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
      await evaluate(cdp, `(async () => {
        const html = window.LINE_ENERGY_REPORTS.reportMarkup("commercial");
        document.body.classList.add("reportMode");
        document.body.innerHTML = '<section id="reportView" class="reportView">' + html + '</section>';
        const images = [...document.images];
        await Promise.race([Promise.all(images.map((image) => image.decode().catch(() => {}))), new Promise((resolve) => setTimeout(resolve, 5000))]);
        const missing = images.filter((image) => !image.complete || !image.naturalWidth);
        if (missing.length) throw new Error("PDF images not loaded: " + missing.map((image) => image.src).join(", "));
        await Promise.race([document.fonts.ready, new Promise((resolve) => setTimeout(resolve, 5000))]);
      })()`);
      fs.writeFileSync(path.join(qaDir, "manual-commercial.html"), await evaluate(cdp, "document.documentElement.outerHTML"));
      await cdp.command("Emulation.clearDeviceMetricsOverride");
      const pdf = await cdp.command("Page.printToPDF", { printBackground: true, paperWidth: 210 / 25.4, paperHeight: 297 / 25.4 });
      fs.writeFileSync(path.join(qaDir, "manual-commercial.pdf"), Buffer.from(pdf.data, "base64"));
      console.log("Object runtime screenshots and manual-load PDF saved to tmp/object-runtime-qa");
    }
    if (process.env.LINE_ENERGY_RJETECH_QA === "1") {
      await evaluate(cdp, `(async () => {
        const change = (id, value) => {
          const node = document.getElementById(id);
          node.value = value;
          node.dispatchEvent(new Event("change", { bubbles: true }));
        };
        change("battery", "51V 314 Ah ячейки RJEtech");
        change("batteryQty", "1");
        await document.getElementById("batteryPhoto").decode();
      })()`);
      const qaDir = path.join(root, "tmp", "rjetech-battery-qa");
      fs.mkdirSync(qaDir, { recursive: true });
      const clip = await evaluate(cdp, `(() => {
        const rect = document.querySelector(".batteryGuidePanel").getBoundingClientRect();
        return { x: rect.x + scrollX, y: rect.y + scrollY, width: rect.width, height: rect.height, scale: 1 };
      })()`);
      const screenshot = await cdp.command("Page.captureScreenshot", { format: "png", clip, captureBeyondViewport: true });
      fs.writeFileSync(path.join(qaDir, "battery-card.png"), Buffer.from(screenshot.data, "base64"));
      await evaluate(cdp, `(async () => {
        const html = window.LINE_ENERGY_REPORTS.reportMarkup("commercial");
        document.body.classList.add("reportMode");
        document.body.innerHTML = '<section id="reportView" class="reportView">' + html + '</section>';
        await Promise.all([...document.images].map((image) => image.decode().catch(() => {})));
        await document.fonts.ready;
      })()`);
      const pdf = await cdp.command("Page.printToPDF", { printBackground: true, preferCSSPageSize: true });
      fs.writeFileSync(path.join(qaDir, "commercial.pdf"), Buffer.from(pdf.data, "base64"));
      console.log("RJEtech battery catalog screenshot and PDF saved to tmp/rjetech-battery-qa");
    }
    if (process.env.LINE_ENERGY_FCHAO_QA === "1") {
      await evaluate(cdp, `(async () => {
        const change = (id, value) => {
          const node = document.getElementById(id);
          node.value = value;
          node.dispatchEvent(new Event("change", { bubbles: true }));
        };
        change("inverterBrand", "FCHAO");
        change("inverterPhase", "single-phase");
        change("inverter", "0918KHP-6.2KW-03A");
        await document.getElementById("inverterPhoto").decode();
      })()`);
      const qaDir = path.join(root, "tmp", "fchao-03a-qa");
      fs.mkdirSync(qaDir, { recursive: true });
      const clip = await evaluate(cdp, `(() => {
        const rect = document.querySelector(".inverterSpecs").getBoundingClientRect();
        return { x: rect.x + scrollX, y: rect.y + scrollY, width: rect.width, height: rect.height, scale: 1 };
      })()`);
      const screenshot = await cdp.command("Page.captureScreenshot", { format: "png", clip, captureBeyondViewport: true });
      fs.writeFileSync(path.join(qaDir, "catalog-card.png"), Buffer.from(screenshot.data, "base64"));
      await evaluate(cdp, `(async () => {
        const html = window.LINE_ENERGY_REPORTS.reportMarkup("commercial");
        document.body.classList.add("reportMode");
        document.body.innerHTML = '<section id="reportView" class="reportView">' + html + '</section>';
        await Promise.all([...document.images].map((image) => image.decode().catch(() => {})));
        await document.fonts.ready;
      })()`);
      const pdf = await cdp.command("Page.printToPDF", { printBackground: true, preferCSSPageSize: true });
      fs.writeFileSync(path.join(qaDir, "commercial.pdf"), Buffer.from(pdf.data, "base64"));
      console.log("FCHAO 03A catalog screenshot and PDF saved to tmp/fchao-03a-qa");
    }
    if (process.env.LINE_ENERGY_STORAGE_QA === "1") {
      const qaDir = path.join(root, "tmp", "storage-energy-qa");
      fs.mkdirSync(qaDir, { recursive: true });
      await evaluate(cdp, `(() => {
        const change = (id, value) => {
          const node = document.getElementById(id);
          node.value = value;
          node.dispatchEvent(new Event("change", { bubbles: true }));
        };
        change("inverterPhase", "three-phase");
        change("inverter", "SUN-100K-SG02HP3-EU-GM10");
        change("battery", "LB-261kW");
        change("batteryQty", "1");
        change("storageLoadSource", "manual");
        change("storageAverageLoadKw", "10");
      })()`);
      for (const width of [1440, 390]) {
        await cdp.command("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: false });
        const clip = await evaluate(cdp, `(() => {
          const panel = document.getElementById("storageEnergyPanel");
          const rect = panel.getBoundingClientRect();
          return { x: rect.x + scrollX, y: rect.y + scrollY, width: rect.width, height: rect.height, scale: 1,
            fits: rect.left >= 0 && rect.right <= innerWidth && panel.scrollWidth <= panel.clientWidth + 1 };
        })()`);
        const fits = clip.fits;
        delete clip.fits;
        const screenshot = await cdp.command("Page.captureScreenshot", { format: "png", clip, captureBeyondViewport: true });
        fs.writeFileSync(path.join(qaDir, "storage-" + width + ".png"), Buffer.from(screenshot.data, "base64"));
        assert.equal(fits, true, "storage energy panel overflow at width " + width + ": " + JSON.stringify(clip));
      }
      await cdp.command("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
      await evaluate(cdp, `(async () => {
        const html = window.LINE_ENERGY_REPORTS.reportMarkup("commercial");
        document.body.classList.add("reportMode");
        document.body.innerHTML = '<section id="reportView" class="reportView">' + html + '</section>';
        await Promise.all([...document.images].map((image) => image.decode().catch(() => {})));
        await document.fonts.ready;
      })()`);
      const pdf = await cdp.command("Page.printToPDF", { printBackground: true, preferCSSPageSize: true });
      fs.writeFileSync(path.join(qaDir, "storage-runtime-commercial.pdf"), Buffer.from(pdf.data, "base64"));
      console.log("Storage desktop/mobile screenshots and PDF saved to tmp/storage-energy-qa");
    }
    if (process.env.LINE_ENERGY_HV_QA === "1") {
      await evaluate(cdp, `(async () => {
        const change = (id, value) => {
          const node = document.getElementById(id);
          node.value = value;
          node.dispatchEvent(new Event("change", { bubbles: true }));
        };
        change("inverterPhase", "three-phase");
        change("inverter", "SUN-40K-SG01HP3-EU-BM4");
        change("batteryQty", "0");
        await document.getElementById("inverterPhoto").decode();
      })()`);
      const clip = await evaluate(cdp, `(() => {
        const rect = document.querySelector(".inverterSpecs").getBoundingClientRect();
        return { x: rect.x + scrollX, y: rect.y + scrollY, width: rect.width, height: rect.height, scale: 1 };
      })()`);
      const qaDir = path.join(root, "tmp", "deye-hv-qa");
      fs.mkdirSync(qaDir, { recursive: true });
      const screenshot = await cdp.command("Page.captureScreenshot", { format: "png", clip, captureBeyondViewport: true });
      fs.writeFileSync(path.join(qaDir, "inverter-card.png"), Buffer.from(screenshot.data, "base64"));
      await evaluate(cdp, `(async () => {
        const html = window.LINE_ENERGY_REPORTS.reportMarkup("full");
        document.body.classList.add("reportMode");
        document.body.innerHTML = '<section id="reportView" class="reportView">' + html + '</section>';
        await Promise.all([...document.images].map((image) => image.decode().catch(() => {})));
        await document.fonts.ready;
      })()`);
      const pdf = await cdp.command("Page.printToPDF", { printBackground: true, preferCSSPageSize: true });
      fs.writeFileSync(path.join(qaDir, "deye-40k-full.pdf"), Buffer.from(pdf.data, "base64"));
      console.log("QA screenshot and full PDF saved to tmp/deye-hv-qa");
    }
    cdp.close();
    console.log("PASS: commercial cover, embedded archive save/reload/copy/import/export, Deye HV catalog and storage energy sizing in Chrome");
  } finally {
    chrome.kill();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
