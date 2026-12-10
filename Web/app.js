(function () {
  const data = window.SOLAR_DATA;
  const defaultBatteryModel = "W512100-L";
  // The public embed keeps contact fields disabled; its archive stays local to this browser.
  const publicEmbed = window.self !== window.top;
  if (publicEmbed) {
    ["objectAddress", "objectContact"].forEach((id) => {
      const field = document.getElementById(id);
      if (!field) return;
      field.value = "";
      field.disabled = true;
      const label = field.closest("label");
      if (label) label.style.display = "none";
    });
    const heading = document.querySelector(".inputs h2");
    if (heading) {
      const notice = document.createElement("p");
      notice.className = "fieldHint";
      notice.textContent = "Для расчёта нужны только технические параметры. Не вводите имя, телефон или точный адрес в другие поля. Для заявки используйте форму на сайте Line-Energy.";
      heading.after(notice);
    }
  }
  const months = ["Янв", "Фев", "Мар", "Апр", "Май", "Июн", "Июл", "Авг", "Сен", "Окт", "Ноя", "Дек"];
  const monthKeys = ["jan_pct", "feb_pct", "mar_pct", "apr_pct", "may_pct", "jun_pct", "jul_pct", "aug_pct", "sep_pct", "oct_pct", "nov_pct", "dec_pct"];

  const byId = (id) => document.getElementById(id);
  const num = (value, fallback = 0) => {
    const raw = String(value ?? "").replace(",", ".").trim();
    if (raw === "") return fallback;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : fallback;
  };
  const fmt = (value, digits = 0) => new Intl.NumberFormat("ru-RU", { maximumFractionDigits: digits }).format(value).replaceAll("\u00a0", " ").replaceAll("\u202f", " ");
  const money = (value) => `${fmt(value)} ₽`;
  const hasNumber = (value) => Number.isFinite(Number(value)) && Number(value) > 0;
  function formatCurrencyRub(value) {
    return hasNumber(value) ? `${fmt(Math.round(Number(value)))} ₽` : "";
  }
  function formatEnergyKwh(value, suffix = "кВт·ч") {
    return hasNumber(value) ? `${fmt(Number(value), Number(value) >= 100 ? 0 : 1)} ${suffix}` : "";
  }
  function formatPowerKw(value, unit = "кВт") {
    return hasNumber(value) ? `${fmt(Number(value), Number(value) >= 10 ? 1 : 2)} ${unit}` : "";
  }
  function formatPercent(value) {
    return hasNumber(value) ? `${fmt(Math.min(100, Number(value)), 0)} %` : "";
  }
  function formatDateRu(value) {
    const date = value instanceof Date ? value : new Date(value);
    return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString("ru-RU");
  }
  function formatProposalNumber(value) {
    const raw = String(value ?? "").trim();
    return raw || `LE-${new Date().toISOString().slice(0, 10).replaceAll("-", "")}`;
  }
  const notCalculated = "Не рассчитано";
  const requiredMetricValue = (value, formatter) => hasNumber(value) ? formatter(value) : notCalculated;
  const estimateOverrides = {};
  const estimateCustomRows = [];
  const estimateDeletedRows = new Set();
  let estimateCustomRowCounter = 1;
  let estimateInputTimer = 0;
  let currentProjectState = null;
  let activeProposalId = null;
  const proposalArchiveStorageKey = "lineEnergyProposalArchive";
  const proposalCounterStorageKey = "lineEnergyProposalCounter";
  const roofLayoutState = {
    activeSlope: 0,
    slopes: [],
    manual: false,
    panels: [],
    rails: [],
    selected: -1,
    selectedPanels: [],
    selectedRail: -1,
    dimensionHandles: [],
    dimensionEditorHandle: null,
    drag: null,
    draw: null,
    materials: null,
    aggregateMaterials: null,
    view3d: false,
  };
  const reportSectionDefs = [
    { key: "inputs", selector: ".inputs", label: "исходные данные" },
    { key: "summary", selector: ".summary", label: "итог расчета" },
    { key: "roof", selector: ".roofLayoutPanel", label: "чертёж кровли" },
    { key: "recommendations", selector: ".recommendations", label: "рекомендации" },
    { key: "panelSpecs", selector: ".panelSpecs", label: "данные панели" },
    { key: "inverterSpecs", selector: ".inverterSpecs", label: "данные инвертора" },
    { key: "estimate", selector: ".estimate", label: "смета" },
    { key: "chart", selector: ".chart", label: "график" },
    { key: "batteryGuide", selector: ".batteryGuidePanel", label: "подбор АКБ" },
    { key: "batteryRuntime", selector: ".backupAutonomyPanel", label: "автономность АКБ" },
    { key: "generatorCharging", selector: ".generatorChargingPanel", label: "подзарядка АКБ от генератора" },
    { key: "termsWarranty", selector: ".proposalTermsPanel", label: "условия и гарантии" },
    { key: "appendix", selector: ".appendixPanel", label: "памятка и FAQ" },
    { key: "economics", selector: ".economics", label: "экономика" },
  ];
  const completedProjectPhotos = [
    ["installation-1.jpg", "Инвертор Deye и напольная аккумуляторная батарея"],
    ["installation-2.jpg", "Установка инвертора и аккумулятора рядом с электрощитом"],
    ["installation-3.jpg", "Инвертор Deye с двумя аккумуляторными батареями"],
    ["installation-4.jpg", "Инвертор Deye с тремя аккумуляторами и распределительным щитом"],
    ["installation-5.jpg", "Система резервного питания с инвертором и аккумулятором"],
  ];
  const proposalTermFields = [
    ["deliveryTime", "termsDeliveryTime"], ["installationTime", "termsInstallationTime"],
    ["paymentTerms", "termsPayment"], ["equipmentWarranty", "termsEquipmentWarranty"],
    ["installationWarranty", "termsInstallationWarranty"], ["includedWorks", "termsIncludedWorks"],
    ["excludedWorks", "termsExcludedWorks"], ["surveyRequired", "termsSurvey"],
  ];
  let proposalTermsMode = null;
  const costPrice = (code, fallback = 0) => {
    const row = (data.costs || []).find((item) => item.code === code);
    return num(row?.unit_price_rub, fallback);
  };
  const equipmentName = (row) => {
    if (!row.brand) return row.model || "";
    if (String(row.model || "").toLowerCase().startsWith(String(row.brand).toLowerCase())) return row.model;
    return `${row.brand} ${row.model}`;
  };
  const escapeHtml = (value) => String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

  const els = {
    region: byId("region"),
    monthlyConsumption: byId("monthlyConsumption"),
    objectAddress: byId("objectAddress"),
    objectContact: byId("objectContact"),
    systemMode: byId("systemMode"),
    tariffRetail: byId("tariffRetail"),
    tariffDay: byId("tariffDay"),
    tariffNight: byId("tariffNight"),
    tariffExport: byId("tariffExport"),
    includeDayNightBenefit: byId("includeDayNightBenefit"),
    includeMicrogenerationBenefit: byId("includeMicrogenerationBenefit"),
    hasBidirectionalMetering: byId("hasBidirectionalMetering"),
    hasMicrogenerationConnection: byId("hasMicrogenerationConnection"),
    targetCoverage: byId("targetCoverage"),
    roofType: byId("roofType"),
    roofMainTilt: byId("roofMainTilt"),
    roofMainTiltLabel: byId("roofMainTiltLabel"),
    roofSlopeCount: byId("roofSlopeCount"),
    roof1PanelCount: byId("roof1PanelCount"),
    roof1Share: byId("roof1Share"),
    roof1Tilt: byId("roof1Tilt"),
    roof1Azimuth: byId("roof1Azimuth"),
    roof1Connection: byId("roof1Connection"),
    roof1StringsPerMppt: byId("roof1StringsPerMppt"),
    roof2PanelCount: byId("roof2PanelCount"),
    roof2Share: byId("roof2Share"),
    roof2Tilt: byId("roof2Tilt"),
    roof2Azimuth: byId("roof2Azimuth"),
    roof2Connection: byId("roof2Connection"),
    roof2StringsPerMppt: byId("roof2StringsPerMppt"),
    roof3PanelCount: byId("roof3PanelCount"),
    roof3Share: byId("roof3Share"),
    roof3Tilt: byId("roof3Tilt"),
    roof3Azimuth: byId("roof3Azimuth"),
    roof3Connection: byId("roof3Connection"),
    roof3StringsPerMppt: byId("roof3StringsPerMppt"),
    roof4PanelCount: byId("roof4PanelCount"),
    roof4Share: byId("roof4Share"),
    roof4Tilt: byId("roof4Tilt"),
    roof4Azimuth: byId("roof4Azimuth"),
    roof4Connection: byId("roof4Connection"),
    roof4StringsPerMppt: byId("roof4StringsPerMppt"),
    panel: byId("panel"),
    inverterBrand: byId("inverterBrand"),
    inverterType: byId("inverterType"),
    inverterPhase: byId("inverterPhase"),
    inverter: byId("inverter"),
    manualMaxPvVoltage: byId("manualMaxPvVoltage"),
    manualMpptMin: byId("manualMpptMin"),
    manualMpptMax: byId("manualMpptMax"),
    manualMpptCount: byId("manualMpptCount"),
    manualStringsPerMppt: byId("manualStringsPerMppt"),
    manualMaxInputCurrent: byId("manualMaxInputCurrent"),
    manualMaxShortCurrent: byId("manualMaxShortCurrent"),
    manualMaxPvPower: byId("manualMaxPvPower"),
    manualStartupVoltage: byId("manualStartupVoltage"),
    battery: byId("battery"),
    batteryQty: byId("batteryQty"),
    selfShare: byId("selfShare"),
    dayShare: byId("dayShare"),
    mountingReserve: byId("mountingReserve"),
    systemSize: byId("systemSize"),
    panelCount: byId("panelCount"),
    stringCountMetric: byId("stringCountMetric"),
    annualGeneration: byId("annualGeneration"),
    winterGeneration: byId("winterGeneration"),
    winterCoverage: byId("winterCoverage"),
    roofFactor: byId("roofFactor"),
    payback: byId("payback"),
    paybackMetric: byId("paybackMetric"),
    statusNote: byId("statusNote"),
    recommendationsList: byId("recommendationsList"),
    panelSpecsTable: byId("panelSpecsTable"),
    panelPhotoBox: byId("panelPhotoBox"),
    panelPhoto: byId("panelPhoto"),
    panelPhotoCaption: byId("panelPhotoCaption"),
    batterySpecsTable: byId("batterySpecsTable"),
    batteryPhotoBox: byId("batteryPhotoBox"),
    batteryPhoto: byId("batteryPhoto"),
    batteryPhotoCaption: byId("batteryPhotoCaption"),
    inverterSpecsTable: byId("inverterSpecsTable"),
    inverterPhotoBox: byId("inverterPhotoBox"),
    inverterPhoto: byId("inverterPhoto"),
    inverterPhotoCaption: byId("inverterPhotoCaption"),
    estimateTable: byId("estimateTable"),
    economicsTable: byId("economicsTable"),
    chart: byId("generationChart"),
    generationSurplusSummary: byId("generationSurplusSummary"),
    tariffEfficiencyBlock: byId("tariffEfficiencyBlock"),
    appendixContent: byId("appendixContent"),
    layoutRoofShape: byId("layoutRoofShape"),
    layoutRoofWidth: byId("layoutRoofWidth"),
    layoutRoofTopWidth: byId("layoutRoofTopWidth"),
    layoutRoofTopOffset: byId("layoutRoofTopOffset"),
    layoutRoofHeight: byId("layoutRoofHeight"),
    layoutPanelOrientation: byId("layoutPanelOrientation"),
    layoutSlopeTilt: byId("layoutSlopeTilt"),
    layoutSlopeAzimuth: byId("layoutSlopeAzimuth"),
    layoutSetback: byId("layoutSetback"),
    layoutGap: byId("layoutGap"),
    layoutPanelOverhang: byId("layoutPanelOverhang"),
    layoutMaxPanels: byId("layoutMaxPanels"),
    layoutProfileLength: byId("layoutProfileLength"),
    layoutCableType: byId("layoutCableType"),
    layoutCableLength: byId("layoutCableLength"),
    layoutSlopeTabs: byId("layoutSlopeTabs"),
    layoutAddSlopeBtn: byId("layoutAddSlopeBtn"),
    layoutAutoBtn: byId("layoutAutoBtn"),
    layoutManualBtn: byId("layoutManualBtn"),
    layoutAddPanelBtn: byId("layoutAddPanelBtn"),
    layoutAddRailBtn: byId("layoutAddRailBtn"),
    layoutPvInput: byId("layoutPvInput"),
    layoutMpptInfo: byId("layoutMpptInfo"),
    layoutMakeStringBtn: byId("layoutMakeStringBtn"),
    layoutClearStringBtn: byId("layoutClearStringBtn"),
    layoutAlignPanelsBtn: byId("layoutAlignPanelsBtn"),
    layoutRotatePanelBtn: byId("layoutRotatePanelBtn"),
    layout3dToggleBtn: byId("layout3dToggleBtn"),
    layoutDeletePanelBtn: byId("layoutDeletePanelBtn"),
    layoutClearBtn: byId("layoutClearBtn"),
    applyLayoutToSlopeBtn: byId("applyLayoutToSlopeBtn"),
    roofLayoutCanvas: byId("roofLayoutCanvas"),
    roof3dPanel: byId("roof3dPanel"),
    roof3dCanvas: byId("roof3dCanvas"),
    roof3dSeason: byId("roof3dSeason"),
    roof3dTime: byId("roof3dTime"),
    roof3dSummary: byId("roof3dSummary"),
    dimensionEditor: byId("dimensionEditor"),
    dimensionEditorInput: byId("dimensionEditorInput"),
    roofLayoutMetrics: byId("roofLayoutMetrics"),
    roofLayoutNote: byId("roofLayoutNote"),
    reportModeStandard: byId("reportModeStandard"),
    reportModeEngineering: byId("reportModeEngineering"),
    printCompanyContacts: byId("printCompanyContacts"),
    exportStatus: byId("exportStatus"),
    saveProposalBtn: byId("saveProposalBtn"),
    archiveToggleBtn: byId("archiveToggleBtn"),
    exportProposalsBtn: byId("exportProposalsBtn"),
    importProposalsBtn: byId("importProposalsBtn"),
    proposalImportFile: byId("proposalImportFile"),
    proposalArchivePanel: byId("proposalArchivePanel"),
    proposalArchiveTable: byId("proposalArchiveTable"),
    archiveCloseBtn: byId("archiveCloseBtn"),
    generatorChargingPanel: byId("generatorChargingPanel"),
    generatorChargingEnabled: byId("generatorChargingEnabled"),
    includeGeneratorInEstimate: byId("includeGeneratorInEstimate"),
    generatorEstimateName: byId("generatorEstimateName"),
    generatorEstimatePrice: byId("generatorEstimatePrice"),
    generatorRatedPowerKw: byId("generatorRatedPowerKw"),
    generatorContinuousLoadPercent: byId("generatorContinuousLoadPercent"),
    generatorType: byId("generatorType"),
    generatorPhases: byId("generatorPhases"),
    batteryCurrentSocPercent: byId("batteryCurrentSocPercent"),
    batteryTargetSocPercent: byId("batteryTargetSocPercent"),
    batteryChargingVoltageV: byId("batteryChargingVoltageV"),
    batteryChargeCurrentA: byId("batteryChargeCurrentA"),
    houseAverageLoadW: byId("houseAverageLoadW"),
    backupLoadSource: byId("backupLoadSource"),
    backupAutonomyPanel: byId("backupAutonomyPanel"),
    backupAverageLoadKw: byId("backupAverageLoadKw"),
    backupDailyConsumptionKwh: byId("backupDailyConsumptionKwh"),
    backupRuntimeResult: byId("backupRuntimeResult"),
    dailyBackupSizing: byId("dailyBackupSizing"),
    dailyBackupKwh: byId("dailyBackupKwh"),
    dailyBackupPeakKw: byId("dailyBackupPeakKw"),
    dailyBackupPhaseKw: byId("dailyBackupPhaseKw"),
    dailyBackupPhaseField: byId("dailyBackupPhaseField"),
    dailyBackupResult: byId("dailyBackupResult"),
    applyDailyBackupBtn: byId("applyDailyBackupBtn"),
    storageEnergyPanel: byId("storageEnergyPanel"),
    storageLoadSource: byId("storageLoadSource"),
    storageAverageLoadKw: byId("storageAverageLoadKw"),
    storageDailyKwh: byId("storageDailyKwh"),
    storageTargetHours: byId("storageTargetHours"),
    storageInitialSoc: byId("storageInitialSoc"),
    storageDod: byId("storageDod"),
    storageEfficiency: byId("storageEfficiency"),
    storageReserve: byId("storageReserve"),
    storageAuxiliaryKw: byId("storageAuxiliaryKw"),
    storageEnergyResults: byId("storageEnergyResults"),
    storageRuntimeTable: byId("storageRuntimeTable"),
    applyStorageQuantityBtn: byId("applyStorageQuantityBtn"),
    backupApplianceTable: byId("backupApplianceTable"),
    backupLoadSummary: byId("backupLoadSummary"),
    backupNormalMinKwh: byId("backupNormalMinKwh"),
    backupNormalMaxKwh: byId("backupNormalMaxKwh"),
    backupEconomyKwh: byId("backupEconomyKwh"),
    showBatteryComparison: byId("showBatteryComparison"),
    batteryComparisonDod: byId("batteryComparisonDod"),
    batteryComparisonEfficiency: byId("batteryComparisonEfficiency"),
    batteryComparisonReserve: byId("batteryComparisonReserve"),
    resetBackupRuntimeScenarios: byId("resetBackupRuntimeScenarios"),
    houseReservePowerW: byId("houseReservePowerW"),
    chargerEfficiencyPercent: byId("chargerEfficiencyPercent"),
    chargingProfileFactor: byId("chargingProfileFactor"),
    inverterMaxGeneratorChargeCurrentA: byId("inverterMaxGeneratorChargeCurrentA"),
    batteryMaxChargeCurrentA: byId("batteryMaxChargeCurrentA"),
    generatorInputSupported: byId("generatorInputSupported"),
    generatorDryContactSupported: byId("generatorDryContactSupported"),
    remoteStartSupported: byId("remoteStartSupported"),
    generatorAutoStartEnabled: byId("generatorAutoStartEnabled"),
    generatorStartSocPercent: byId("generatorStartSocPercent"),
    generatorStopSocPercent: byId("generatorStopSocPercent"),
    generatorWarmupSeconds: byId("generatorWarmupSeconds"),
    generatorCooldownSeconds: byId("generatorCooldownSeconds"),
    generatorMinimumRunMinutes: byId("generatorMinimumRunMinutes"),
    generatorControlType: byId("generatorControlType"),
    generatorChargingStatus: byId("generatorChargingStatus"),
    generatorChargingMetrics: byId("generatorChargingMetrics"),
    generatorChargingMessages: byId("generatorChargingMessages"),
    generatorChargingComparison: byId("generatorChargingComparison"),
    batteryRuntimeScenarios: byId("batteryRuntimeScenarios"),
    batteryComparisonTable: byId("batteryComparisonTable"),
  };

  function option(select, value, label) {
    const node = document.createElement("option");
    node.value = value;
    node.textContent = label;
    select.appendChild(node);
  }

  function addReportToggles() {
    reportSectionDefs.forEach((item) => {
      const panel = document.querySelector(item.selector);
      const title = panel?.querySelector("h2");
      if (!title || title.querySelector(".printToggle")) return;
      const label = document.createElement("label");
      label.className = "printToggle";
      label.title = `Добавить раздел «${item.label}» в PDF`;
      label.innerHTML = `<input id="printReport_${item.key}" type="checkbox" data-report-key="${item.key}" checked> Печатать`;
      title.appendChild(label);
    });
  }

  function addCollapseToggles() {
    document.querySelectorAll(".panel").forEach((panel) => {
      const title = panel.querySelector(":scope > h2");
      if (!title || title.querySelector(".collapseToggle")) return;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "collapseToggle";
      const initiallyCollapsed = panel.classList.contains("isCollapsed");
      button.textContent = initiallyCollapsed ? "+" : "−";
      button.title = initiallyCollapsed ? "Развернуть блок" : "Свернуть блок";
      button.setAttribute("aria-expanded", initiallyCollapsed ? "false" : "true");
      button.addEventListener("click", () => {
        const collapsed = panel.classList.toggle("isCollapsed");
        button.textContent = collapsed ? "+" : "−";
        button.title = collapsed ? "Развернуть блок" : "Свернуть блок";
        button.setAttribute("aria-expanded", collapsed ? "false" : "true");
      });
      title.insertBefore(button, title.firstChild);
    });
  }

  function reportEnabled(key) {
    const input = document.querySelector(`[data-report-key="${key}"]`);
    return !input || input.checked;
  }

  function reportSection(key, markup, className = "") {
    return reportEnabled(key) ? `<section class="reportSection ${className}" data-report-section="${escapeHtml(key)}">${markup}</section>` : "";
  }

  function reportPanelMarkup(selector) {
    const panel = document.querySelector(selector);
    if (!panel) return "";
    const clone = panel.cloneNode(true);
    clone.querySelectorAll(".printToggle, button, .calcActions, .layoutSlopeTabs, .dimensionEditor").forEach((node) => node.remove());
    clone.querySelectorAll("select").forEach((select) => {
      const text = select.selectedOptions?.[0]?.textContent || select.value;
      select.replaceWith(document.createTextNode(text));
    });
    clone.querySelectorAll("input").forEach((input) => {
      if (input.type === "checkbox") {
        input.replaceWith(document.createTextNode(input.checked ? "Да" : "Нет"));
      } else {
        input.replaceWith(document.createTextNode(input.value || input.placeholder || ""));
      }
    });
    clone.querySelectorAll("[id]").forEach((node) => node.removeAttribute("id"));
    return clone.innerHTML;
  }

  function fillSelects() {
    els.region.innerHTML = "";
    els.roofType.innerHTML = "";
    roofInputs().forEach((slope) => {
      slope.azimuth.innerHTML = "";
      slope.connection.innerHTML = "";
    });
    els.panel.innerHTML = "";
    els.inverterBrand.innerHTML = "";
    els.inverterType.innerHTML = "";
    els.inverterPhase.innerHTML = "";
    els.inverter.innerHTML = "";
    els.battery.innerHTML = "";

    data.regions.forEach((row) => option(els.region, row.region, regionLabel(row.region)));
    ["Metal tile", "Soft roof", "Standing seam", "Trapezoidal sheet", "Flat roof", "Ground mount"].forEach((value) => option(els.roofType, value, roofLabel(value)));
    roofInputs().forEach((slope) => {
      fillAzimuthSelect(slope.azimuth);
      fillConnectionSelect(slope.connection);
    });

    data.panels
      .filter((row) => num(row.power_stc_w) > 0)
      .sort((a, b) => {
        const brandCompare = String(a.brand || "").localeCompare(String(b.brand || ""), "ru");
        if (brandCompare) return brandCompare;
        const powerCompare = num(b.power_stc_w) - num(a.power_stc_w);
        if (powerCompare) return powerCompare;
        return String(a.model || "").localeCompare(String(b.model || ""), "ru");
      })
      .forEach((row) => option(els.panel, row.model, `${equipmentName(row)} · ${row.power_stc_w} Вт`));

    option(els.inverterBrand, "", "Все производители");
    inverterBrands().forEach((brand) => option(els.inverterBrand, brand, brand));
    [
      ["", "Все типы"],
      ["hybrid", "Гибридный"],
      ["grid", "Сетевой"],
    ].forEach(([value, label]) => option(els.inverterType, value, label));
    [
      ["", "Все фазы"],
      ["single-phase", "1 фаза"],
      ["three-phase", "3 фазы"],
    ].forEach(([value, label]) => option(els.inverterPhase, value, label));

    data.batteries.forEach((row) => option(els.battery, row.model,
      row.battery_voltage_class === "HV"
        ? `${equipmentName(row)} · ${fmt(num(row.nominal_energy_kwh), 1)} кВт·ч · HV (данные требуют подтверждения)`
        : equipmentName(row)));

    els.region.value = "Belgorod starter";
    setTariffInputsFromRegion();
    els.roof1Azimuth.value = "south";
    els.roof2Azimuth.value = "west";
    els.roof3Azimuth.value = "east";
    els.roof4Azimuth.value = "south-west";
    els.roof1Connection.value = "series";
    els.roof2Connection.value = "series";
    els.roof3Connection.value = "series";
    els.roof4Connection.value = "series";
    els.layoutSlopeAzimuth.innerHTML = "";
    fillAzimuthSelect(els.layoutSlopeAzimuth);
    els.layoutSlopeAzimuth.value = "south";
    setDefaultSelect(els.panel, "JKM575N-72HL4-BDV-F9");
    els.inverterBrand.value = "Deye";
    els.inverterType.value = "hybrid";
    els.inverterPhase.value = "single-phase";
    fillInverterModels("SUN-8K-SG05LP1-EU-AM2-P");
    setDefaultSelect(els.battery, defaultBatteryModel);
  }

  function currentBatteryModel(model) {
    return data.batteries.find((row) => row.previous_model === model)?.model || model;
  }

  function selectProjectBattery(model) {
    model = currentBatteryModel(model);
    els.battery.querySelector("option[data-archived-battery]")?.remove();
    const archived = data.archivedBatteries?.find((row) => row.model === model);
    if (archived) {
      option(els.battery, model, `${equipmentName(archived)} (из архива)`);
      const entry = els.battery.lastElementChild;
      entry.dataset.archivedBattery = "";
      entry.disabled = true;
    }
    setDefaultSelect(els.battery, defaultBatteryModel);
    setDefaultSelect(els.battery, model);
  }

  function inverterBrands() {
    return [...new Set(data.inverters.map((row) => row.brand).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b, "ru"));
  }

  function inverterType(row) {
    const brand = String(row.brand || "").toLowerCase();
    const series = String(row.series || "").toLowerCase();
    const model = String(row.model || "").toLowerCase();
    if (series.includes("grid")) return "grid";
    if (series.includes("hybrid")) return "hybrid";
    if (["anenji", "must", "powmr"].includes(brand)) return "hybrid";
    if (["growatt", "solis"].includes(brand) && /(sph|rhi|eh|xh|wit)/.test(`${series} ${model}`)) return "hybrid";
    return "";
  }

  function phaseLabel(value) {
    return {
      "single-phase": "1 фаза",
      "three-phase": "3 фазы",
    }[value] || value;
  }

  function selectedInverters() {
    return data.inverters
      .filter((row) => num(row.nominal_ac_power_w) > 0)
      .filter((row) => !els.inverterBrand.value || row.brand === els.inverterBrand.value)
      .filter((row) => !els.inverterType.value || inverterType(row) === els.inverterType.value)
      .filter((row) => !els.inverterPhase.value || row.phase === els.inverterPhase.value)
      .sort((a, b) => num(a.nominal_ac_power_w) - num(b.nominal_ac_power_w));
  }

  function fillInverterModels(preferredModel = els.inverter.value) {
    const rows = selectedInverters();
    els.inverter.innerHTML = "";
    if (!rows.length) {
      option(els.inverter, "", "Нет моделей под выбранные фильтры");
      return;
    }
    rows.forEach((row) => option(
      els.inverter,
      row.model,
      `${equipmentName(row)} · ${fmt(num(row.nominal_ac_power_w) / 1000, 1)} кВт · ${phaseLabel(row.phase)}${row.battery_voltage_class === "HV" ? " · HV АКБ" : ""}`
    ));
    if (rows.some((row) => row.model === preferredModel)) {
      els.inverter.value = preferredModel;
    } else if (rows.length) {
      els.inverter.value = rows[0].model;
    }
  }

  function roofInputs() {
    return [
      { name: "Скат 1", panels: els.roof1PanelCount, share: els.roof1Share, tilt: els.roof1Tilt, azimuth: els.roof1Azimuth, connection: els.roof1Connection, strings: els.roof1StringsPerMppt },
      { name: "Скат 2", panels: els.roof2PanelCount, share: els.roof2Share, tilt: els.roof2Tilt, azimuth: els.roof2Azimuth, connection: els.roof2Connection, strings: els.roof2StringsPerMppt },
      { name: "Скат 3", panels: els.roof3PanelCount, share: els.roof3Share, tilt: els.roof3Tilt, azimuth: els.roof3Azimuth, connection: els.roof3Connection, strings: els.roof3StringsPerMppt },
      { name: "Скат 4", panels: els.roof4PanelCount, share: els.roof4Share, tilt: els.roof4Tilt, azimuth: els.roof4Azimuth, connection: els.roof4Connection, strings: els.roof4StringsPerMppt },
    ];
  }

  function selectedRoofSlopeCount() {
    return Math.max(1, Math.min(4, Math.ceil(num(els.roofSlopeCount.value, 1))));
  }

  function updateRoofMainTiltLabel() {
    if (!els.roofMainTiltLabel) return;
    const flatInstall = ["Flat roof", "Ground mount"].includes(els.roofType.value);
    els.roofMainTiltLabel.textContent = flatInstall ? "Угол наклона панелей, °" : "Угол наклона кровли, °";
  }

  function syncPrimaryRoofInputs(summary = null) {
    updateRoofMainTiltLabel();
    const slopes = summary?.slopes || [];
    const firstTilt = slopes.length ? slopes[0].tilt : num(els.layoutSlopeTilt?.value, 35);
    if (els.roofMainTilt) els.roofMainTilt.value = Math.max(0, Math.min(90, num(firstTilt, 35)));
    els.roofSlopeCount.value = Math.max(1, Math.min(4, slopes.length || 1));
    roofInputs().forEach((input, index) => {
      const slope = slopes[index];
      input.panels.value = slope ? slope.panelCount : 0;
      input.share.value = slope ? 100 : 0;
      input.tilt.value = slope ? slope.tilt : 35;
      input.azimuth.value = slope ? slope.azimuth : input.azimuth.value;
      input.connection.value = "series";
      input.strings.value = slope ? slope.stringsPerMppt : 1;
    });
  }

  function updateRoofSlopeVisibility() {
    const count = selectedRoofSlopeCount();
    document.querySelectorAll(".roofSlope").forEach((node) => {
      node.hidden = num(node.dataset.slopeIndex) > count;
    });
  }

  function fillAzimuthSelect(select) {
    [
      ["south", "Юг"],
      ["south-east", "Юго-восток"],
      ["south-west", "Юго-запад"],
      ["east", "Восток"],
      ["west", "Запад"],
      ["north-east", "Северо-восток"],
      ["north-west", "Северо-запад"],
      ["north", "Север"],
    ].forEach(([value, label]) => option(select, value, label));
  }

  function fillConnectionSelect(select) {
    [
      ["series", "Последовательное"],
      ["parallel", "Параллельное"],
      ["series-parallel", "Последовательно-параллельное"],
    ].forEach(([value, label]) => option(select, value, label));
  }

  function plainClone(value) {
    return value == null ? value : JSON.parse(JSON.stringify(value));
  }

  function sourceValue(source, key, fallback = "") {
    const value = source?.[key];
    if (value && typeof value === "object" && "value" in value) return value.value;
    return value ?? fallback;
  }

  function defaultLayoutSlopeState(index = 0, options = {}) {
    return {
      name: `Скат ${index + 1}`,
      layoutRoofShape: "rectangle",
      layoutRoofWidth: 10,
      layoutRoofTopWidth: 6,
      layoutRoofTopOffset: 2,
      layoutRoofHeight: 6,
      layoutPanelOrientation: "portrait",
      layoutSlopeTilt: num(els.roofMainTilt?.value, 35),
      layoutSlopeAzimuth: index === 1 ? "west" : index === 2 ? "east" : "south",
      layoutSetback: 0.3,
      layoutGap: 0.03,
      layoutPanelOverhang: 0.2,
      layoutMaxPanels: "",
      layoutProfileLength: 3.5,
      layoutCableType: "2x6",
      layoutCableLength: 0,
      manual: Boolean(options.empty),
      panels: [],
      rails: [],
      selected: -1,
      selectedPanels: [],
      selectedRail: -1,
      materials: null,
      panelCount: 0,
      kwp: 0,
    };
  }

  function layoutControlValues() {
    return {
      layoutRoofShape: els.layoutRoofShape.value,
      layoutRoofWidth: els.layoutRoofWidth.value,
      layoutRoofTopWidth: els.layoutRoofTopWidth.value,
      layoutRoofTopOffset: els.layoutRoofTopOffset.value,
      layoutRoofHeight: els.layoutRoofHeight.value,
      layoutPanelOrientation: els.layoutPanelOrientation.value,
      layoutSlopeTilt: els.layoutSlopeTilt.value,
      layoutSlopeAzimuth: els.layoutSlopeAzimuth.value,
      layoutSetback: els.layoutSetback.value,
      layoutGap: els.layoutGap.value,
      layoutPanelOverhang: els.layoutPanelOverhang.value,
      layoutMaxPanels: els.layoutMaxPanels.value,
      layoutProfileLength: els.layoutProfileLength.value,
      layoutCableType: els.layoutCableType.value,
      layoutCableLength: els.layoutCableLength.value,
    };
  }

  function applyLayoutControlValues(slope) {
    Object.entries(layoutControlValues()).forEach(([key]) => {
      if (els[key]) els[key].value = slope[key] ?? defaultLayoutSlopeState()[key];
    });
  }

  function saveActiveLayoutSlope() {
    if (!roofLayoutState.slopes.length) return;
    const index = roofLayoutState.activeSlope;
    const slope = roofLayoutState.slopes[index] || defaultLayoutSlopeState(index);
    Object.assign(slope, layoutControlValues(), {
      name: `Скат ${index + 1}`,
      manual: roofLayoutState.manual,
      panels: plainClone(roofLayoutState.panels) || [],
      rails: plainClone(roofLayoutState.rails) || [],
      selected: roofLayoutState.selected,
      selectedPanels: plainClone(roofLayoutState.selectedPanels) || [],
      selectedRail: roofLayoutState.selectedRail,
      materials: plainClone(roofLayoutState.materials),
      panelCount: roofLayoutState.materials?.panels ?? roofLayoutState.panels.length,
      kwp: roofLayoutState.draw?.layout?.kwp ?? 0,
    });
    roofLayoutState.slopes[index] = slope;
  }

  function loadLayoutSlope(index) {
    const slope = roofLayoutState.slopes[index] || defaultLayoutSlopeState(index);
    roofLayoutState.activeSlope = index;
    applyLayoutControlValues(slope);
    roofLayoutState.manual = !!slope.manual;
    roofLayoutState.panels = plainClone(slope.panels) || [];
    roofLayoutState.rails = plainClone(slope.rails) || [];
    roofLayoutState.selected = slope.selected ?? -1;
    roofLayoutState.selectedPanels = plainClone(slope.selectedPanels) || [];
    roofLayoutState.selectedRail = slope.selectedRail ?? -1;
    roofLayoutState.drag = null;
    roofLayoutState.materials = plainClone(slope.materials);
    roofLayoutState.draw = null;
  }

  function renderLayoutSlopeTabs() {
    els.layoutSlopeTabs.innerHTML = roofLayoutState.slopes.map((slope, index) => {
      const count = num(slope.panelCount, slope.panels?.length || 0);
      return `<button type="button" class="layoutSlopeTab ${index === roofLayoutState.activeSlope ? "active" : ""}" data-slope-index="${index}">${slope.name || `Скат ${index + 1}`}${count ? ` · ${fmt(count)} пан.` : ""}</button>`;
    }).join("");
  }

  function resetLayoutSlopes() {
    roofLayoutState.activeSlope = 0;
    roofLayoutState.slopes = [defaultLayoutSlopeState(0)];
    roofLayoutState.aggregateMaterials = null;
    loadLayoutSlope(0);
    renderLayoutSlopeTabs();
  }

  function invalidateRoofLayoutMaterials() {
    roofLayoutState.materials = null;
    roofLayoutState.aggregateMaterials = null;
    roofLayoutState.slopes.forEach((slope) => {
      slope.materials = null;
      slope.panelCount = slope.panels?.length || 0;
      slope.kwp = 0;
    });
  }

  function switchLayoutSlope(index) {
    if (index === roofLayoutState.activeSlope) return;
    drawRoofLayout(selectedRows().panel);
    saveActiveLayoutSlope();
    loadLayoutSlope(index);
    renderLayoutSlopeTabs();
    safeCalculate();
  }

  function addLayoutSlope() {
    drawRoofLayout(selectedRows().panel);
    saveActiveLayoutSlope();
    const nextIndex = roofLayoutState.slopes.length;
    roofLayoutState.slopes.push(defaultLayoutSlopeState(nextIndex, { empty: true }));
    loadLayoutSlope(nextIndex);
    renderLayoutSlopeTabs();
    safeCalculate();
  }

  function setDefaultSelect(select, value) {
    if ([...select.options].some((item) => item.value === value)) {
      select.value = value;
    }
  }

  function roofLabel(value) {
    return {
      "Metal tile": "Металлочерепица",
      "Soft roof": "Мягкая кровля",
      "Standing seam": "Фальцевая кровля",
      "Trapezoidal sheet": "Профлист",
      "Flat roof": "Плоская кровля",
      "Ground mount": "Наземная установка",
    }[value] || value;
  }

  function regionLabel(value) {
    return {
      "Moscow starter": "Москва",
      "Saint Petersburg starter": "Санкт-Петербург",
      "Krasnodar starter": "Краснодар",
      "Rostov-on-Don starter": "Ростов-на-Дону",
      "Yekaterinburg starter": "Екатеринбург",
      "Crimea starter": "Крым",
      "Belgorod starter": "Белгород",
      "Voronezh starter": "Воронеж",
      "Kursk starter": "Курск",
      "Lipetsk starter": "Липецк",
      "Tambov starter": "Тамбов",
      "Tula starter": "Тула",
      "Ryazan starter": "Рязань",
      "Nizhny Novgorod starter": "Нижний Новгород",
      "Kazan starter": "Казань",
      "Samara starter": "Самара",
      "Saratov starter": "Саратов",
      "Volgograd starter": "Волгоград",
      "Stavropol starter": "Ставрополь",
      "Sochi starter": "Сочи",
      "Novosibirsk starter": "Новосибирск",
      "Chelyabinsk starter": "Челябинск",
      "Perm starter": "Пермь",
      "Ufa starter": "Уфа",
      "Kaliningrad starter": "Калининград",
    }[value] || value;
  }

  function azimuthLabel(value) {
    return {
      "south": "Юг",
      "south-east": "Юго-восток",
      "south-west": "Юго-запад",
      "east": "Восток",
      "west": "Запад",
      "north-east": "Северо-восток",
      "north-west": "Северо-запад",
      "north": "Север",
    }[value] || value;
  }

  function connectionLabel(value) {
    return {
      "series": "последовательное",
      "parallel": "параллельное",
      "series-parallel": "последовательно-параллельное",
    }[value] || value;
  }

  function clampPercent(value, fallback) {
    return Math.max(0, Math.min(100, num(value, fallback)));
  }

  function singleRoofFactor(tiltValue, azimuthValue) {
    const tilt = Math.max(0, Math.min(90, num(tiltValue, 35)));
    const orientationFactor = {
      "south": 1,
      "south-east": 0.96,
      "south-west": 0.96,
      "east": 0.88,
      "west": 0.88,
      "north-east": 0.75,
      "north-west": 0.75,
      "north": 0.6,
    }[azimuthValue] || 1;
    let tiltFactor = 1 - Math.min(Math.abs(tilt - 35) * 0.0045, 0.28);
    if (tilt <= 5) tiltFactor = 0.9;
    if (tilt >= 75) tiltFactor = Math.min(tiltFactor, 0.78);
    return {
      factor: Math.max(0.45, orientationFactor * tiltFactor),
      tilt,
      orientation: azimuthLabel(azimuthValue),
      orientationFactor,
      tiltFactor,
    };
  }

  function roofSlope(name, panelInput, shareInput, tiltInput, azimuthInput, connectionInput, stringsInput) {
    const base = singleRoofFactor(tiltInput.value, azimuthInput.value);
    return {
      name,
      panelCount: Math.max(0, Math.ceil(num(panelInput.value, 0))),
      share: clampPercent(shareInput.value, name === "Скат 1" ? 100 : 0),
      connection: connectionInput.value,
      connectionText: connectionLabel(connectionInput.value),
      stringsPerMppt: Math.max(1, Math.ceil(num(stringsInput.value, 1))),
      ...base,
    };
  }

  function roofYieldFactor() {
    const slopes = roofInputs()
      .slice(0, selectedRoofSlopeCount())
      .map((slope) => roofSlope(slope.name, slope.panels, slope.share, slope.tilt, slope.azimuth, slope.connection, slope.strings));
    const manualPanelTotal = slopes.reduce((sum, slope) => sum + slope.panelCount, 0);
    const active = manualPanelTotal > 0 ? slopes.filter((slope) => slope.panelCount > 0) : slopes.filter((slope) => slope.share > 0);
    const weighted = active.length ? active : [slopes[0]];
    const totalShare = manualPanelTotal > 0 ? manualPanelTotal : weighted.reduce((sum, slope) => sum + slope.share, 0) || 100;
    const factor = weighted.reduce((sum, slope) => sum + slope.factor * (manualPanelTotal > 0 ? slope.panelCount : slope.share || 100), 0) / totalShare;
    const label = weighted.map((slope) => {
      const basis = manualPanelTotal > 0 ? `${slope.panelCount} пан.` : `${fmt(slope.share || 100)}%`;
      return `${slope.name}: ${basis}, ${slope.orientation}, ${fmt(slope.tilt)}°, ${slope.connectionText}, ${slope.stringsPerMppt} стр./MPPT`;
    }).join("; ");
    return {
      factor,
      slopes,
      active: weighted,
      totalShare,
      manualPanelTotal,
      label,
    };
  }

  function selectedRows() {
    return {
      region: data.regions.find((row) => row.region === els.region.value) || data.regions[0],
      monthlyProfile: data.monthlyProfiles.find((row) => row.region === els.region.value) || data.monthlyProfiles[0],
      tariff: data.tariffs.find((row) => row.region === els.region.value) || data.tariffs[0],
      panel: data.panels.find((row) => row.model === els.panel.value) || data.panels[0],
      inverter: data.inverters.find((row) => row.model === els.inverter.value) || selectedInverters()[0] || data.inverters[0],
      battery: data.batteries.find((row) => row.model === els.battery.value)
        || data.archivedBatteries?.find((row) => row.model === els.battery.value)
        || data.batteries[0],
      systemMode: els.systemMode?.value || "auto",
    };
  }

  function projectInputData() {
    if (publicEmbed) return { objectAddress: "", objectContact: "" };
    return {
      objectAddress: String(els.objectAddress?.value || "").trim(),
      objectContact: String(els.objectContact?.value || "").trim(),
    };
  }

  function readProposalArchive() {
    if (window.LINE_ENERGY_PRIVATE_ARCHIVE) return window.LINE_ENERGY_PRIVATE_ARCHIVE.read();
    try {
      const parsed = JSON.parse(localStorage.getItem(proposalArchiveStorageKey) || "[]");
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }

  async function writeProposalArchive(items) {
    if (window.LINE_ENERGY_PRIVATE_ARCHIVE) {
      await window.LINE_ENERGY_PRIVATE_ARCHIVE.write(items);
      return;
    }
    localStorage.setItem(proposalArchiveStorageKey, JSON.stringify(items));
  }

  function setProposalArchiveVisible(visible) {
    if (!els.proposalArchivePanel || !els.archiveToggleBtn) return;
    els.proposalArchivePanel.hidden = !visible;
    els.archiveToggleBtn.textContent = visible ? "Скрыть архив КП" : "Показать архив КП";
    els.archiveToggleBtn.setAttribute("aria-expanded", String(visible));
  }

  let archiveActionPending = false;
  async function runArchiveAction(action, pendingMessage = "Сохранение…") {
    if (archiveActionPending) return;
    archiveActionPending = true;
    const buttons = document.querySelectorAll('#saveProposalBtn, #importProposalsBtn, #archiveToggleBtn, [data-proposal-action]');
    buttons.forEach((button) => { button.disabled = true; });
    if (els.exportStatus) {
      els.exportStatus.classList.remove("cabinetArchiveError");
      els.exportStatus.textContent = pendingMessage;
    }
    try { await action(); }
    catch (error) {
      if (els.exportStatus) {
        els.exportStatus.classList.add("cabinetArchiveError");
        els.exportStatus.textContent = error.message || "Не удалось сохранить КП. Расчёт остаётся на странице.";
      }
    } finally {
      buttons.forEach((button) => { button.disabled = false; });
      archiveActionPending = false;
    }
  }

  async function nextProposalNumber() {
    if (window.LINE_ENERGY_PRIVATE_ARCHIVE) return window.LINE_ENERGY_PRIVATE_ARCHIVE.nextNumber();
    const dateKey = new Date().toISOString().slice(0, 10).replaceAll("-", "");
    let state = {};
    try {
      state = JSON.parse(localStorage.getItem(proposalCounterStorageKey) || "{}");
    } catch (_) {
      state = {};
    }
    const seq = state.date === dateKey ? num(state.seq, 0) + 1 : 1;
    localStorage.setItem(proposalCounterStorageKey, JSON.stringify({ date: dateKey, seq }));
    return `LE-${dateKey}-${String(seq).padStart(3, "0")}`;
  }

  function activeProposalNumber() {
    if (!activeProposalId) return "";
    return readProposalArchive().find((item) => item.id === activeProposalId)?.number || "";
  }

  function captureControlValues() {
    const values = {};
    document.querySelectorAll("input[id], select[id], textarea[id]").forEach((node) => {
      if (node.type === "file") return;
      values[node.id] = {
        type: node.type || node.tagName.toLowerCase(),
        value: publicEmbed && ["objectAddress", "objectContact"].includes(node.id) ? "" : node.value,
        checked: !!node.checked,
      };
    });
    return values;
  }

  function restoreControlValues(values = {}, createdAt = null) {
    Object.entries({ printBackupSummary: true, printBackupAppliances: true, printBackupScenarios: false,
      printBackupComparison: false, printBackupAdvice: false, printReport_batteryRuntime: true,
      printCompletedProjects: true }).forEach(([id, checked]) => {
      if (!values[id] && byId(id)) byId(id).checked = checked;
    });
    const applyValue = (node, state) => {
      if (!node || !state) return;
      if (publicEmbed && ["objectAddress", "objectContact"].includes(node.id)) {
        node.value = "";
        return;
      }
      if (node.type === "checkbox" || node.type === "radio") {
        node.checked = !!state.checked;
      } else {
        node.value = state.value ?? "";
      }
    };
    Object.entries(values).forEach(([id, state]) => {
      if (id === "inverter" || id === "battery") return;
      applyValue(byId(id), state);
    });
    fillInverterModels(values.inverter?.value);
    Object.entries(values).forEach(([id, state]) => {
      if (id !== "battery") applyValue(byId(id), state);
    });
    selectProjectBattery(values.battery?.value ?? els.battery.value);
    restoreProposalTerms(values, createdAt);
  }

  function captureRoofArchiveState() {
    saveActiveLayoutSlope();
    return {
      activeSlope: roofLayoutState.activeSlope,
      slopes: plainClone(roofLayoutState.slopes),
      manual: roofLayoutState.manual,
      panels: plainClone(roofLayoutState.panels),
      rails: plainClone(roofLayoutState.rails),
      materials: plainClone(roofLayoutState.materials),
      aggregateMaterials: plainClone(roofLayoutState.aggregateMaterials),
      view3d: roofLayoutState.view3d,
    };
  }

  function restoreRoofArchiveState(snapshot = {}) {
    roofLayoutState.activeSlope = Math.max(0, num(snapshot.activeSlope, 0));
    roofLayoutState.slopes = Array.isArray(snapshot.slopes) && snapshot.slopes.length
      ? plainClone(snapshot.slopes)
      : [defaultLayoutSlopeState(0)];
    roofLayoutState.manual = !!snapshot.manual;
    roofLayoutState.panels = plainClone(snapshot.panels) || [];
    roofLayoutState.rails = plainClone(snapshot.rails) || [];
    roofLayoutState.materials = plainClone(snapshot.materials);
    roofLayoutState.aggregateMaterials = plainClone(snapshot.aggregateMaterials);
    roofLayoutState.view3d = !!snapshot.view3d;
    roofLayoutState.selected = -1;
    roofLayoutState.selectedPanels = [];
    roofLayoutState.selectedRail = -1;
    roofLayoutState.drag = null;
    roofLayoutState.draw = null;
    loadLayoutSlope(Math.min(roofLayoutState.activeSlope, roofLayoutState.slopes.length - 1));
  }

  function captureEstimateArchiveState() {
    return {
      overrides: plainClone(estimateOverrides) || {},
      customRows: plainClone(estimateCustomRows) || [],
      deletedRows: Array.from(estimateDeletedRows),
      customRowCounter: estimateCustomRowCounter,
    };
  }

  function restoreEstimateArchiveState(snapshot = {}) {
    Object.keys(estimateOverrides).forEach((key) => delete estimateOverrides[key]);
    Object.assign(estimateOverrides, plainClone(snapshot.overrides) || {});
    estimateCustomRows.splice(0, estimateCustomRows.length, ...(plainClone(snapshot.customRows) || []));
    estimateDeletedRows.clear();
    (snapshot.deletedRows || []).forEach((id) => estimateDeletedRows.add(id));
    const maxCustom = estimateCustomRows.reduce((max, row) => {
      const match = String(row.id || "").match(/custom-(\d+)/);
      return Math.max(max, match ? num(match[1]) : 0);
    }, 0);
    estimateCustomRowCounter = Math.max(num(snapshot.customRowCounter, 1), maxCustom + 1, 1);
  }

  function proposalMetadata(number, existing = null) {
    const state = currentProjectState;
    const rows = selectedRows();
    const projectInputs = projectInputData();
    const estimate = state?.estimate || [];
    return {
      id: existing?.id || `proposal-${Date.now()}-${Math.random().toString(16).slice(2)}`,
      number,
      createdAt: existing?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      address: projectInputs.objectAddress,
      contact: projectInputs.objectContact,
      region: regionLabel(rows.region?.region || ""),
      systemType: state?.systemType || effectiveSystemType(rows, rows.inverter),
      panelPowerKw: num(state?.standard?.kwp),
      inverter: state?.selectedInverter ? equipmentName(state.selectedInverter) : equipmentName(rows.inverter),
      battery: state?.selectedBattery ? `${equipmentName(state.selectedBattery)} × ${state.batteryQuantity || 0}` : equipmentName(rows.battery),
      total: estimateTotal(estimate),
      status: state?.validationStatus || "UNKNOWN",
    };
  }

  function captureProposalSnapshot(number, existing = null) {
    return {
      ...proposalMetadata(number, existing),
      snapshotVersion: 1,
      controls: captureControlValues(),
      roof: captureRoofArchiveState(),
      estimateState: captureEstimateArchiveState(),
      reportFormat: document.querySelector('input[name="reportModeChoice"]:checked')?.value || "standard",
    };
  }

  function renderProposalArchive() {
    if (!els.proposalArchiveTable) return;
    const proposals = readProposalArchive().sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
    if (!proposals.length) {
      els.proposalArchiveTable.innerHTML = `<tbody><tr><td>Пока нет сохранённых КП. Нажмите «Сохранить КП», чтобы добавить первый расчёт.</td></tr></tbody>`;
      return;
    }
    const rows = proposals.map((item) => `<tr>
      <td><strong>${escapeHtml(item.number || "")}</strong></td>
      <td>${formatDateRu(item.updatedAt)}</td>
      <td>${escapeHtml(item.region || "")}</td>
      <td>${escapeHtml(item.address || "Адрес не указан")}</td>
      <td>${escapeHtml(item.contact || "Контакт не указан")}</td>
      <td>${item.panelPowerKw ? `${fmt(item.panelPowerKw, 2)} кВтп` : "-"}</td>
      <td>${money(item.total || 0)}</td>
      <td><div class="archiveActions">
        <button type="button" class="secondaryBtn" data-proposal-action="open" data-proposal-id="${escapeHtml(item.id)}">Открыть</button>
        <button type="button" class="secondaryBtn" data-proposal-action="copy" data-proposal-id="${escapeHtml(item.id)}">Копия</button>
        <button type="button" class="secondaryBtn" data-proposal-action="delete" data-proposal-id="${escapeHtml(item.id)}">Удалить</button>
      </div></td>
    </tr>`).join("");
    els.proposalArchiveTable.innerHTML = `<thead><tr>
      <th>№ КП</th><th>Изменено</th><th>Регион</th><th>Адрес</th><th>Контакт</th><th>Мощность</th><th>Сумма</th><th></th>
    </tr></thead><tbody>${rows}</tbody>`;
  }

  async function saveCurrentProposal({ copy = false } = {}) {
    safeCalculate();
    const archive = readProposalArchive();
    const existing = !copy && activeProposalId ? archive.find((item) => item.id === activeProposalId) : null;
    const number = existing?.number || await nextProposalNumber();
    const proposal = captureProposalSnapshot(number, existing);
    const next = existing
      ? archive.map((item) => item.id === existing.id ? proposal : item)
      : [proposal, ...archive];
    await writeProposalArchive(next);
    activeProposalId = proposal.id;
    renderProposalArchive();
    setProposalArchiveVisible(true);
    if (els.exportStatus) els.exportStatus.textContent = `Сохранено КП ${proposal.number}`;
    return proposal;
  }

  function openProposal(id) {
    const proposal = readProposalArchive().find((item) => item.id === id);
    if (!proposal) return;
    activeProposalId = proposal.id;
    restoreEstimateArchiveState(proposal.estimateState);
    ["inverter", "battery"].forEach((key) => {
      if (estimateOverrides[key]?.unitPrice !== undefined && !estimateOverrides[key].equipmentModel) {
        estimateOverrides[key].equipmentModel = proposal.controls?.[key]?.value;
      }
    });
    if (estimateOverrides.battery?.equipmentModel) {
      estimateOverrides.battery.equipmentModel = currentBatteryModel(estimateOverrides.battery.equipmentModel);
    }
    restoreControlValues(proposal.controls, proposal.createdAt);
    restoreRoofArchiveState(proposal.roof);
    if (proposal.reportFormat) {
      const reportInput = Array.from(document.querySelectorAll('input[name="reportModeChoice"]'))
        .find((input) => input.value === proposal.reportFormat);
      if (reportInput) {
        reportInput.checked = true;
        localStorage.setItem(reportFormatStorageKey, proposal.reportFormat);
      }
    }
    safeCalculate();
    renderProposalArchive();
    setProposalArchiveVisible(true);
    if (els.exportStatus) els.exportStatus.textContent = `Открыто КП ${proposal.number}`;
  }

  async function deleteProposal(id) {
    const proposal = readProposalArchive().find((item) => item.id === id);
    if (!proposal) return;
    if (!confirm(`Удалить КП ${proposal.number}?`)) {
      if (els.exportStatus) els.exportStatus.textContent = "";
      return;
    }
    await writeProposalArchive(readProposalArchive().filter((item) => item.id !== id));
    if (activeProposalId === id) activeProposalId = null;
    renderProposalArchive();
    if (els.exportStatus) els.exportStatus.textContent = `Удалено КП ${proposal.number}`;
  }

  async function copyProposal(id) {
    const proposal = readProposalArchive().find((item) => item.id === id);
    if (!proposal) return;
    const clone = {
      ...plainClone(proposal),
      id: `proposal-${Date.now()}-${Math.random().toString(16).slice(2)}`,
      number: await nextProposalNumber(),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    await writeProposalArchive([clone, ...readProposalArchive()]);
    openProposal(clone.id);
    if (els.exportStatus) els.exportStatus.textContent = `Создана и открыта копия ${clone.number}`;
  }

  function exportProposalArchive() {
    const archive = window.LINE_ENERGY_PRIVATE_ARCHIVE
      ? window.LINE_ENERGY_PRIVATE_ARCHIVE.exportItems() : readProposalArchive();
    const payload = {
      app: "Line-Energy Solar Designer",
      version: 1,
      exportedAt: new Date().toISOString(),
      proposals: archive,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `line-energy-kp-archive-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(link.href);
  }

  function importProposalArchive(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const parsed = JSON.parse(String(reader.result || ""));
        const imported = Array.isArray(parsed) ? parsed : parsed.proposals;
        if (!Array.isArray(imported)) throw new Error("Invalid archive");
        const current = readProposalArchive();
        const byId = new Map(current.map((item) => [item.id, item]));
        imported.forEach((item) => {
          if (!item?.id) item.id = `proposal-${Date.now()}-${Math.random().toString(16).slice(2)}`;
          byId.set(item.id, item);
        });
        await writeProposalArchive(Array.from(byId.values()));
        renderProposalArchive();
        setProposalArchiveVisible(true);
        if (els.exportStatus) els.exportStatus.textContent = `Импортировано КП: ${imported.length}`;
      } catch (error) {
        alert(window.LINE_ENERGY_PRIVATE_ARCHIVE ? error.message : "Не удалось импортировать архив КП. Проверьте JSON-файл.");
      } finally {
        if (els.proposalImportFile) els.proposalImportFile.value = "";
      }
    };
    reader.readAsText(file, "utf-8");
  }

  function publicDataStatus(row) {
    const status = String(row?.data_status || "").toLowerCase();
    if (!status) return "UNKNOWN";
    if (status.includes("verified")) return "PASS";
    if (status.includes("manual")) return "WARNING";
    if (status.includes("needs") || status.includes("seed") || status.includes("review")) return "UNKNOWN";
    return "UNKNOWN";
  }

  function statusLabel(status) {
    return {
      PASS: "Проверено",
      WARNING: "Требует внимания",
      ERROR: "Ошибка конфигурации",
      UNKNOWN: "Нет подтвержденных данных",
    }[status] || "Нет подтвержденных данных";
  }

  function mergeStatus(statuses) {
    if (statuses.includes("ERROR")) return "ERROR";
    if (statuses.includes("WARNING")) return "WARNING";
    if (statuses.includes("UNKNOWN")) return "UNKNOWN";
    return "PASS";
  }

  function selectedEquipment(rows, effectiveInverter, panelQuantity, kwp) {
    const batteryQty = selectedBatteryQuantity(kwp, rows.battery);
    return {
      selectedPanel: rows.panel,
      selectedInverter: effectiveInverter,
      selectedBattery: rows.battery,
      batteryQuantity: batteryQty,
      panelQuantity,
    };
  }

  function equipmentWithEstimateBatteryQuantity(equipment) {
    if (!equipment) return equipment;
    if (estimateDeletedRows.has("battery")) {
      return { ...equipment, batteryQuantity: 0 };
    }
    const override = estimateOverrides.battery;
    if (override && Object.prototype.hasOwnProperty.call(override, "qty")) {
      return { ...equipment, batteryQuantity: Math.max(0, Math.ceil(num(override.qty))) };
    }
    return equipment;
  }

  function triStateSelectValue(node, fallback = null) {
    const value = String(node?.value || "unknown");
    if (value === "true") return true;
    if (value === "false") return false;
    return fallback;
  }

  function supportsDailyBackup(systemType) {
    return systemType === "backup" || systemType === "hybrid";
  }

  function dailyBackupSizingFromUi() {
    return window.LINE_ENERGY_BACKUP_RUNTIME.recommendDailyBackup({
      dailyKwh: els.dailyBackupKwh.value,
      peakKw: els.dailyBackupPeakKw.value,
      phasePeakKw: els.dailyBackupPhaseKw.value,
      phase: els.inverterPhase.value,
      preferredBrand: els.inverterBrand.value,
      settings: backupComparisonSettingsFromUi(),
    }, data.inverters, data.batteries);
  }

  function renderDailyBackupSizing(systemType) {
    if (!els.dailyBackupSizing) return;
    els.dailyBackupSizing.hidden = !supportsDailyBackup(systemType) || currentProjectState?.selectedBattery?.battery_voltage_class === "HV";
    if (els.dailyBackupSizing.hidden) return;
    els.dailyBackupPhaseField.hidden = els.inverterPhase.value !== "three-phase";
    const result = dailyBackupSizingFromUi();
    els.applyDailyBackupBtn.disabled = Boolean(result.issue);
    const issues = {
      consumption: "Укажите суточное потребление не менее 0,1 кВт·ч.",
      battery: "В каталоге нет подходящей АКБ с подтверждённым током разряда.",
      phase: "Укажите 1 или 3 фазы в параметрах инвертора.",
      peak: "Укажите одновременную нагрузку. Она не может быть ниже средней нагрузки за сутки.",
      phasePeak: "Нагрузка на самой нагруженной фазе должна быть от трети общей нагрузки до её полной величины.",
      inverter: "Нет модели с подтверждёнными параметрами для такой нагрузки и числа фаз.",
    };
    const lines = [];
    if (result.referenceUsableKwh > 0) {
      lines.push(`Расчётная база: 48 В × 314 А·ч = ${fmt(result.referenceNominalKwh, 2)} кВт·ч; доступно нагрузкам около ${fmt(result.referenceUsableKwh, 2)} кВт·ч на модуль.`);
    }
    if (result.battery) {
      lines.push(`АКБ: ${equipmentName(result.battery)} (${fmt(num(result.battery.nominal_voltage_v), 1)} В, 314 А·ч) × ${fmt(result.batteryQuantity, 0)} шт. • Автономность: около ${fmt(result.runtimeHours, 1)} ч без сети и солнца.`);
    }
    if (result.inverter) {
      const phaseLimit = num(result.inverter.max_backup_phase_power_w);
      lines.push(`Инвертор: ${equipmentName(result.inverter)} · ${fmt(num(result.inverter.nominal_ac_power_w) / 1000, 1)} кВт · ${phaseLabel(result.inverter.phase)}${phaseLimit > 0 ? ` · до ${fmt(phaseLimit / 1000, 1)} кВт на фазу` : ""}. Мощность подобрана с запасом 20 %.`);
      lines.push("Предварительный подбор. Перед монтажом нужно подтвердить пусковые токи, ток разряда, совместимость BMS и допустимое число параллельных АКБ.");
    }
    if (result.issue) lines.push(issues[result.issue]);
    els.dailyBackupResult.innerHTML = lines.map((line) => `<p>${escapeHtml(line)}</p>`).join("");
  }

  function applyDailyBackupSizing() {
    if (!supportsDailyBackup(currentProjectState?.systemType) || currentProjectState?.selectedBattery?.battery_voltage_class === "HV") return;
    const { issue, inverter, battery, batteryQuantity } = dailyBackupSizingFromUi();
    if (issue) return;
    if (els.inverter.value !== inverter.model) {
      inverterManualFields.forEach(([id]) => { els[id].value = ""; });
    }
    els.inverterBrand.value = inverter.brand;
    els.inverterType.value = inverterType(inverter);
    els.inverterPhase.value = inverter.phase;
    fillInverterModels(inverter.model);
    selectProjectBattery(battery.model);
    els.batteryQty.value = batteryQuantity;
    estimateDeletedRows.delete("battery");
    if (estimateOverrides.battery) delete estimateOverrides.battery.qty;
    els.backupLoadSource.value = "daily";
    safeCalculate();
  }

  function storageEnergySizingForEquipment(equipment, plan, systemType) {
    if (equipment?.selectedBattery?.battery_voltage_class !== "HV" || !supportsDailyBackup(systemType)) return null;
    const api = window.LINE_ENERGY_BACKUP_RUNTIME;
    if (!api?.calculateStorageEnergySizing) return null;
    const sourceValid = (els.backupLoadSource.value !== "daily" || plan.source === "daily") &&
      (plan.source !== "manual" || String(els.houseAverageLoadW.value).trim() !== "") &&
      (plan.source !== "appliances" || plan.dailyKwh > 0);
    const result = api.calculateStorageEnergySizing({
      nominalPerUnitKwh: num(equipment.selectedBattery.nominal_energy_kwh),
      quantity: equipment.batteryQuantity,
      loadKw: sourceValid ? plan.effectiveAverageLoadW / 1000 : 0,
      targetHours: num(els.storageTargetHours.value, -1),
      initialSocPercent: num(els.storageInitialSoc.value, -1),
      depthOfDischargePercent: num(els.storageDod.value, -1),
      inverterEfficiencyPercent: num(els.storageEfficiency.value, -1),
      operationalReservePercent: num(els.storageReserve.value, -1),
      auxiliaryPowerKw: num(els.storageAuxiliaryKw.value, -1),
      inverterPowerKw: num(equipment.selectedInverter.nominal_ac_power_w) / 1000,
    });
    const compatibility = batteryVoltageCompatibility(equipment);
    const eligible = sourceValid && compatibility.status !== "ERROR" && !result.powerExceeded && result.runtimeHours !== null;
    return {
      ...result,
      eligible,
      runtimeHours: eligible ? result.runtimeHours : null,
      loadRows: result.loadRows.map((row) => ({
        ...row,
        runtimeHours: compatibility.status !== "ERROR" && !row.powerExceeded ? row.runtimeHours : null,
      })),
      source: plan.source,
      messages: [
        ...result.messages,
        ...(!sourceValid ? ["Задайте нагрузку выбранным способом: вручную, по включённым приборам или в кВт·ч за сутки."] : []),
        ...(result.powerExceeded ? ["Нагрузка вместе с собственным потреблением превышает номинальную мощность выбранного инвертора."] : []),
        ...(compatibility.status === "ERROR" ? compatibility.messages : []),
      ],
    };
  }

  function storageEnergyAssumptionText(sizing) {
    const settings = sizing.settings;
    return `Энергетическая оценка: начальный SOC ${fmt(settings.initialSocPercent)} %, DoD ${fmt(settings.depthOfDischargePercent)} %, КПД ${fmt(settings.inverterEfficiencyPercent)} %, коэффициент резерва ${fmt(settings.operationalReservePercent)} %, собственное потребление ${fmt(sizing.auxiliaryPowerKw, 2)} кВт. Без подзарядки от сети, солнца или генератора. Это расчётные допущения, не паспортные характеристики. Допустимые токи, пусковые нагрузки, распределение по фазам и совместимость BMS требуют отдельной проверки.`;
  }

  function renderStorageEnergySizing(state) {
    const sizing = state.storageSizing;
    els.storageEnergyPanel.hidden = !sizing;
    if (!sizing) return;
    els.storageLoadSource.value = els.backupLoadSource.value;
    byId("storageManualLoadField").hidden = els.backupLoadSource.value !== "manual";
    byId("storageDailyLoadField").hidden = els.backupLoadSource.value !== "daily";
    if (document.activeElement !== els.storageDailyKwh) els.storageDailyKwh.value = els.dailyBackupKwh.value;
    if (document.activeElement !== els.storageAverageLoadKw) {
      els.storageAverageLoadKw.value = els.houseAverageLoadW.value === "" ? "" : num(els.houseAverageLoadW.value) / 1000;
    }
    const value = (number, unit, digits = 1) => number === null ? "Не определено" : `${fmt(number, digits)} ${unit}`;
    const rows = [
      ["Выбрано по смете", `${sizing.quantity} шт. × ${fmt(sizing.nominalPerUnitKwh, 1)} кВт·ч = ${fmt(sizing.nominalEnergyKwh, 1)} кВт·ч`],
      ["Расчётно доступно нагрузкам", value(sizing.usableEnergyKwh, "кВт·ч")],
      ["Нагрузка с собственным потреблением", value(sizing.totalLoadKw, "кВт", 2)],
      ["Расчётное время работы выбранной системы", value(sizing.runtimeHours, "ч")],
      ["Энергия на заданное время", value(sizing.requiredLoadEnergyKwh, "кВт·ч")],
      ["Требуемая номинальная ёмкость", value(sizing.requiredNominalEnergyKwh, "кВт·ч")],
      ["Количество шкафов по энергии", value(sizing.requiredQuantity, "шт.", 0)],
    ];
    els.storageEnergyResults.innerHTML = reportTableHtml(["Показатель", "Значение"], rows)
      + `<p>${escapeHtml(storageEnergyAssumptionText(sizing))}</p>`
      + `<p>Количество шкафов рассчитано только по энергии. Возможность их совместной работы и конфигурацию высоковольтной батарейной системы необходимо подтвердить у производителя.</p>`
      + sizing.messages.map((message) => `<p>${escapeHtml(message)}</p>`).join("");
    els.applyStorageQuantityBtn.disabled = !sizing.eligible || !sizing.requiredQuantity;
    els.storageRuntimeTable.innerHTML = tableHtml(
      ["Нагрузка, кВт", "Расчётное время работы, ч"],
      sizing.loadRows.map((row) => [fmt(row.loadKw, 2), row.runtimeHours === null
        ? row.powerExceeded ? "Превышена мощность инвертора" : "Совместимость не подтверждена"
        : fmt(row.runtimeHours, 1)]), []);
  }

  function applyStorageQuantity() {
    const sizing = currentProjectState?.storageSizing;
    if (!sizing?.eligible || !sizing.requiredQuantity) return;
    els.batteryQty.value = sizing.requiredQuantity;
    estimateDeletedRows.delete("battery");
    if (estimateOverrides.battery) delete estimateOverrides.battery.qty;
    safeCalculate();
  }

  function backupLoadPlanFromUi(systemType) {
    const enteredDailyKwh = num(els.dailyBackupKwh?.value);
    const dailyAvailable = supportsDailyBackup(systemType) && enteredDailyKwh >= 0.1;
    const requestedSource = els.backupLoadSource?.value || "manual";
    const source = requestedSource;
    const manualAverageLoadW = num(els.houseAverageLoadW?.value);
    const rows = [...(els.backupApplianceTable?.querySelectorAll(".backupLoadRow") || [])].map((row) => {
      const name = row.querySelector(".backupLoadName")?.value?.trim() || "Прибор";
      const watts = num(row.querySelector(".backupLoadWatts")?.value, 0);
      const quantity = num(row.querySelector(".backupLoadQty")?.value, 0);
      const hoursPerDay = num(row.querySelector(".backupLoadHours")?.value, 0);
      const energyPerCycleKwh = num(row.querySelector(".backupLoadKwhEach")?.value, 0);
      const cyclesPerDay = num(row.querySelector(".backupLoadCycles")?.value, 0);
      const enabled = row.querySelector(".backupLoadEnabled")?.checked !== false;
      const powerEnergyKwh = watts > 0 && quantity > 0 && hoursPerDay > 0 ? watts * quantity * hoursPerDay / 1000 : 0;
      const cycleEnergyKwh = energyPerCycleKwh > 0 && quantity > 0 && cyclesPerDay > 0 ? energyPerCycleKwh * quantity * cyclesPerDay : 0;
      const dailyKwh = enabled ? powerEnergyKwh + cycleEnergyKwh : 0;
      return {
        name,
        watts,
        quantity,
        hoursPerDay,
        energyPerCycleKwh,
        cyclesPerDay,
        enabled,
        dailyKwh,
        averageLoadW: dailyKwh / 24 * 1000,
      };
    });
    const enabledRows = rows.filter((row) => row.enabled && row.dailyKwh > 0);
    const dailyKwh = enabledRows.reduce((sum, row) => sum + row.dailyKwh, 0);
    const averageLoadW = dailyKwh / 24 * 1000;
    const runtimeSettings = backupComparisonSettingsFromUi();
    const dailySizing = source === "daily" && dailyAvailable
      ? { dailyKwh: enteredDailyKwh, settings: backupComparisonSettingsFromUi() }
      : null;
    const effectiveAverageLoadW = dailySizing
      ? enteredDailyKwh / 24 * 1000
      : source === "appliances" ? averageLoadW : source === "manual" ? manualAverageLoadW : 0;
    return {
      source,
      manualAverageLoadW,
      rows,
      enabledRows,
      dailyKwh,
      averageLoadW,
      effectiveAverageLoadW,
      dailySizing,
      runtimeSettings,
      valid: effectiveAverageLoadW > 0 && (source !== "daily" || dailyAvailable),
    };
  }

  function renderBackupLoadPlan(plan) {
    if (!els.backupLoadSummary || !plan) return;
    byId("backupApplianceSection").hidden = plan.source !== "appliances";
    byId("backupManualLoadField").hidden = plan.source !== "manual";
    byId("backupDailyLoadField").hidden = plan.source !== "daily";
    if (document.activeElement !== els.backupAverageLoadKw) {
      els.backupAverageLoadKw.value = els.houseAverageLoadW.value === "" ? "" : num(els.houseAverageLoadW.value) / 1000;
    }
    if (document.activeElement !== els.backupDailyConsumptionKwh) els.backupDailyConsumptionKwh.value = els.dailyBackupKwh.value;
    const sourceText = plan.dailySizing
      ? `В расчёте используется суточное потребление ${fmt(plan.dailySizing.dailyKwh, 2)} кВт·ч.`
      : plan.source === "appliances"
      ? "В расчёте используется нагрузка по выбранным приборам."
      : "В расчёте используется ручная средняя нагрузка.";
    const summaryRows = plan.source === "appliances" ? [
      ["Суточное потребление приборов", `${fmt(plan.dailyKwh, 2)} кВт·ч/сутки`],
      ["Средняя нагрузка по приборам", `${fmt(plan.averageLoadW, 0)} Вт`],
    ] : [];
    summaryRows.push(["Нагрузка, принятая в расчёт", plan.valid ? `${fmt(plan.effectiveAverageLoadW / 1000, 3)} кВт` : "Не задана"]);
    els.backupLoadSummary.innerHTML = summaryRows.map(([label, value]) => `<div><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></div>`).join("")
      + `<p>${escapeHtml(sourceText)}</p>`;
  }

  function backupRuntimeEstimate(state) {
    const plan = state?.backupLoadPlan;
    const loadKw = state?.storageSizing ? state.storageSizing.totalLoadKw : num(plan?.effectiveAverageLoadW) / 1000;
    const usableEnergyKwh = usefulBatteryEnergyKwh(state);
    const compatibility = batteryVoltageCompatibility(state);
    const powerKw = inverterPowerKw(state);
    let warning = "";
    if (compatibility.status === "ERROR" || (compatibility.calculationBlocked && !state?.storageSizing?.eligible)) {
      warning = "Автономность не определена: проверьте параметры и совместимость АКБ с инвертором.";
    } else if (plan?.valid === false || loadKw <= 0) {
      warning = "Укажите положительную среднюю нагрузку объекта.";
    } else if (powerKw > 0 && loadKw > powerKw) {
      warning = "Средняя нагрузка превышает номинальную мощность инвертора. Время работы не рассчитывается.";
    } else if (usableEnergyKwh <= 0) {
      warning = "Выберите АКБ и укажите её количество в смете.";
    }
    const hours = warning ? null : state?.storageSizing ? state.storageSizing.runtimeHours : usableEnergyKwh / loadKw;
    return { loadKw, usableEnergyKwh, hours, warning };
  }

  function backupRuntimeSummaryRows(state) {
    const estimate = backupRuntimeEstimate(state);
    const plan = state.backupLoadPlan;
    const runtime = state.backupRuntime || {};
    const rows = [
      ["Модель АКБ", equipmentName(state.selectedBattery)],
      ["Количество АКБ по смете", `${fmt(num(state.batteryQuantity))} шт.`],
      ["Номинальная энергия АКБ", `${fmt(batteryEnergyKwh(state), 2)} кВт·ч`],
      ["Расчётно доступная энергия нагрузкам", `${fmt(estimate.usableEnergyKwh, 2)} кВт·ч`],
      ["Средняя нагрузка объекта", plan?.valid ? `${fmt(estimate.loadKw, 3)} кВт` : "Не задана"],
      ["Потребление за 1 час", plan?.valid ? `${fmt(estimate.loadKw, 3)} кВт·ч` : "Не определено"],
      ...(plan?.dailySizing ? [["Суточное потребление объекта", `${fmt(plan.dailySizing.dailyKwh, 2)} кВт·ч/сутки`]] : []),
      ["Ориентировочное время работы", estimate.hours === null ? "Не определено" : `${fmt(estimate.hours, 1)} ч`],
    ];
    if (!state.storageSizing) rows.push(
      ["Минимальный остаток SOC", `${fmt(runtime.minSocReservePercent, 1)} %`],
      ["КПД преобразования в расчёте", `${fmt(runtime.conversionEfficiencyPercent, 1)} %`],
      ["Коэффициент эксплуатационного резерва", `${fmt(runtime.operationalReservePercent, 1)} %`]
    );
    return rows;
  }

  function renderBackupAutonomy(state) {
    els.backupAutonomyPanel.hidden = !supportsDailyBackup(state.systemType);
    if (els.backupAutonomyPanel.hidden) return;
    const estimate = backupRuntimeEstimate(state);
    els.backupAutonomyPanel.querySelectorAll(".backupRuntimeSetting").forEach((label) => { label.hidden = !!state.storageSizing; });
    byId("backupScenarioContent").hidden = !reportEnabled("backupScenarios");
    byId("backupComparisonContent").hidden = !reportEnabled("backupComparison");
    byId("backupAdviceContent").hidden = !reportEnabled("backupAdvice");
    byId("backupAdviceContent").innerHTML = backupRuntimeAdviceMarkup();
    els.backupRuntimeResult.innerHTML = reportTableHtml(["Показатель", "Значение"], backupRuntimeSummaryRows(state))
      + (estimate.warning ? `<p>${escapeHtml(estimate.warning)}</p>` : "")
      + `<p>Предварительная оценка от полностью заряженной АКБ без подзарядки от сети, солнца или генератора. Фактическое время зависит от заряда, температуры, состояния АКБ и изменения нагрузки. Пусковые токи и распределение по фазам проверяются отдельно.</p>`;
    els.batteryRuntimeScenarios.innerHTML = hasBatteryReserve(state) ? tableHtml(
      ["Режим", "Суточное потребление", "Средняя нагрузка", "Время работы"], buildBatteryRuntimeScenarios(state), []) : "";
    const comparison = batteryComparisonForLoad(state);
    els.batteryComparisonTable.innerHTML = comparison.rows.length ? tableHtml(comparison.headers, comparison.rows, []) : "";
  }

  function batteryComparisonForLoad(state) {
    const estimate = backupRuntimeEstimate(state);
    const rows = hasBatteryReserve(state) ? state.backupRuntime?.comparisonRows || [] : [];
    return {
      headers: ["Конфигурация АКБ", "Номинальная энергия", "Доступная энергия", `Время при нагрузке ${fmt(estimate.loadKw, 3)} кВт`],
      rows: rows.map((row) => [row.isSelected ? `${row.title} (выбрано)` : row.title,
        `${fmt(row.nominalEnergyKwh, 2)} кВт·ч`, `${fmt(row.usableEnergyKwh, 2)} кВт·ч`,
        estimate.hours === null ? "Не определено" : `${fmt(row.usableEnergyKwh / estimate.loadKw, 1)} ч`]),
    };
  }

  function generatorChargingInputFromUi(equipment, systemType, backupLoadPlan = null) {
    const battery = equipment?.selectedBattery || {};
    const inverter = equipment?.selectedInverter || {};
    const batteryMaxCharge = num(battery.max_charge_current_a || battery.max_current_a || battery.recommended_charge_current_a, 0);
    const inverterMaxCharge = num(inverter.max_generator_charge_current_a || inverter.max_ac_charge_current_a || inverter.max_charge_current_a, 0);
    return {
      enabled: els.generatorChargingEnabled?.value !== "false",
      generatorRatedPowerKw: num(els.generatorRatedPowerKw?.value, 5),
      generatorContinuousLoadPercent: num(els.generatorContinuousLoadPercent?.value, 80),
      generatorType: els.generatorType?.value || "inverter",
      generatorPhases: els.generatorPhases?.value || inverter.phase || "single-phase",
      batteryCurrentSocPercent: num(els.batteryCurrentSocPercent?.value, 20),
      batteryTargetSocPercent: num(els.batteryTargetSocPercent?.value, 90),
      batteryChargingVoltageV: num(els.batteryChargingVoltageV?.value, num(battery.charge_voltage_v || battery.nominal_voltage_v, 54)),
      batteryChargeCurrentA: num(els.batteryChargeCurrentA?.value, 50),
      houseAverageLoadW: num(backupLoadPlan?.effectiveAverageLoadW, num(els.houseAverageLoadW?.value, reportSettings.runtimeReferenceLoadW)),
      houseReservePowerW: num(els.houseReservePowerW?.value, 500),
      chargerEfficiencyPercent: num(els.chargerEfficiencyPercent?.value, 90),
      chargingProfileFactor: num(els.chargingProfileFactor?.value, 1.1),
      inverterMaxGeneratorChargeCurrentA: num(els.inverterMaxGeneratorChargeCurrentA?.value, inverterMaxCharge),
      batteryMaxChargeCurrentA: num(els.batteryMaxChargeCurrentA?.value, batteryMaxCharge),
      generatorInputSupported: triStateSelectValue(els.generatorInputSupported, inverter.generator_input_supported ?? (systemType === "backup" ? null : null)),
      generatorDryContactSupported: triStateSelectValue(els.generatorDryContactSupported, inverter.generator_dry_contact_supported ?? inverter.dry_contact_supported ?? null),
      remoteStartSupported: triStateSelectValue(els.remoteStartSupported, null),
      autoStart: {
        enabled: els.generatorAutoStartEnabled?.value === "true",
        supportedByInverter: triStateSelectValue(els.generatorDryContactSupported, inverter.generator_dry_contact_supported ?? inverter.dry_contact_supported ?? null),
        dryContactSupported: triStateSelectValue(els.generatorDryContactSupported, inverter.generator_dry_contact_supported ?? inverter.dry_contact_supported ?? null),
        remoteStartSupportedByGenerator: triStateSelectValue(els.remoteStartSupported, null),
        startSocPercent: num(els.generatorStartSocPercent?.value, 20),
        stopSocPercent: num(els.generatorStopSocPercent?.value, 80),
        warmupSeconds: num(els.generatorWarmupSeconds?.value, 30),
        cooldownSeconds: num(els.generatorCooldownSeconds?.value, 60),
        minimumRunMinutes: num(els.generatorMinimumRunMinutes?.value, 30),
        controlType: els.generatorControlType?.value || "dryContactTwoWire",
      },
    };
  }

  function generatorContextForState(systemType, equipment) {
    return {
      systemType,
      hasBattery: num(equipment?.batteryQuantity) > 0 && num(equipment?.selectedBattery?.nominal_energy_kwh) > 0,
      totalBatteryNominalEnergyKwh: num(equipment?.selectedBattery?.nominal_energy_kwh) * num(equipment?.batteryQuantity),
      inverterPhase: equipment?.selectedInverter?.phase,
      inverterBrand: equipment?.selectedInverter?.brand,
      inverterModel: equipment?.selectedInverter?.model,
    };
  }

  function batteryVoltageCompatibility(equipment) {
    return window.LINE_ENERGY_BACKUP_RUNTIME?.checkBatteryVoltageCompatibility(
      equipment?.selectedInverter, equipment?.selectedBattery, equipment?.batteryQuantity
    ) || { status: "UNKNOWN", messages: [] };
  }

  function calculateGeneratorChargingForState(systemType, equipment, backupLoadPlan = null) {
    const compatibility = batteryVoltageCompatibility(equipment);
    if (compatibility.status === "ERROR" || compatibility.calculationBlocked) {
      return { visible: true, blocked: true, ...compatibility, comparisonRows: [] };
    }
    const api = window.LINE_ENERGY_GENERATOR_CHARGING;
    if (!api) return { visible: false, status: "UNKNOWN", messages: ["Модуль расчёта генератора не загружен."], comparisonRows: [] };
    return api.calculateGeneratorCharging(
      generatorChargingInputFromUi(equipment, systemType, backupLoadPlan),
      generatorContextForState(systemType, equipment)
    );
  }

  function backupRuntimeScenariosFromUi(backupLoadPlan = null) {
    return {
      normal: {
        dailyConsumptionMinKwh: num(els.backupNormalMinKwh?.value, 14),
        dailyConsumptionMaxKwh: num(els.backupNormalMaxKwh?.value, 16),
      },
      base: {
        title: backupLoadPlan?.source === "daily" ? "По суточному потреблению" : "По нагрузке объекта",
        enabled: backupLoadPlan?.valid !== false,
        averageLoadW: num(backupLoadPlan?.effectiveAverageLoadW, num(els.houseAverageLoadW?.value, reportSettings.runtimeReferenceLoadW)),
      },
      economy: {
        dailyConsumptionKwh: num(els.backupEconomyKwh?.value, 8),
      },
    };
  }

  function backupComparisonSettingsFromUi() {
    return {
      depthOfDischargePercent: num(els.batteryComparisonDod?.value, 90),
      inverterEfficiencyPercent: num(els.batteryComparisonEfficiency?.value, 92),
      operationalReservePercent: num(els.batteryComparisonReserve?.value, 95),
    };
  }

  function calculateBackupRuntimeForEquipment(equipment, backupLoadPlan = equipment?.backupLoadPlan) {
    const api = window.LINE_ENERGY_BACKUP_RUNTIME;
    const compatibility = batteryVoltageCompatibility(equipment);
    if (compatibility.status === "ERROR" || compatibility.calculationBlocked) {
      return { ...compatibility, nominalEnergyKwh: batteryEnergyKwh(equipment), usableEnergyKwh: 0, scenarios: [], scenarioMap: {}, comparisonRows: [] };
    }
    const state = {
      selectedBattery: equipment?.selectedBattery,
      batteryQuantity: equipment?.batteryQuantity,
      backupLoadPlan,
    };
    if (!api) {
      const useful = usefulBatteryEnergyKwh(state);
      return {
        nominalEnergyKwh: batteryEnergyKwh(state),
        usableEnergyKwh: useful,
        minSocReservePercent: 15,
        conversionEfficiencyPercent: 100,
        scenarios: [],
        scenarioMap: {},
        comparisonRows: [],
        status: "UNKNOWN",
      };
    }
    const scenarios = backupRuntimeScenariosFromUi(backupLoadPlan);
    const nominalEnergyKwh = batteryEnergyKwh(state);
    const usableEnergyKwh = usefulBatteryEnergyKwh(state);
    const dailySettings = backupLoadPlan?.runtimeSettings || backupLoadPlan?.dailySizing?.settings;
    const conversionEfficiencyPercent = dailySettings ? Math.min(100, Math.max(1, num(dailySettings.inverterEfficiencyPercent))) : 100;
    const operationalReservePercent = dailySettings ? Math.min(100, Math.max(1, num(dailySettings.operationalReservePercent))) : 100;
    const energyBeforeLosses = usableEnergyKwh / (conversionEfficiencyPercent / 100) / (operationalReservePercent / 100);
    const runtime = api.calculateBackupRuntime({
      nominalEnergyKwh,
      usableEnergyKwh,
      minSocReservePercent: dailySettings && nominalEnergyKwh > 0
        ? Math.max(0, 100 - energyBeforeLosses / nominalEnergyKwh * 100)
        : Math.max(0, 100 - num(equipment?.selectedBattery?.dod_pct, 85)),
      conversionEfficiencyPercent,
      scenarios,
    });
    runtime.operationalReservePercent = operationalReservePercent;
    runtime.comparisonRows = els.showBatteryComparison?.value === "false" ? [] : api.buildBatteryComparison({
      scenarios,
      settings: backupComparisonSettingsFromUi(),
      selectedNominalEnergyKwh: runtime.nominalEnergyKwh,
      selectedUsableEnergyKwh: runtime.usableEnergyKwh,
      selectedTitle: `${equipmentName(equipment?.selectedBattery)} x ${num(equipment?.batteryQuantity, 1)} шт.`,
    });
    runtime.status = runtime.usableEnergyKwh > 0 ? "PASS" : "UNKNOWN";
    return runtime;
  }

  function renderGeneratorCharging(state) {
    if (!els.generatorChargingPanel) return;
    const result = state?.generatorCharging;
    els.generatorChargingPanel.hidden = !result?.visible;
    if (!result?.visible) return;
    const status = statusLabel(result.status);
    els.generatorChargingStatus.textContent = result.status === "PASS"
      ? `Проверка генератора: ${status}`
      : `Проверка генератора: ${status}. Проверьте сообщения ниже.`;
    if (result.blocked) {
      [els.generatorChargingMetrics, els.generatorChargingComparison]
        .forEach((node) => { if (node) node.innerHTML = ""; });
      els.generatorChargingMessages.innerHTML = state?.storageSizing?.eligible
        ? `<p>Подзарядка требует подтверждения электрических параметров. Автономность показана отдельно как энергетическая оценка.</p>`
        : `<p>Расчёт автономности и подзарядки недоступен до подтверждения параметров и совместимости.</p>`;
      els.generatorChargingMessages.innerHTML += result.messages.map((message) => `<p>${escapeHtml(message)}</p>`).join("");
      return;
    }
    const metricRows = [
      ["Заряд АКБ", `${fmt(result.dcChargingPowerKw, 2)} кВт DC`],
      ["Нагрузка от генератора на заряд", `${fmt(result.generatorChargingPowerKw, 2)} кВт`],
      ["Нагрузка объекта", `${fmt(result.houseAverageLoadKw, 2)} кВт`],
      ["Плановый резерв", `${fmt(result.houseReservePowerKw, 2)} кВт`],
      ["Всего требуется", `${fmt(result.generatorTotalRequiredPowerKw, 2)} кВт`],
      ["Длительная мощность генератора", `${fmt(result.generatorRecommendedContinuousPowerKw, 2)} кВт`],
      ["Свободный резерв", `${fmt(result.generatorAvailableReserveKw, 2)} кВт`],
      ["Загрузка генератора", `${fmt(result.generatorLoadPercent, 0)} %`],
      ["Энергия до заряда", `${fmt(result.energyToChargeKwh, 1)} кВт·ч`],
      ["Время заряда", result.estimatedChargingTimeText],
      ["Рекомендованный генератор", `${fmt(result.recommendedGeneratorRatedPowerKw, 1)} кВт`],
    ];
    els.generatorChargingMetrics.innerHTML = metricRows.map(([label, value]) => (
      `<div><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></div>`
    )).join("");
    const messages = [...(result.messages || []), ...(result.autoStart?.messages || []), result.generatorTypeRecommendation].filter(Boolean);
    els.generatorChargingMessages.innerHTML = messages.map((message) => `<p>${escapeHtml(message)}</p>`).join("");
    const rows = result.comparisonRows || [];
    els.generatorChargingComparison.innerHTML = `<thead><tr>
      <th>Ток, А</th><th>Заряд от генератора</th><th>Всего нагрузка</th><th>Рекоменд. генератор</th><th>Загрузка</th><th>Свободный резерв</th><th>Время</th><th>Статус</th>
    </tr></thead><tbody>${rows.map((row) => `<tr>
      <td>${fmt(row.allowedChargeCurrentA, 0)}</td>
      <td>${fmt(row.generatorChargingPowerKw, 2)} кВт</td>
      <td>${fmt(row.generatorTotalRequiredPowerKw, 2)} кВт</td>
      <td>${fmt(row.recommendedGeneratorRatedPowerKw, 1)} кВт</td>
      <td>${fmt(row.generatorLoadPercent, 0)} %</td>
      <td>${fmt(row.generatorAvailableReserveKw, 2)} кВт</td>
      <td>${escapeHtml(row.estimatedChargingTimeText)}</td>
      <td>${escapeHtml(row.status)}</td>
    </tr>`).join("")}</tbody>`;
  }


  function buildBatteryRuntimeScenarios(state) {
    const scenarios = state?.backupRuntime?.scenarios || [];
    if (scenarios.length) {
      return scenarios.map((scenario) => [
        scenario.title,
        scenario.dailyText,
        scenario.averageLoadText,
        scenario.runtimeText,
      ]);
    }
    const useful = usefulBatteryEnergyKwh(state);
    const inputLoad = num(els.houseAverageLoadW?.value, reportSettings.runtimeReferenceLoadW);
    const loads = [300, 500, 800, 1000, 1500, 2000, 3000, inputLoad]
      .filter((value, index, array) => value > 0 && array.indexOf(value) === index)
      .sort((a, b) => a - b);
    const loadLabel = (load) => {
      if (load <= 300) return "котёл, роутер, связь, часть света";
      if (load <= 500) return "холодильник, котёл, свет, интернет";
      if (load <= 800) return "базовый дом без мощных приборов";
      if (load <= 1000) return "резерв дома с умеренной нагрузкой";
      if (load <= 1500) return "добавлены насосы или часть розеток";
      if (load <= 2000) return "высокая резервная нагрузка";
      return "только кратковременно, нужна проверка нагрузок";
    };
    return loads.map((load) => {
      const hours = load > 0 ? useful / (load / 1000) : 0;
      return [
        `${fmt(load)} Вт`,
        load === inputLoad ? `${loadLabel(load)} (введено в расчёте)` : loadLabel(load),
        window.LINE_ENERGY_GENERATOR_CHARGING?.formatDuration(hours) || `${fmt(hours, 1)} ч`,
      ];
    });
  }

  function updateSystemModeUi(state) {
    const warning = byId("batteryVoltageWarning");
    const compatibility = batteryVoltageCompatibility(state);
    if (warning) {
      warning.hidden = compatibility.status !== "ERROR" && !compatibility.calculationBlocked && !batteryPricePending(state);
      warning.textContent = [...compatibility.messages,
        ...(batteryPricePending(state) ? ["Стоимость шкафа не задана. Введите подтверждённую цену в строке АКБ в смете; итог под ключ до этого не определён."] : []),
      ].join(" ");
    }
    const isBackup = state?.systemType === "backup";
    [".roofLayoutPanel", ".chart", ".panelSpecs", ".recommendations"].forEach((selector) => {
      const node = document.querySelector(selector);
      if (node) node.hidden = isBackup;
    });
    document.querySelectorAll(".calcOnly").forEach((node) => {
      node.hidden = isBackup;
    });
    const panelRow = els.panel?.closest(".equipmentRow");
    if (panelRow) panelRow.hidden = isBackup;
    [els.panelCount, els.stringCountMetric, els.annualGeneration, els.winterGeneration, els.winterCoverage, els.roofFactor]
      .forEach((node) => {
        const card = node?.closest(".metrics > div");
        if (card) card.hidden = isBackup;
      });
    if (isBackup) {
      els.systemSize.textContent = `${fmt(inverterPowerKw(state), 1)} кВт`;
      els.statusNote.textContent = state.validationStatus === "ERROR"
        ? "Резервная система требует корректировки параметров АКБ, инвертора или генератора."
        : "Резервная система: расчёт сфокусирован на АКБ, времени автономной работы и подзарядке от генератора.";
    }
  }

  function maxPanelsPerString(panel, inverter) {
    const vmp = num(panel.vmp_stc_v);
    const voc = num(panel.voc_stc_v);
    const mpptMin = num(inverter.mppt_voltage_min_v);
    const mpptMax = num(inverter.mppt_voltage_max_v);
    const maxPvVoltage = num(inverter.max_pv_voltage_v);
    if (!vmp || !voc || !mpptMin || !mpptMax || !maxPvVoltage) {
      return {
        status: "UNKNOWN",
        min: 0,
        max: 0,
        maxByVoc: 0,
        maxByVmp: 0,
        message: "Нет подтвержденных данных по Vmp/Voc панели или диапазону MPPT инвертора.",
      };
    }
    const coldVocFactor = 1.12;
    const maxByVoc = Math.floor(maxPvVoltage / (voc * coldVocFactor));
    const maxByVmp = Math.floor(mpptMax / vmp);
    const min = Math.max(1, Math.ceil(mpptMin / vmp));
    const max = Math.max(0, Math.min(maxByVoc, maxByVmp));
    return {
      status: max >= min ? "PASS" : "ERROR",
      min,
      max,
      maxByVoc,
      maxByVmp,
      message: `Диапазон стринга: ${min}-${max} панелей. Max по Voc зимой: ${maxByVoc}, max по Vmp: ${maxByVmp}.`,
    };
  }

  function mpptInputCapacity(panel, inverter) {
    const stringsPerMppt = stringsPerMpptArray(inverter);
    const imp = num(panel.imp_stc_a);
    const isc = num(panel.isc_stc_a);
    const perTracker = (value) => {
      const parts = String(value || "").split("+").map((item) => Math.max(0, num(item)));
      if (parts.length === stringsPerMppt.length) return parts;
      return stringsPerMppt.map(() => parts.length === 1 ? parts[0] : 0);
    };
    const operatingLimits = perTracker(inverter.max_input_current_per_mppt_a);
    const shortCircuitLimits = perTracker(inverter.max_short_circuit_current_per_mppt_a);
    const trackers = stringsPerMppt.map((slots, index) => {
      const operating = operatingLimits[index];
      const shortCircuit = shortCircuitLimits[index];
      const byImp = operating > 0 && imp > 0 ? Math.floor(operating / imp) : null;
      const byIsc = shortCircuit > 0 && isc > 0 ? Math.floor(shortCircuit / isc) : null;
      return { slots, operating, shortCircuit, byImp, byIsc, allowed: Math.min(slots, byImp ?? slots, byIsc ?? slots) };
    });
    const inputs = pvInputsForInverter(inverter);
    const usableInputs = inputs.filter((input) => input.input <= trackers[input.mppt - 1].allowed);
    const status = trackers.every((tracker) => tracker.byImp !== null && tracker.byIsc !== null) ? "PASS" : "UNKNOWN";
    return {
      inputs,
      usableInputs,
      trackers,
      status,
      message: status === "UNKNOWN"
        ? "Нет подтвержденных данных по токам панели или входному току MPPT."
        : `Допустимо стрингов по MPPT: ${trackers.map((tracker) => tracker.allowed).join(" / ")}.`,
    };
  }

  function buildStringConfiguration(equipment, layoutSummary) {
    const { selectedPanel, selectedInverter, panelQuantity } = equipment;
    const voltageLimit = maxPanelsPerString(selectedPanel, selectedInverter);
    const inputLimit = mpptInputCapacity(selectedPanel, selectedInverter);
    const validationMessages = [];
    if (voltageLimit.message) validationMessages.push(voltageLimit.message);
    if (inputLimit.message) validationMessages.push(inputLimit.message);
    if (panelQuantity <= 0) {
      return {
        stringCount: 0,
        panelsPerString: 0,
        mpptAssignment: [],
        validationStatus: "UNKNOWN",
        validationMessages: ["На чертеже нет панелей для расчета стрингов."],
      };
    }
    if (voltageLimit.status === "ERROR") {
      return {
        stringCount: 0,
        panelsPerString: 0,
        mpptAssignment: [],
        validationStatus: "ERROR",
        validationMessages,
      };
    }
    const manualGroups = (layoutSummary.slopes || [])
      .flatMap((slope) => (slope.stringGroups || []).map((group) => ({
        id: group.id,
        count: group.count,
        pvInput: group.pvInput || "",
        slope: slope.name,
      })));
    const manualPanelTotal = manualGroups.reduce((sum, group) => sum + group.count, 0);
    const manualLooksComplete = manualGroups.length > 0 && manualPanelTotal === panelQuantity;
    const maxPerString = voltageLimit.max || panelQuantity;
    const requiredStringsByVoltage = maxPerString > 0 ? Math.ceil(panelQuantity / maxPerString) : 1;
    let proposedStringCount = manualLooksComplete ? manualGroups.length : requiredStringsByVoltage;
    let shouldAutoApply = !manualLooksComplete;
    if (proposedStringCount <= 0) proposedStringCount = 1;
    if (manualLooksComplete && manualGroups.some((group) => voltageLimit.max && group.count > voltageLimit.max)) {
      validationMessages.push(`Ручная схема содержит стринг больше ${voltageLimit.max} панелей. Автоматически предложена безопасная разбивка.`);
      proposedStringCount = requiredStringsByVoltage;
      shouldAutoApply = true;
    }
    const inputs = (inputLimit.usableInputs.length ? inputLimit.usableInputs : inputLimit.inputs)
      .slice().sort((a, b) => a.input - b.input || a.mppt - b.mppt);
    const assignment = [];
    const base = Math.floor(panelQuantity / proposedStringCount);
    const rest = panelQuantity % proposedStringCount;
    for (let index = 0; index < proposedStringCount; index += 1) {
      const input = inputs[index % inputs.length];
      assignment.push({
        stringId: index + 1,
        panels: base + (index < rest ? 1 : 0),
        pvInput: input.label,
        mppt: input.mppt,
      });
    }
    let status = mergeStatus([voltageLimit.status, inputLimit.status]);
    if (assignment.some((item) => voltageLimit.max && item.panels > voltageLimit.max)) {
      status = "ERROR";
      validationMessages.push(`Стринг превышает допустимый максимум ${voltageLimit.max} панелей по Voc/Vmp.`);
    }
    const mpptLoads = new Map();
    assignment.forEach((item) => {
      mpptLoads.set(item.mppt, (mpptLoads.get(item.mppt) || 0) + 1);
    });
    [...mpptLoads.entries()].forEach(([mppt, count]) => {
      const allowed = inputLimit.trackers[mppt - 1].allowed;
      if (count > allowed) {
        status = "ERROR";
        validationMessages.push(`MPPT ${mppt}: назначено ${count} стринга, допустимо ${allowed}.`);
      }
    });
    if (!manualLooksComplete && proposedStringCount > 1) {
      validationMessages.push(`Автоматически предложено ${proposedStringCount} стринга по ${assignment.map((item) => item.panels).join(" + ")} панелей.`);
      if (status === "PASS") status = "WARNING";
    }
    return {
      stringCount: assignment.length,
      panelsPerString: assignment.length && assignment.every((item) => item.panels === assignment[0].panels)
        ? assignment[0].panels
        : assignment.map((item) => item.panels).join(" / "),
      mpptAssignment: assignment,
      validationStatus: status,
      validationMessages,
      shouldAutoApply,
    };
  }

  function applyStringConfigurationToSlopes(stringConfiguration) {
    if (!stringConfiguration?.shouldAutoApply || !stringConfiguration?.mpptAssignment?.length) return;
    let cursor = 0;
    roofLayoutState.slopes.forEach((slope) => {
      if (!Array.isArray(slope.panels) || !slope.panels.length) return;
      slope.panels = slope.panels.map((panel) => {
        const assignment = stringConfiguration.mpptAssignment.find((item) => (
          cursor >= stringConfiguration.mpptAssignment.slice(0, item.stringId - 1).reduce((sum, prev) => sum + prev.panels, 0)
          && cursor < stringConfiguration.mpptAssignment.slice(0, item.stringId).reduce((sum, prev) => sum + prev.panels, 0)
        )) || stringConfiguration.mpptAssignment[stringConfiguration.mpptAssignment.length - 1];
        cursor += 1;
        return {
          ...panel,
          stringId: assignment.stringId,
          pvInput: assignment.pvInput,
        };
      });
      slope.autoStringed = !slope.manual;
    });
  }

  function defaultTariffValues(tariff) {
    const retail = num(tariff?.retail_tariff_rub_kwh, 8.5);
    return {
      retail,
      day: retail * 1.12,
      night: retail * 0.42,
      export: num(tariff?.export_tariff_rub_kwh, 3.5),
    };
  }

  function setTariffInputsFromRegion() {
    const tariff = data.tariffs.find((row) => row.region === els.region.value) || data.tariffs[0];
    const values = defaultTariffValues(tariff);
    els.tariffRetail.value = values.retail.toFixed(2);
    els.tariffDay.value = values.day.toFixed(2);
    els.tariffNight.value = values.night.toFixed(2);
    els.tariffExport.value = values.export.toFixed(2);
  }

  function selectedTariffValues(tariff) {
    const defaults = defaultTariffValues(tariff);
    return {
      retail: num(els.tariffRetail.value, defaults.retail),
      day: num(els.tariffDay.value, defaults.day),
      night: num(els.tariffNight.value, defaults.night),
      export: num(els.tariffExport.value, defaults.export),
    };
  }

  const inverterManualFields = [
      ["manualMaxPvPower", "max_pv_input_power_w"],
      ["manualMaxPvVoltage", "max_pv_voltage_v"],
      ["manualStartupVoltage", "startup_voltage_v"],
      ["manualMpptMin", "mppt_voltage_min_v"],
      ["manualMpptMax", "mppt_voltage_max_v"],
      ["manualMpptCount", "mppt_count"],
      ["manualStringsPerMppt", "strings_per_mppt"],
      ["manualMaxInputCurrent", "max_input_current_per_mppt_a"],
      ["manualMaxShortCurrent", "max_short_circuit_current_per_mppt_a"],
  ];

  function inverterWithManualInputs(inverter) {
    const next = { ...inverter };
    let hasManual = false;
    inverterManualFields.forEach(([inputId, key]) => {
      const value = String(els[inputId]?.value ?? "").trim();
      if (value) {
        next[key] = value;
        hasManual = true;
      }
    });
    if (hasManual) {
      next.data_status = "manual_override";
      next.notes = "Часть параметров инвертора введена вручную в веб-калькуляторе.";
    }
    return next;
  }

  function updateInverterManualPlaceholders(inverter) {
    inverterManualFields.forEach(([inputId, key]) => {
      const value = String(inverter[key] || "").trim();
      els[inputId].placeholder = value || "Нет подтвержденных данных";
    });
  }

  function stationType(inverter) {
    const series = String(inverter.series || "").toLowerCase();
    if (series.includes("grid")) return "grid";
    if (series.includes("hybrid")) return "hybrid";
    return "unknown";
  }

  function effectiveSystemType(rows, inverter) {
    const selected = rows?.systemMode || "auto";
    if (selected && selected !== "auto") return selected;
    return stationType(inverter || rows?.inverter);
  }

  function batteryQuantity(kwp, battery) {
    if (battery.battery_voltage_class === "HV") return num(battery.nominal_energy_kwh) > 0 ? 1 : 0;
    return num(battery.nominal_energy_kwh) > 0 ? Math.max(1, Math.ceil(kwp / 5)) : 0;
  }

  function selectedBatteryQuantity(kwp, battery) {
    const manualQty = String(els.batteryQty.value ?? "").trim();
    if (manualQty !== "") return Math.max(0, Math.ceil(num(manualQty)));
    return batteryQuantity(kwp, battery);
  }

  function equipmentPrices(equipment = null) {
    const inverter = equipment?.selectedInverter || selectedRows().inverter;
    return {
      panel: costPrice("panel_jinko_590", 14500),
      inverter: num(inverter?.price_rub, costPrice("inverter_deye_sun_6k", 135000)),
      battery: equipment?.selectedBattery?.quote_required === "true" ? 0 : costPrice("battery_lifepo4_314ah", 210000),
    };
  }

  function estimateTotal(rows) {
    return rows
      .filter((row) => !row.isTotal)
      .reduce((sum, row) => sum + row.qty * row.unitPrice, 0);
  }

  function buildCost(optionData, rows) {
    return estimateTotal(buildEstimate(optionData, rows, false));
  }

  function calculate() {
    updateRoofSlopeVisibility();
    const rows = selectedRows();
    updateInverterManualPlaceholders(rows.inverter);
    const effectiveInverter = inverterWithManualInputs(rows.inverter);
    const effectiveRows = { ...rows, inverter: effectiveInverter };
    const systemType = effectiveSystemType(effectiveRows, effectiveInverter);
    const solarEnabled = systemType !== "backup";
    if (solarEnabled) {
      drawRoofLayout(rows.panel);
      saveActiveLayoutSlope();
    }
    let layoutSummary = solarEnabled
      ? summarizeRoofLayoutSlopes(rows.panel)
      : { panels: 0, kwp: 0, materials: {}, slopes: [] };
    if (solarEnabled) syncPrimaryRoofInputs(layoutSummary);
    const panelW = Math.max(1, num(rows.panel.power_stc_w, 550));
    const annualConsumption = num(els.monthlyConsumption.value) * 12;
    const specificYield = num(rows.region.specific_yield_kwh_per_kwp_year, 950);
    let roofFactor = layoutRoofYieldFactor(layoutSummary);
    const performanceRatio = 0.85;
    const layoutPanels = solarEnabled ? Math.max(0, Math.ceil(num(layoutSummary.panels, 0))) : 0;
    const selfShare = num(els.selfShare.value, 70) / 100;
    const tariffValues = selectedTariffValues(rows.tariff);
    const retailTariff = tariffValues.retail;
    const exportTariff = tariffValues.export;
    const dayShare = num(els.dayShare.value, 65) / 100;
    const blendedDayNightTariff = tariffValues.day * dayShare + tariffValues.night * (1 - dayShare);

    const options = data.optionTiers.map((tier) => {
      const panels = layoutPanels;
      const kwp = panels * panelW / 1000;
      const annual = kwp * specificYield * performanceRatio * roofFactor.factor;
      const batteryQty = selectedBatteryQuantity(kwp, rows.battery);
      const cost = buildCost({ panels, kwp }, rows);
      const savings = annual * selfShare * retailTariff + annual * (1 - selfShare) * exportTariff;
      const dayNightBoost = Math.max(0, annualConsumption * (retailTariff - blendedDayNightTariff));
      const dayNightSavings = savings + dayNightBoost;
      return {
        tier,
        panels,
        kwp,
        annual,
        cost,
        coverage: annual / annualConsumption * 100,
        savings,
        dayNightSavings,
        payback: dayNightSavings > 0 ? cost / dayNightSavings : 0,
      };
    });

    const standard = options.find((item) => item.tier.tier === "Standard") || options[0];
    const equipment = equipmentWithEstimateBatteryQuantity(
      selectedEquipment(rows, effectiveInverter, standard.panels, standard.kwp)
    );
    const backupLoadPlan = backupLoadPlanFromUi(systemType);
    const storageSizing = storageEnergySizingForEquipment(equipment, backupLoadPlan, systemType);
    const generatorCharging = calculateGeneratorChargingForState(systemType, equipment, backupLoadPlan);
    const backupRuntime = calculateBackupRuntimeForEquipment(equipment, backupLoadPlan);
    const stringConfiguration = buildStringConfiguration(equipment, layoutSummary);
    if (solarEnabled) {
      applyStringConfigurationToSlopes(stringConfiguration);
      const activeSlope = roofLayoutState.activeSlope;
      loadLayoutSlope(activeSlope);
      drawRoofLayout(rows.panel);
      saveActiveLayoutSlope();
      layoutSummary = summarizeRoofLayoutSlopes(rows.panel);
    }
    roofFactor = layoutRoofYieldFactor(layoutSummary);
    const type = systemType;
    const showPayback = type === "grid";
    const monthly = monthKeys.map((key) => standard.annual * num(rows.monthlyProfile[key]) / 100);
    const surplus = buildSurplusMetrics(monthly, num(els.monthlyConsumption.value), tariffValues.export, equipment.selectedInverter);
    const winter = buildWinterMetrics(standard.annual, rows.monthlyProfile, num(els.monthlyConsumption.value));
    const estimate = buildEstimate(standard, effectiveRows, true, equipment, stringConfiguration, generatorCharging);
    const backupEstimateMessages = backupEstimateWarnings(systemType, estimate);
    const economics = buildEconomics(standard, rows, annualConsumption, tariffValues, selfShare, showPayback, roofFactor, winter, stringConfiguration);
    const recommendations = buildRecommendations(standard, effectiveRows, roofFactor, winter, stringConfiguration);
    const panelSpecs = buildPanelSpecs(rows.panel);
    const inverterSpecs = buildInverterSpecs(rows.inverter, effectiveInverter);
    const projectInputs = projectInputData();
    const integrity = validateProjectState({
      rows: effectiveRows,
      equipment,
      stringConfiguration,
      estimate,
      standard,
      layoutSummary,
      roofFactor,
      storageSizing,
      backupLoadPlan,
    });
    const backupEstimateStatus = backupEstimateMessages.length ? "WARNING" : "PASS";
    const projectStatus = mergeStatus([stringConfiguration.validationStatus, integrity.status, generatorCharging?.visible ? generatorCharging.status : "PASS", backupEstimateStatus]);
    currentProjectState = {
      rows: effectiveRows,
      baseRows: rows,
      projectInputs,
      systemType,
      solarEnabled,
      selectedPanel: equipment.selectedPanel,
      selectedInverter: equipment.selectedInverter,
      selectedBattery: equipment.selectedBattery,
      batteryQuantity: equipment.batteryQuantity,
      panelQuantity: equipment.panelQuantity,
      backupLoadPlan,
      storageSizing,
      stringConfiguration,
      generatorCharging,
      backupRuntime,
      estimate,
      standard,
      layoutSummary,
      roofFactor,
      winter,
      tariffValues,
      annualConsumption,
      monthly,
      surplus,
      benefitOptions: {
        includeDayNightBenefit: !!els.includeDayNightBenefit?.checked,
        includeMicrogenerationBenefit: !!els.includeMicrogenerationBenefit?.checked,
        hasBidirectionalMetering: !!els.hasBidirectionalMetering?.checked,
        hasMicrogenerationConnection: !!els.hasMicrogenerationConnection?.checked,
      },
      economics,
      recommendations,
      panelSpecs,
      inverterSpecs,
      validationStatus: projectStatus,
      validationMessages: [...stringConfiguration.validationMessages, ...integrity.messages, ...backupEstimateMessages, ...(generatorCharging?.visible ? generatorCharging.messages || [] : [])],
      isDraft: projectStatus === "ERROR",
    };

    els.systemSize.textContent = `${fmt(standard.kwp, 2)} кВтп`;
    els.panelCount.textContent = `${equipment.panelQuantity} шт. (по чертежу)`;
    els.stringCountMetric.textContent = `${stringConfiguration.stringCount} шт.`;
    els.annualGeneration.textContent = `${fmt(standard.annual)} кВт·ч/год`;
    els.winterGeneration.textContent = `${fmt(winter.generation)} кВт·ч`;
    els.winterCoverage.textContent = `${fmt(winter.coverage)} %`;
    els.roofFactor.textContent = `${fmt(roofFactor.factor * 100)} %`;
    els.paybackMetric.style.display = showPayback ? "" : "none";
    els.payback.textContent = showPayback ? `${fmt(standard.payback, 1)} лет` : "";
    els.statusNote.textContent = statusText(currentProjectState);

    renderRecommendations(recommendations);
    renderBatteryGuide(rows.battery);
    renderPanelSpecs(panelSpecs, rows.panel);
    renderInverterSpecs(inverterSpecs, rows.inverter);
    renderEstimate(estimate);
    renderEconomics(economics);
    renderGenerationSurplusSummary(surplus);
    renderTariffEfficiencyBlock(currentProjectState);
    renderBackupLoadPlan(backupLoadPlan);
    renderBackupAutonomy(currentProjectState);
    syncProposalTerms(currentProjectState.systemType);
    renderStorageEnergySizing(currentProjectState);
    renderDailyBackupSizing(systemType);
    renderGeneratorCharging(currentProjectState);
    updateSystemModeUi(currentProjectState);
    drawChart(monthly);
  }

  function safeCalculate() {
    try {
      calculate();
    } catch (error) {
      console.error(error);
      if (els.statusNote) {
        els.statusNote.textContent = `Расчет остановился из-за ошибки: ${error.message}. Обновите страницу Ctrl + F5; если повторится, пришлите скрин.`;
      }
    }
  }

  function validateProjectState(state) {
    const messages = [];
    const statuses = [];
    const { rows, equipment, stringConfiguration, estimate, standard, layoutSummary } = state;
    const push = (status, message) => {
      statuses.push(status);
      if (message) messages.push(message);
    };
    if (equipment.selectedPanel.model !== rows.panel.model) push("ERROR", "Модель панели различается между расчетом и выбранным оборудованием.");
    if (equipment.selectedInverter.model !== rows.inverter.model) push("ERROR", "Модель инвертора различается между расчетом и выбранным оборудованием.");
    if (equipment.selectedBattery.model !== rows.battery.model) push("ERROR", "Модель АКБ различается между расчетом и выбранным оборудованием.");
    const estimatePanels = estimate.find((row) => row.id === "panel")?.qty || 0;
    const estimateBatteryQty = estimate.find((row) => row.id === "battery")?.qty || 0;
    const layoutPanels = Math.ceil(num(layoutSummary.panels, 0));
    if (estimatePanels !== equipment.panelQuantity || layoutPanels !== equipment.panelQuantity) {
      push("ERROR", `Количество панелей не совпадает: чертеж ${layoutPanels}, расчет ${equipment.panelQuantity}, смета ${estimatePanels}.`);
    }
    if (estimateBatteryQty !== equipment.batteryQuantity) {
      push("ERROR", `Количество АКБ не совпадает: расчет ${equipment.batteryQuantity}, смета ${estimateBatteryQty}.`);
    }
    const batteryCheck = batteryVoltageCompatibility(equipment);
    if (batteryCheck.status === "ERROR") batteryCheck.messages.forEach((message) => push("ERROR", message));
    if (batteryCheck.calculationBlocked && batteryCheck.status !== "ERROR") {
      batteryCheck.messages.forEach((message) => push("UNKNOWN", message));
    }
    if (batteryPricePending({ ...equipment, estimate })) push("ERROR", "Не указана подтверждённая цена аккумуляторного шкафа; итоговая стоимость под ключ не определена.");
    if (state.storageSizing?.powerExceeded) push("ERROR", "Средняя нагрузка с собственным потреблением превышает номинальную мощность инвертора.");
    if (!state.storageSizing && supportsDailyBackup(state.systemType || effectiveSystemType(rows, equipment.selectedInverter))) {
      if (state.backupLoadPlan?.valid === false) push("WARNING", "Не задана положительная нагрузка для расчёта автономности АКБ.");
      if (num(state.backupLoadPlan?.effectiveAverageLoadW) > num(equipment.selectedInverter.nominal_ac_power_w)) {
        push("ERROR", "Средняя нагрузка объекта превышает номинальную мощность инвертора.");
      }
    }
    const expectedKwp = equipment.panelQuantity * num(equipment.selectedPanel.power_stc_w) / 1000;
    if (Math.abs(expectedKwp - standard.kwp) > 0.01) {
      push("ERROR", `Мощность массива не совпадает: ${fmt(expectedKwp, 2)} кВтп по панелям и ${fmt(standard.kwp, 2)} кВтп в итоге.`);
    }
    const roofStringCount = stringConfiguration.stringCount;
    if (roofStringCount < 0) push("ERROR", "Количество стрингов некорректно.");
    const sumRows = estimateTotal(estimate);
    const categorySum = ["Материал", "Доставка и разгрузка", "Работа"]
      .reduce((sum, section) => sum + estimate
        .filter((row) => row.section === section)
        .reduce((sectionSum, row) => sectionSum + row.qty * row.unitPrice, 0), 0);
    if (Math.abs(sumRows - categorySum) > 1) {
      push("ERROR", "Итоговая стоимость не совпадает с суммой категорий сметы.");
    }
    [equipment.selectedPanel, equipment.selectedInverter, equipment.selectedBattery].forEach((item) => {
      const status = publicDataStatus(item);
      if (status === "UNKNOWN") push("UNKNOWN", `${equipmentName(item)}: нет подтвержденных данных по части характеристик.`);
    });
    return {
      status: statuses.length ? mergeStatus(statuses) : "PASS",
      messages,
    };
  }

  function statusText(state) {
    const rows = state?.rows || selectedRows();
    if (!selectedInverters().length) {
      return "Для выбранных фильтров инвертора моделей нет. Измените производителя, тип или количество фаз.";
    }
    if (state?.validationStatus === "ERROR") {
      return "Конфигурация требует корректировки. Отчет помечен как черновой, окончательное коммерческое предложение заблокировано до исправления ошибок.";
    }
    if (state?.validationStatus === "WARNING") {
      return "Конфигурация рассчитана с предупреждениями. Перед коммерческим предложением проверьте инженерные сообщения.";
    }
    if (state?.validationStatus === "UNKNOWN") {
      return "Расчет возможен, но часть технических значений не подтверждена. Для КП нужно сверить datasheet.";
    }
    const flags = [rows.inverter.data_status, rows.panel.data_status, rows.battery.data_status].filter(Boolean);
    if (flags.includes("model_only_needs_datasheet")) {
      return "В выбранной связке есть оборудование без полного datasheet. Для теста можно, для КП нужно проверить.";
    }
    if (flags.includes("datasheet_local_pdf_suffix_review")) {
      return "Есть оборудование с параметрами из PDF, но требуется сверить суффикс модели.";
    }
    return "Выбранная связка подходит для чернового расчета. Перед КП сверить объект и нормы.";
  }

  function stringsPerMpptArray(inverter) {
    const mpptCount = Math.max(1, Math.floor(num(inverter?.mppt_count, 1)));
    const parts = String(inverter?.strings_per_mppt || "")
      .split("+")
      .map((item) => Math.max(1, Math.floor(num(item.trim(), 1))))
      .filter((item) => item > 0);
    if (mpptCount === 1 && parts.length > 1) return [parts.reduce((sum, item) => sum + item, 0)];
    return Array.from({ length: mpptCount }, (_, index) => parts[index] || parts[0] || 1);
  }

  function pvInputsForInverter(inverter) {
    return stringsPerMpptArray(inverter).flatMap((count, mpptIndex) => (
      Array.from({ length: count }, (_, inputIndex) => ({
        mppt: mpptIndex + 1,
        input: inputIndex + 1,
        label: count > 1 ? `PV ${mpptIndex + 1}.${inputIndex + 1}` : `PV ${mpptIndex + 1}`,
      }))
    ));
  }

  function updateLayoutMpptUi(inverter) {
    if (!els.layoutPvInput || !els.layoutMpptInfo) return;
    const effective = inverterWithManualInputs(inverter);
    const inputs = pvInputsForInverter(effective);
    const previous = els.layoutPvInput.value;
    els.layoutPvInput.innerHTML = inputs.map((input) => `<option value="${input.label}">${input.label}</option>`).join("");
    if (inputs.some((input) => input.label === previous)) {
      els.layoutPvInput.value = previous;
    }
    const mpptCount = Math.floor(num(effective.mppt_count));
    const perMppt = stringsPerMpptArray(effective);
    const groups = perMppt.map((count, index) => {
      const labels = Array.from({ length: count }, (_, inputIndex) => count > 1 ? `PV ${index + 1}.${inputIndex + 1}` : `PV ${index + 1}`);
      return `<div><span>${mpptCount > 0 ? `MPPT ${index + 1}` : "Условный PV-вход"}</span><strong>${labels.join(", ")}</strong></div>`;
    }).join("");
    const range = `${effective.mppt_voltage_min_v || "?"}-${effective.mppt_voltage_max_v || "?"} В`;
    const current = effective.max_input_current_per_mppt_a ? `${effective.max_input_current_per_mppt_a} А` : "Нет подтвержденных данных";
    els.layoutMpptInfo.innerHTML = `
      <div class="mpptSummary">
        <strong>${equipmentName(effective)}</strong>
        <span>${mpptCount > 0 ? `${mpptCount} MPPT` : "Количество MPPT не подтверждено; схема входов условная"} · входы: ${inputs.map((input) => input.label).join(", ")} · диапазон ${range} · ток MPPT ${current}</span>
      </div>
      <div class="mpptInputs">${groups}</div>
    `;
  }

  function selectedStringCount(panelCount, roofFactor = null) {
    if (panelCount <= 0) return 0;
    const source = roofFactor || roofYieldFactor();
    const strings = source.active.reduce((sum, slope) => sum + slope.stringsPerMppt, 0);
    return Math.max(1, Math.min(panelCount, strings || 1));
  }

  function nextNominal(value, nominals) {
    return nominals.find((item) => item >= value) || nominals[nominals.length - 1];
  }

  function pvProtection(panel, stringCount) {
    const isc = num(panel.isc_stc_a, 14);
    const fuseNominal = nextNominal(isc * 1.25, [15, 20, 25, 30, 35, 40]);
    const breakerNominal = nextNominal(isc * Math.max(1, stringCount) * 1.25, [16, 20, 25, 32, 40, 50, 63, 80, 100]);
    return {
      isc,
      fuseNominal,
      breakerNominal,
      fuseQty: stringCount > 0 ? stringCount * 2 : 0,
      holderQty: stringCount > 0 ? stringCount * 2 : 0,
      breakerQty: stringCount > 0 ? 1 : 0,
    };
  }

  function panelsForSlope(panelCount, slope, totalShare) {
    if (slope.panelCount > 0) return slope.panelCount;
    return Math.max(0, Math.round(panelCount * (slope.share || 100) / (totalShare || 100)));
  }

  function slopeStringLabel(slope) {
    const groups = slope.stringGroups || [];
    const parts = groups.map((group) => `S${group.id}: ${group.count} пан.`);
    if (slope.unassignedStringPanels) parts.push(`без стринга: ${slope.unassignedStringPanels} пан.`);
    return parts.length ? parts.join(", ") : "стринги не размечены";
  }

  function buildWinterMetrics(annualGeneration, monthlyProfile, monthlyConsumption) {
    const winterPct = num(monthlyProfile.dec_pct) + num(monthlyProfile.jan_pct) + num(monthlyProfile.feb_pct);
    const generation = annualGeneration * winterPct / 100;
    const consumption = monthlyConsumption * 3;
    return {
      generation,
      consumption,
      coverage: consumption > 0 ? generation / consumption * 100 : 0,
      pct: winterPct,
      avgMonth: generation / 3,
      avgDay: generation / 90,
    };
  }

  function buildSurplusMetrics(monthlyGeneration, monthlyConsumption, exportTariff, inverter) {
    const monthly = monthlyGeneration.map((value) => Math.max(0, num(value) - num(monthlyConsumption)));
    const annualKwh = monthly.reduce((sum, value) => sum + value, 0);
    const microgenerationEnabled = !!els.includeMicrogenerationBenefit?.checked;
    const hasBidirectionalMetering = !!els.hasBidirectionalMetering?.checked;
    const hasMicrogenerationConnection = !!els.hasMicrogenerationConnection?.checked;
    const gridExportUnsupported = inverter?.supports_grid_export === "false";
    const canSellToGrid = !gridExportUnsupported && microgenerationEnabled && hasBidirectionalMetering && hasMicrogenerationConnection;
    return {
      monthly,
      annualKwh,
      exportTariff: num(exportTariff),
      annualRevenueRub: canSellToGrid ? annualKwh * num(exportTariff) : 0,
      microgenerationEnabled,
      hasBidirectionalMetering,
      hasMicrogenerationConnection,
      canSellToGrid,
      gridExportUnsupported,
    };
  }

  function panelLayoutDimensions(panel) {
    const lengthM = num(panel.module_length_mm) / 1000;
    const widthM = num(panel.module_width_mm) / 1000;
    const fallback = { length: 2.278, width: 1.134, fallback: true };
    if (lengthM > 0 && widthM > 0) return { length: lengthM, width: widthM, fallback: false };
    return fallback;
  }

  function roofWidthAtY(layout, y) {
    return Math.max(0, roofRightAtY(layout, y) - roofLeftAtY(layout, y));
  }

  function roofRightAtY(layout, y) {
    if (layout.shape !== "hip" || layout.roofH <= 0) return (layout.bottomLeft ?? 0) + layout.bottomW;
    const ratio = Math.max(0, Math.min(1, y / layout.roofH));
    return layout.topRight + (layout.bottomRight - layout.topRight) * ratio;
  }

  function roofLeftAtY(layout, y) {
    if (layout.shape !== "hip" || layout.roofH <= 0) return layout.bottomLeft ?? 0;
    const ratio = Math.max(0, Math.min(1, y / layout.roofH));
    return layout.topLeft + (layout.bottomLeft - layout.topLeft) * ratio;
  }

  function roofCornerPoints(layout) {
    return [
      { id: "topLeft", x: roofLeftAtY(layout, 0), y: 0 },
      { id: "topRight", x: roofRightAtY(layout, 0), y: 0 },
      { id: "bottomRight", x: roofRightAtY(layout, layout.roofH), y: layout.roofH },
      { id: "bottomLeft", x: roofLeftAtY(layout, layout.roofH), y: layout.roofH },
    ];
  }

  function drawArrowHead(ctx, fromX, fromY, toX, toY) {
    const angle = Math.atan2(toY - fromY, toX - fromX);
    const size = 8;
    ctx.beginPath();
    ctx.moveTo(toX, toY);
    ctx.lineTo(toX - Math.cos(angle - Math.PI / 6) * size, toY - Math.sin(angle - Math.PI / 6) * size);
    ctx.lineTo(toX - Math.cos(angle + Math.PI / 6) * size, toY - Math.sin(angle + Math.PI / 6) * size);
    ctx.closePath();
    ctx.fill();
  }

  function drawDimensionArrow(ctx, x1, y1, x2, y2, label, vertical = false, edit = null) {
    ctx.save();
    ctx.strokeStyle = "#64748b";
    ctx.fillStyle = "#64748b";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    drawArrowHead(ctx, x2, y2, x1, y1);
    drawArrowHead(ctx, x1, y1, x2, y2);
    ctx.font = "13px Arial";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const textWidth = Math.max(48, ctx.measureText(label).width);
    let labelX = (x1 + x2) / 2;
    let labelY = (y1 + y2) / 2 - 13;
    if (vertical) {
      labelX = (x1 + x2) / 2 - 20;
      labelY = (y1 + y2) / 2;
      ctx.translate(labelX, labelY);
      ctx.rotate(-Math.PI / 2);
      ctx.fillText(label, 0, 0);
    } else {
      ctx.fillText(label, labelX, labelY);
    }
    ctx.restore();
    if (edit) {
      const padX = vertical ? 12 : textWidth / 2 + 8;
      const padY = vertical ? textWidth / 2 + 8 : 14;
      roofLayoutState.dimensionHandles.push({
        ...edit,
        x: labelX,
        y: labelY,
        minX: labelX - padX,
        maxX: labelX + padX,
        minY: labelY - padY,
        maxY: labelY + padY,
      });
    }
  }

  function panelInsideRoof(panel, layout) {
    const y1 = panel.y;
    const y2 = panel.y + panel.h;
    const overhang = num(layout.panelOverhang, 0);
    const left = Math.max(roofLeftAtY(layout, y1), roofLeftAtY(layout, y2)) + layout.setback - overhang;
    const right = Math.min(roofLeftAtY(layout, y1) + roofWidthAtY(layout, y1), roofLeftAtY(layout, y2) + roofWidthAtY(layout, y2)) - layout.setback + overhang;
    return panel.x >= left && panel.x + panel.w <= right && panel.y >= layout.setback - overhang && panel.y + panel.h <= layout.roofH - layout.setback + overhang;
  }

  function buildRoofLayout(panel, source = els) {
    const shape = sourceValue(source, "layoutRoofShape", "rectangle");
    const bottomW = Math.max(0, num(sourceValue(source, "layoutRoofWidth", 10)));
    const topWRaw = Math.max(0, num(sourceValue(source, "layoutRoofTopWidth", 6)));
    const topW = shape === "hip" ? Math.max(0.1, topWRaw || bottomW) : bottomW;
    const topOffsetRaw = num(sourceValue(source, "layoutRoofTopOffset", Math.max(0, (bottomW - topW) / 2)), Math.max(0, (bottomW - topW) / 2));
    const rawTopLeft = shape === "hip" ? topOffsetRaw : 0;
    const rawTopRight = rawTopLeft + topW;
    const rawBottomLeft = 0;
    const rawBottomRight = bottomW;
    const minX = Math.min(rawBottomLeft, rawTopLeft);
    const maxX = Math.max(rawBottomRight, rawTopRight);
    const roofW = Math.max(0, maxX - minX);
    const topLeft = rawTopLeft - minX;
    const topRight = rawTopRight - minX;
    const bottomLeft = rawBottomLeft - minX;
    const bottomRight = rawBottomRight - minX;
    const roofH = Math.max(0, num(sourceValue(source, "layoutRoofHeight", 6)));
    const setback = Math.max(0, num(sourceValue(source, "layoutSetback", 0.3)));
    const gap = Math.max(0, num(sourceValue(source, "layoutGap", 0.03)));
    const panelOverhang = Math.max(0, num(sourceValue(source, "layoutPanelOverhang", 0.2)));
    const maxPanels = Math.max(0, Math.floor(num(sourceValue(source, "layoutMaxPanels", 0))));
    const dims = panelLayoutDimensions(panel);
    const portrait = sourceValue(source, "layoutPanelOrientation", "portrait") === "portrait";
    const panelW = portrait ? dims.width : dims.length;
    const panelH = portrait ? dims.length : dims.width;
    const usableH = Math.max(0, roofH - setback * 2 + panelOverhang * 2);
    const rows = panelH > 0 ? Math.max(0, Math.floor((usableH + gap) / (panelH + gap))) : 0;
    const layoutBase = { shape, bottomW, topW, topOffset: topOffsetRaw, minX, maxW: roofW, roofW, roofH, topLeft, topRight, bottomLeft, bottomRight, setback, gap, panelW, panelH };
    const rowCols = [];
    for (let row = 0; row < rows; row += 1) {
      const y = setback - panelOverhang + row * (panelH + gap);
      const left = Math.max(roofLeftAtY(layoutBase, y), roofLeftAtY(layoutBase, y + panelH)) + setback - panelOverhang;
      const right = Math.min(
        roofLeftAtY(layoutBase, y) + roofWidthAtY(layoutBase, y),
        roofLeftAtY(layoutBase, y + panelH) + roofWidthAtY(layoutBase, y + panelH)
      ) - setback + panelOverhang;
      rowCols.push(panelW > 0 ? Math.max(0, Math.floor((right - left + gap) / (panelW + gap))) : 0);
    }
    const cols = rowCols.reduce((max, value) => Math.max(max, value), 0);
    const capacity = rowCols.reduce((sum, value) => sum + value, 0);
    const panels = maxPanels > 0 ? Math.min(capacity, maxPanels) : capacity;
    const panelArea = panelW * panelH;
    const roofArea = shape === "hip" ? (bottomW + topW) / 2 * roofH : roofW * roofH;
    const kwp = panels * num(panel.power_stc_w) / 1000;
    const profileLength = Math.max(0.1, num(sourceValue(source, "layoutProfileLength", 3.5), 3.5));
    const cableType = sourceValue(source, "layoutCableType", "2x6") === "2x4" ? "2x4" : "2x6";
    const cableLength = Math.max(0, num(sourceValue(source, "layoutCableLength", 0)));
    return {
      roofW,
      roofH,
      shape,
      bottomW,
      topW,
      topOffset: topOffsetRaw,
      minX,
      maxW: roofW,
      topLeft,
      topRight,
      bottomLeft,
      bottomRight,
      setback,
      gap,
      panelOverhang,
      panelW,
      panelH,
      rows,
      cols,
      rowCols,
      capacity,
      panels,
      panelArea,
      roofArea,
      kwp,
      profileLength,
      profileOverhang: 0.2,
      cableType,
      cableLength,
      fallback: dims.fallback,
      orientation: portrait ? "портрет" : "альбом",
    };
  }

  function buildAutoLayoutPanels(layout) {
    const panels = [];
    let drawn = 0;
    for (let row = 0; row < layout.rows; row += 1) {
      const y = layout.setback - layout.panelOverhang + row * (layout.panelH + layout.gap);
      const left = Math.max(roofLeftAtY(layout, y), roofLeftAtY(layout, y + layout.panelH)) + layout.setback - layout.panelOverhang;
      const right = Math.min(
        roofLeftAtY(layout, y) + roofWidthAtY(layout, y),
        roofLeftAtY(layout, y + layout.panelH) + roofWidthAtY(layout, y + layout.panelH)
      ) - layout.setback + layout.panelOverhang;
      const colCount = layout.rowCols[row] || 0;
      const rowSpan = colCount * layout.panelW + Math.max(0, colCount - 1) * layout.gap;
      const startX = left + Math.max(0, (right - left - rowSpan) / 2);
      for (let col = 0; col < colCount; col += 1) {
        if (drawn >= layout.panels) break;
        panels.push({
          x: startX + col * (layout.panelW + layout.gap),
          y,
          w: layout.panelW,
          h: layout.panelH,
          rotated: false,
        });
        drawn += 1;
      }
    }
    return panels;
  }

  function clampLayoutPanel(panel, layout) {
    const rotated = Boolean(panel.rotated);
    const next = normalizeLayoutPanel({ ...panel, rotated }, layout);
    const overhang = num(layout.panelOverhang, 0);
    const y = Math.max(layout.setback - overhang, Math.min(layout.roofH - next.h - layout.setback + overhang, next.y));
    const left = Math.max(roofLeftAtY(layout, y), roofLeftAtY(layout, y + next.h)) + layout.setback - overhang;
    const right = Math.min(roofLeftAtY(layout, y) + roofWidthAtY(layout, y), roofLeftAtY(layout, y + next.h) + roofWidthAtY(layout, y + next.h)) - layout.setback + overhang;
    return {
      ...next,
      x: Math.max(left, Math.min(right - next.w, next.x)),
      y,
    };
  }

  function normalizeLayoutPanel(panel, layout) {
    const rotated = Boolean(panel.rotated);
    return {
      ...panel,
      rotated,
      w: rotated ? layout.panelH : layout.panelW,
      h: rotated ? layout.panelW : layout.panelH,
    };
  }

  function panelsOverlap(a, b) {
    const gap = 0.005;
    return a.x < b.x + b.w - gap
      && a.x + a.w > b.x + gap
      && a.y < b.y + b.h - gap
      && a.y + a.h > b.y + gap;
  }

  function stringColor(stringId) {
    const colors = ["#2563eb", "#dc2626", "#7c3aed", "#ea580c", "#0891b2", "#65a30d", "#be185d", "#0f766e"];
    return colors[Math.max(0, num(stringId, 1) - 1) % colors.length];
  }

  function panelStringGroups(panels) {
    const groups = new Map();
    let unassigned = 0;
    panels.forEach((panel) => {
      const id = Math.max(0, Math.floor(num(panel.stringId, 0)));
      if (id > 0) {
        const group = groups.get(id) || { count: 0, pvInput: panel.pvInput || "" };
        group.count += 1;
        if (!group.pvInput && panel.pvInput) group.pvInput = panel.pvInput;
        groups.set(id, group);
      } else {
        unassigned += 1;
      }
    });
    return {
      groups: [...groups.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([id, group]) => ({ id, count: group.count, pvInput: group.pvInput, mppt: num(String(group.pvInput || "").match(/PV\s+(\d+)/i)?.[1], 1) })),
      unassigned,
      count: groups.size + (unassigned > 0 ? 1 : 0),
    };
  }

  function nextStringId(panels) {
    const ids = panels.map((panel) => Math.floor(num(panel.stringId, 0))).filter((id) => id > 0);
    return (ids.length ? Math.max(...ids) : 0) + 1;
  }

  function selectedPanelIndices() {
    if (roofLayoutState.selectedPanels.length) return roofLayoutState.selectedPanels.slice();
    if (roofLayoutState.selected >= 0) return [roofLayoutState.selected];
    return [];
  }

  function validPanelPlacement(panel, index, panels, layout) {
    return panelInsideRoof(panel, layout)
      && panels.every((other, otherIndex) => otherIndex === index || !panelsOverlap(panel, other));
  }

  function snapLayoutPanel(panel, index, panels, layout, tolerance) {
    const moved = panels.map((other, otherIndex) => otherIndex === index ? panel : other);
    return snapLayoutPanelGroup(moved, [index], layout, tolerance)[index];
  }

  function snapLayoutPanelGroup(panels, indices, layout, tolerance) {
    const gap = Math.max(0, num(layout.gap, 0.03));
    const selected = new Set(indices);
    const candidates = [];
    const nearestAlignment = (value, targets) => targets
      .filter((target) => Math.abs(target - value) <= tolerance)
      .sort((a, b) => Math.abs(a - value) - Math.abs(b - value))[0];

    indices.forEach((index) => {
      const panel = panels[index];
      panels.forEach((other, otherIndex) => {
        if (selected.has(otherIndex)) return;
        const alignedY = nearestAlignment(panel.y, [other.y, other.y + other.h - panel.h]);
        const y = alignedY ?? panel.y;
        if (y < other.y + other.h && y + panel.h > other.y) {
          [other.x - panel.w - gap, other.x + other.w + gap].forEach((x) => {
            if (Math.abs(x - panel.x) <= tolerance) candidates.push({ dx: x - panel.x, dy: y - panel.y, aligned: alignedY !== undefined });
          });
        }
        const alignedX = nearestAlignment(panel.x, [other.x, other.x + other.w - panel.w]);
        const x = alignedX ?? panel.x;
        if (x < other.x + other.w && x + panel.w > other.x) {
          [other.y - panel.h - gap, other.y + other.h + gap].forEach((y) => {
            if (Math.abs(y - panel.y) <= tolerance) candidates.push({ dx: x - panel.x, dy: y - panel.y, aligned: alignedX !== undefined });
          });
        }
      });
    });
    // Prefer a complete row/column alignment over a zero-distance side contact.
    candidates.sort((a, b) => Number(b.aligned) - Number(a.aligned)
      || Math.hypot(a.dx, a.dy) - Math.hypot(b.dx, b.dy));
    for (const offset of candidates) {
      const moved = panels.map((panel, index) => selected.has(index)
        ? { ...panel, x: panel.x + offset.dx, y: panel.y + offset.dy } : panel);
      if (indices.every((index) => validPanelPlacement(moved[index], index, moved, layout))) return moved;
    }
    return panels;
  }

  function cleanManualPanelsForLayout(panels, layout) {
    return panels
      .map((item) => normalizeLayoutPanel(item, layout))
      .filter((panel) => panelInsideRoof(panel, layout));
  }

  function validPanelGroup(panels, layout) {
    return panels.every((panel) => panelInsideRoof(panel, layout));
  }

  function candidatePanelSpots(layout) {
    const baseLayout = { ...layout, panels: layout.capacity };
    const autoSpots = buildAutoLayoutPanels(baseLayout);
    if (autoSpots.length) return autoSpots;
    const spots = [];
    const stepX = Math.max(layout.gap || 0.03, 0.05);
    const stepY = Math.max(layout.gap || 0.03, 0.05);
    for (let y = layout.setback - layout.panelOverhang; y <= layout.roofH - layout.panelH - layout.setback + layout.panelOverhang; y += stepY) {
      const left = Math.max(roofLeftAtY(layout, y), roofLeftAtY(layout, y + layout.panelH)) + layout.setback - layout.panelOverhang;
      const right = Math.min(
        roofLeftAtY(layout, y) + roofWidthAtY(layout, y),
        roofLeftAtY(layout, y + layout.panelH) + roofWidthAtY(layout, y + layout.panelH)
      ) - layout.setback + layout.panelOverhang;
      for (let x = left; x <= right - layout.panelW; x += stepX) {
        spots.push({ x, y, w: layout.panelW, h: layout.panelH, rotated: false });
      }
    }
    return spots;
  }

  function nextFreePanelSpot(layout, panels) {
    const existing = panels.map((panel) => normalizeLayoutPanel(panel, layout));
    return candidatePanelSpots(layout)
      .map((panel) => normalizeLayoutPanel(panel, layout))
      .find((panel) => panelInsideRoof(panel, layout) && existing.every((item) => !panelsOverlap(panel, item)));
  }

  function selectedPanelAnchor() {
    if (roofLayoutState.selected >= 0) return roofLayoutState.selected;
    if (roofLayoutState.selectedPanels.length) return roofLayoutState.selectedPanels[roofLayoutState.selectedPanels.length - 1];
    return roofLayoutState.panels.length - 1;
  }

  function adjacentPanelSpot(layout, panels) {
    const anchorIndex = selectedPanelAnchor();
    if (anchorIndex < 0 || !panels[anchorIndex]) return null;
    const existing = panels.map((panel) => normalizeLayoutPanel(panel, layout));
    const anchor = existing[anchorIndex];
    const gap = Math.max(0, num(layout.gap, 0.03));
    const proto = normalizeLayoutPanel({ rotated: Boolean(anchor.rotated) }, layout);
    const candidates = [
      { x: anchor.x + anchor.w + gap, y: anchor.y },
      { x: anchor.x - proto.w - gap, y: anchor.y },
      { x: anchor.x, y: anchor.y + anchor.h + gap },
      { x: anchor.x, y: anchor.y - proto.h - gap },
    ].map((item) => normalizeLayoutPanel({ ...item, rotated: Boolean(anchor.rotated) }, layout));
    return candidates.find((panel) => (
      panelInsideRoof(panel, layout)
      && existing.every((item, index) => index === anchorIndex || !panelsOverlap(panel, item))
    ));
  }

  function movePanelGroup(deltaX, deltaY, layout, indices = roofLayoutState.selectedPanels) {
    const selected = new Set(indices);
    const moved = roofLayoutState.panels.map((panel, index) => normalizeLayoutPanel({
      ...panel,
      x: selected.has(index) ? panel.x + deltaX : panel.x,
      y: selected.has(index) ? panel.y + deltaY : panel.y,
    }, layout));
    if (!validPanelGroup(moved, layout)) return false;
    roofLayoutState.panels = moved;
    roofLayoutState.selected = -1;
    roofLayoutState.selectedRail = -1;
    roofLayoutState.selectedPanels = indices.slice();
    return true;
  }

  function layoutRows(panels, layout) {
    const sorted = panels.slice().sort((a, b) => a.y - b.y || a.x - b.x);
    const groups = [];
    sorted.forEach((panel) => {
      const center = panel.y + panel.h / 2;
      let group = groups.find((item) => Math.abs(item.center - center) <= layout.panelH * 0.45);
      if (!group) {
        group = { center, panels: [] };
        groups.push(group);
      }
      group.panels.push(panel);
      group.center = group.panels.reduce((sum, item) => sum + item.y + item.h / 2, 0) / group.panels.length;
    });
    return groups.map((group) => ({
      ...group,
      panels: group.panels.sort((a, b) => a.x - b.x),
    }));
  }

  function layoutRowsWithIndexes(indexes, layout) {
    const indexed = indexes
      .map((index) => ({ index, panel: normalizeLayoutPanel(roofLayoutState.panels[index], layout) }))
      .filter((item) => item.panel);
    const rows = [];
    indexed
      .sort((a, b) => a.panel.y - b.panel.y || a.panel.x - b.panel.x)
      .forEach((item) => {
        const center = item.panel.y + item.panel.h / 2;
        let row = rows.find((candidate) => Math.abs(candidate.center - center) <= layout.panelH * 0.45);
        if (!row) {
          row = { center, items: [] };
          rows.push(row);
        }
        row.items.push(item);
        row.center = row.items.reduce((sum, entry) => sum + entry.panel.y + entry.panel.h / 2, 0) / row.items.length;
      });
    return rows.map((row) => ({
      ...row,
      items: row.items.sort((a, b) => a.panel.x - b.panel.x),
    }));
  }

  function alignLayoutPanels() {
    enableManualLayoutFromCurrent();
    const rows = selectedRows();
    const layout = buildRoofLayout(rows.panel);
    const indexes = selectedPanelIndices().length > 1
      ? selectedPanelIndices()
      : roofLayoutState.panels.map((_, index) => index);
    if (!indexes.length) {
      els.roofLayoutNote.textContent = "На листе нет панелей для выравнивания.";
      return;
    }
    const gap = 0.02;
    els.layoutGap.value = gap;
    const nextPanels = roofLayoutState.panels.map((panel) => normalizeLayoutPanel(panel, layout));
    layoutRowsWithIndexes(indexes, layout).forEach((row) => {
      const rowY = Math.min(...row.items.map((item) => item.panel.y));
      const rowSpan = row.items.reduce((sum, item) => sum + item.panel.w, 0) + Math.max(0, row.items.length - 1) * gap;
      const sample = row.items[0].panel;
      const left = Math.max(roofLeftAtY(layout, rowY), roofLeftAtY(layout, rowY + sample.h)) + layout.setback - layout.panelOverhang;
      const right = Math.min(
        roofLeftAtY(layout, rowY) + roofWidthAtY(layout, rowY),
        roofLeftAtY(layout, rowY + sample.h) + roofWidthAtY(layout, rowY + sample.h)
      ) - layout.setback + layout.panelOverhang;
      let x = Math.max(left, Math.min(right - rowSpan, row.items[0].panel.x));
      row.items.forEach((item) => {
        nextPanels[item.index] = {
          ...nextPanels[item.index],
          x,
          y: rowY,
        };
        x += item.panel.w + gap;
      });
    });
    if (!validPanelGroup(nextPanels, layout)) {
      els.roofLayoutNote.textContent = "Не удалось выровнять: панели выходят за границы или пересекаются.";
      return;
    }
    roofLayoutState.panels = nextPanels;
    roofLayoutState.selected = -1;
    roofLayoutState.selectedPanels = indexes.slice().sort((a, b) => a - b);
    roofLayoutState.selectedRail = -1;
    els.roofLayoutNote.textContent = `Панели выровнены, зазор ${fmt(gap, 2)} м.`;
    safeCalculate();
  }

  function rowRailSegments(row, layout) {
    if (!row.panels.length) return [];
    const rawMinX = Math.min(...row.panels.map((panel) => panel.x));
    const rawMaxX = Math.max(...row.panels.map((panel) => panel.x + panel.w));
    const first = row.panels[0];
    const overhang = num(layout.profileOverhang, 0.2);
    return [first.y + first.h * 0.28, first.y + first.h * 0.72]
      .map((railY) => {
        const roofLeft = roofLeftAtY(layout, railY);
        const roofRight = roofLeft + roofWidthAtY(layout, railY);
        const minX = Math.max(roofLeft, rawMinX - overhang);
        const maxX = Math.min(roofRight, rawMaxX + overhang);
        return {
          y: railY,
          minX,
          maxX,
          span: Math.max(0, maxX - minX),
        };
      })
      .filter((segment) => segment.span > 0);
  }

  function rowClampMarkers(row) {
    if (!row.panels.length) return [];
    const panels = row.panels.slice().sort((a, b) => a.x - b.x);
    const first = panels[0];
    const last = panels[panels.length - 1];
    const railYs = [first.y + first.h * 0.28, first.y + first.h * 0.72];
    const markers = [];
    railYs.forEach((railY) => {
      markers.push({ type: "end", x: first.x, y: railY });
      markers.push({ type: "end", x: last.x + last.w, y: railY });
      for (let index = 0; index < panels.length - 1; index += 1) {
        const left = panels[index];
        const right = panels[index + 1];
        markers.push({ type: "inter", x: (left.x + left.w + right.x) / 2, y: railY });
      }
    });
    return markers;
  }

  function autoLayoutRails(panels, layout) {
    return layoutRows(panels, layout)
      .filter((row) => row.panels.length)
      .flatMap((row) => rowRailSegments(row, layout));
  }

  function railOrientation(rail) {
    return rail?.orientation === "vertical" ? "vertical" : "horizontal";
  }

  function railEndpoints(rail) {
    if (railOrientation(rail) === "vertical") {
      const x = num(rail.x, (num(rail.minX) + num(rail.maxX)) / 2);
      const minY = Math.min(num(rail.minY, num(rail.y, 0)), num(rail.maxY, num(rail.y, 0)));
      const maxY = Math.max(num(rail.minY, num(rail.y, 0)), num(rail.maxY, num(rail.y, 0)));
      return { x1: x, y1: minY, x2: x, y2: maxY, span: Math.max(0, maxY - minY) };
    }
    const minX = Math.min(num(rail.minX, 0), num(rail.maxX, 0));
    const maxX = Math.max(num(rail.minX, 0), num(rail.maxX, 0));
    const y = num(rail.y, 0);
    return { x1: minX, y1: y, x2: maxX, y2: y, span: Math.max(0, maxX - minX) };
  }

  function clampLayoutRail(rail, layout) {
    const orientation = railOrientation(rail);
    if (orientation === "vertical") {
      const endpoints = railEndpoints(rail);
      const requestedSpan = Math.max(0.1, endpoints.span || layout.profileLength);
      const span = Math.min(requestedSpan, Math.max(0.1, layout.roofH));
      const minY = Math.max(0, Math.min(layout.roofH - span, endpoints.y1));
      const maxY = minY + span;
      const midY = minY + span / 2;
      const roofLeft = roofLeftAtY(layout, midY);
      const roofRight = roofLeft + roofWidthAtY(layout, midY);
      const x = Math.max(roofLeft, Math.min(roofRight, endpoints.x1));
      return {
        ...rail,
        orientation,
        x,
        minY,
        maxY,
        y: midY,
        minX: x,
        maxX: x,
        span,
      };
    }
    const y = Math.max(0, Math.min(layout.roofH, rail.y));
    const roofLeft = roofLeftAtY(layout, y);
    const roofRight = roofLeft + roofWidthAtY(layout, y);
    const roofSpan = Math.max(0, roofRight - roofLeft);
    const requestedSpan = Math.max(0.1, rail.maxX - rail.minX);
    const span = Math.min(requestedSpan, roofSpan);
    const minX = Math.max(roofLeft, Math.min(roofRight - span, rail.minX));
    return {
      ...rail,
      orientation,
      y,
      minX,
      maxX: minX + span,
      x: minX + span / 2,
      span,
    };
  }

  function railsTouch(a, b, tolerance = 0.08) {
    const aOrientation = railOrientation(a);
    const bOrientation = railOrientation(b);
    if (aOrientation !== bOrientation) return false;
    if (aOrientation === "vertical") {
      if (Math.abs(a.x - b.x) > tolerance) return false;
      return Math.abs(a.maxY - b.minY) <= tolerance || Math.abs(b.maxY - a.minY) <= tolerance;
    }
    if (Math.abs(a.y - b.y) > tolerance) return false;
    return Math.abs(a.maxX - b.minX) <= tolerance || Math.abs(b.maxX - a.minX) <= tolerance;
  }

  function connectedRailIndices(startIndex, rails) {
    const connected = new Set([startIndex]);
    let changed = true;
    while (changed) {
      changed = false;
      rails.forEach((rail, index) => {
        if (connected.has(index)) return;
        const touchesGroup = [...connected].some((groupIndex) => railsTouch(rail, rails[groupIndex]));
        if (touchesGroup) {
          connected.add(index);
          changed = true;
        }
      });
    }
    return [...connected].sort((a, b) => a - b);
  }

  function snapRailGroup(movedRails, groupIndices, allRails, layout) {
    const yTolerance = 0.12;
    const xTolerance = 0.12;
    const excluded = new Set(groupIndices);
    const otherRails = allRails.filter((_, index) => !excluded.has(index));
    const orientation = railOrientation(movedRails[0]);
    if (movedRails.some((rail) => railOrientation(rail) !== orientation)) return movedRails;
    if (orientation === "vertical") {
      let xDelta = 0;
      let bestX = xTolerance;
      movedRails.forEach((rail) => {
        otherRails.filter((other) => railOrientation(other) === "vertical").forEach((other) => {
          const distance = Math.abs(rail.x - other.x);
          if (distance < bestX) {
            bestX = distance;
            xDelta = other.x - rail.x;
          }
        });
      });
      let next = movedRails.map((rail) => clampLayoutRail({ ...rail, x: rail.x + xDelta }, layout));
      let yDelta = 0;
      let bestY = yTolerance;
      next.forEach((rail) => {
        otherRails.filter((other) => railOrientation(other) === "vertical").forEach((other) => {
          [
            { distance: Math.abs(rail.maxY - other.minY), delta: other.minY - rail.maxY },
            { distance: Math.abs(rail.minY - other.maxY), delta: other.maxY - rail.minY },
          ].forEach((candidate) => {
            if (Math.abs(rail.x - other.x) <= xTolerance && candidate.distance < bestY) {
              bestY = candidate.distance;
              yDelta = candidate.delta;
            }
          });
        });
      });
      if (yDelta) {
        next = next.map((rail) => clampLayoutRail({ ...rail, minY: rail.minY + yDelta, maxY: rail.maxY + yDelta }, layout));
      }
      return next;
    }
    let yDelta = 0;
    let bestY = yTolerance;
    movedRails.forEach((rail) => {
      otherRails.forEach((other) => {
        const distance = Math.abs(rail.y - other.y);
        if (distance < bestY) {
          bestY = distance;
          yDelta = other.y - rail.y;
        }
      });
    });
    let next = movedRails.map((rail) => clampLayoutRail({ ...rail, y: rail.y + yDelta }, layout));
    let xDelta = 0;
    let bestX = xTolerance;
    next.forEach((rail) => {
      otherRails.forEach((other) => {
        [
          { distance: Math.abs(rail.maxX - other.minX), delta: other.minX - rail.maxX },
          { distance: Math.abs(rail.minX - other.maxX), delta: other.maxX - rail.minX },
        ].forEach((candidate) => {
          if (Math.abs(rail.y - other.y) <= yTolerance && candidate.distance < bestX) {
            bestX = candidate.distance;
            xDelta = candidate.delta;
          }
        });
      });
    });
    if (xDelta) {
      next = next.map((rail) => clampLayoutRail({ ...rail, minX: rail.minX + xDelta, maxX: rail.maxX + xDelta }, layout));
    }
    return next;
  }

  function calculateLayoutMaterials(panels, layout, manualRails = null) {
    const rows = layoutRows(panels, layout).filter((row) => row.panels.length);
    let rails = [];
    let clampMarkers = [];
    let railPieces = 0;
    let railConnectors = 0;
    let roofMounts = 0;
    let railMeters = 0;
    if (manualRails !== null) {
      rails = manualRails.map((rail) => clampLayoutRail(rail, layout));
      rows.forEach((row) => {
        row.rails = [];
      });
    } else {
      rows.forEach((row) => {
        row.rails = rowRailSegments(row, layout);
        rails.push(...row.rails);
      });
    }
    rows.forEach((row) => {
      clampMarkers.push(...rowClampMarkers(row));
    });
    const railJoints = [];
    rails.forEach((rail) => {
      const piecesPerRail = Math.max(1, Math.ceil(rail.span / layout.profileLength));
      railConnectors += Math.max(0, piecesPerRail - 1);
      roofMounts += Math.ceil(rail.span) + 1;
      railMeters += rail.span;
      if (railOrientation(rail) === "vertical") {
        rail.joints = Array.from({ length: Math.max(0, piecesPerRail - 1) }, (_, index) => rail.minY + layout.profileLength * (index + 1))
          .filter((y) => y > rail.minY && y < rail.maxY);
        rail.joints.forEach((y) => railJoints.push({ x: rail.x, y }));
      } else {
        rail.joints = Array.from({ length: Math.max(0, piecesPerRail - 1) }, (_, index) => rail.minX + layout.profileLength * (index + 1))
          .filter((x) => x > rail.minX && x < rail.maxX);
        rail.joints.forEach((x) => railJoints.push({ x, y: rail.y }));
      }
    });
    rails.forEach((rail, index) => {
      rails.slice(index + 1).forEach((other) => {
        if (!railsTouch(rail, other)) return;
        const vertical = railOrientation(rail) === "vertical";
        const x = vertical
          ? (rail.x + other.x) / 2
          : (Math.abs(rail.maxX - other.minX) <= Math.abs(other.maxX - rail.minX)
            ? (rail.maxX + other.minX) / 2
            : (other.maxX + rail.minX) / 2);
        const y = vertical
          ? (Math.abs(rail.maxY - other.minY) <= Math.abs(other.maxY - rail.minY)
            ? (rail.maxY + other.minY) / 2
            : (other.maxY + rail.minY) / 2)
          : (rail.y + other.y) / 2;
        railConnectors += 1;
        railJoints.push({ x, y });
      });
    });
    railPieces = railMeters > 0 ? Math.ceil(railMeters / layout.profileLength) : 0;
    return {
      rows,
      rails,
      railJoints,
      clampMarkers,
      panels: panels.length,
      railPieces,
      railConnectors,
      roofMounts,
      endClamps: rows.length * 4,
      middleClamps: rows.reduce((sum, row) => sum + Math.max(0, row.panels.length - 1) * 2, 0),
      railMeters,
      profileLength: layout.profileLength,
      cableType: layout.cableType,
      cableLength: layout.cableLength,
    };
  }

  function layoutSnapshotForSlope(slope, index, panel) {
    const layout = buildRoofLayout(panel, slope);
    let panels = slope.manual
      ? cleanManualPanelsForLayout(plainClone(slope.panels) || [], layout)
      : (slope.autoStringed && Array.isArray(slope.panels) && slope.panels.length === layout.panels
        ? (plainClone(slope.panels) || []).map((item) => normalizeLayoutPanel(item, layout))
        : buildAutoLayoutPanels(layout));
    let manualRails = null;
    if (slope.manual) {
      manualRails = (plainClone(slope.rails) || []).map((rail) => clampLayoutRail(rail, layout));
      panels = panels.filter((item) => item.w > 0 && item.h > 0);
    }
    layout.panels = panels.length;
    layout.kwp = panels.length * num(panel.power_stc_w) / 1000;
    const materials = calculateLayoutMaterials(panels, layout, manualRails);
    const strings = panelStringGroups(panels);
    const tilt = Math.max(0, Math.min(90, num(slope.layoutSlopeTilt, 35)));
    const azimuth = slope.layoutSlopeAzimuth || "south";
    Object.assign(slope, {
      name: `Скат ${index + 1}`,
      panels: plainClone(panels) || [],
      rails: slope.manual ? plainClone(materials.rails) || [] : plainClone(slope.rails) || [],
      materials: plainClone(materials),
      panelCount: materials.panels,
      kwp: layout.kwp,
    });
    return {
      index,
      name: slope.name,
      layout,
      materials,
      panelCount: materials.panels,
      kwp: layout.kwp,
      tilt,
      azimuth,
      stringGroups: strings.groups,
      unassignedStringPanels: strings.unassigned,
      stringsPerMppt: Math.max(1, strings.count),
    };
  }

  function sumLayoutMaterials(snapshots) {
    const total = {
      rows: [],
      rails: [],
      railJoints: [],
      clampMarkers: [],
      panels: 0,
      rowCount: 0,
      railPieces: 0,
      railConnectors: 0,
      roofMounts: 0,
      endClamps: 0,
      middleClamps: 0,
      railMeters: 0,
      profileLength: 0,
      profileLabel: "",
      cableByType: {},
      cableLength: 0,
    };
    const profileLengths = new Set();
    snapshots.forEach((snapshot) => {
      const materials = snapshot.materials;
      if (!materials) return;
      total.panels += materials.panels || 0;
      total.rowCount += materials.rows?.length || 0;
      total.railPieces += materials.railPieces || 0;
      total.railConnectors += materials.railConnectors || 0;
      total.roofMounts += materials.roofMounts || 0;
      total.endClamps += materials.endClamps || 0;
      total.middleClamps += materials.middleClamps || 0;
      total.railMeters += materials.railMeters || 0;
      if (materials.cableLength > 0) {
        const cableType = materials.cableType === "2x4" ? "2x4" : "2x6";
        total.cableByType[cableType] = (total.cableByType[cableType] || 0) + materials.cableLength;
        total.cableLength += materials.cableLength;
      }
      if (materials.profileLength) profileLengths.add(num(materials.profileLength, 0));
    });
    const lengths = [...profileLengths].filter(Boolean).sort((a, b) => a - b);
    total.profileLength = lengths.length === 1 ? lengths[0] : lengths[0] || 0;
    total.profileLabel = lengths.length
      ? lengths.map((value) => `${fmt(value, 1)} м`).join(" / ")
      : "профиль";
    return total;
  }

  function layoutRoofYieldFactor(summary) {
    const slopes = summary.slopes.map((slope) => {
      const base = singleRoofFactor(slope.tilt, slope.azimuth);
      return {
        name: slope.name,
        panelCount: slope.panelCount,
        share: 100,
        connection: "series",
        connectionText: "последовательное",
        stringsPerMppt: slope.stringsPerMppt,
        stringGroups: slope.stringGroups || [],
        unassignedStringPanels: slope.unassignedStringPanels || 0,
        ...base,
      };
    });
    const active = slopes.filter((slope) => slope.panelCount > 0);
    const weighted = active.length ? active : slopes.slice(0, 1);
    const manualPanelTotal = active.reduce((sum, slope) => sum + slope.panelCount, 0);
    const totalShare = manualPanelTotal || 100;
    const factor = manualPanelTotal
      ? active.reduce((sum, slope) => sum + slope.factor * slope.panelCount, 0) / manualPanelTotal
      : (weighted[0]?.factor || 1);
    const label = weighted.map((slope) => {
      const basis = `${slope.panelCount} пан.`;
      return `${slope.name}: ${basis}, ${slope.orientation}, ${fmt(slope.tilt)}°, ${slope.connectionText}, ${slope.stringsPerMppt} стр./MPPT`;
    }).join("; ");
    return {
      factor,
      slopes,
      active: weighted,
      totalShare,
      manualPanelTotal,
      label,
    };
  }

  function summarizeRoofLayoutSlopes(panel) {
    if (!roofLayoutState.slopes.length) resetLayoutSlopes();
    const snapshots = roofLayoutState.slopes.map((slope, index) => layoutSnapshotForSlope(slope, index, panel));
    const materials = sumLayoutMaterials(snapshots);
    roofLayoutState.aggregateMaterials = materials;
    renderLayoutSlopeTabs();
    return {
      panels: materials.panels,
      kwp: snapshots.reduce((sum, snapshot) => sum + snapshot.kwp, 0),
      materials,
      slopes: snapshots,
    };
  }

  function drawRoofLayout(panel) {
    updateLayoutMpptUi(selectedRows().inverter);
    const layout = buildRoofLayout(panel);
    const canvas = els.roofLayoutCanvas;
    const ctx = canvas.getContext("2d");
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);

    if (!layout.roofW || !layout.roofH) {
      els.roofLayoutMetrics.innerHTML = "";
      els.roofLayoutNote.textContent = "Введите размеры ската.";
      return layout;
    }

    const pad = 34;
    const scale = Math.min((w - pad * 2) / layout.roofW, (h - pad * 2) / layout.roofH);
    const roofDrawW = layout.roofW * scale;
    const roofDrawH = layout.roofH * scale;
    const roofX = (w - roofDrawW) / 2;
    const roofY = (h - roofDrawH) / 2;
    roofLayoutState.dimensionHandles = [];
    const setbackPx = layout.setback * scale;
    const gapPx = layout.gap * scale;
    const panelPxW = layout.panelW * scale;
    const panelPxH = layout.panelH * scale;
    if (!roofLayoutState.manual) {
      const slope = roofLayoutState.slopes[roofLayoutState.activeSlope];
      const hasCalculatedPanels = slope?.autoStringed
        && Array.isArray(slope.panels)
        && slope.panels.length === layout.panels;
      roofLayoutState.panels = hasCalculatedPanels
        ? (plainClone(slope.panels) || []).map((item) => normalizeLayoutPanel(item, layout))
        : buildAutoLayoutPanels(layout);
      roofLayoutState.selected = -1;
      roofLayoutState.selectedPanels = [];
      roofLayoutState.selectedRail = -1;
      roofLayoutState.rails = [];
    } else {
      const directEdit = roofLayoutState.drag && ["panel", "panels", "rail"].includes(roofLayoutState.drag.type);
      roofLayoutState.panels = directEdit
        ? roofLayoutState.panels
          .map((item) => clampLayoutPanel(item, layout))
          .filter((item) => panelInsideRoof(item, layout))
          .filter((item) => item.w > 0 && item.h > 0)
        : cleanManualPanelsForLayout(roofLayoutState.panels, layout);
      if (roofLayoutState.selected >= roofLayoutState.panels.length) roofLayoutState.selected = -1;
      roofLayoutState.selectedPanels = roofLayoutState.selectedPanels.filter((index) => index < roofLayoutState.panels.length);
      roofLayoutState.rails = roofLayoutState.rails.map((rail) => clampLayoutRail(rail, layout));
      if (roofLayoutState.selectedRail >= roofLayoutState.rails.length) roofLayoutState.selectedRail = -1;
    }
    const panels = roofLayoutState.panels;
    layout.panels = panels.length;
    layout.kwp = panels.length * num(panel.power_stc_w) / 1000;
    roofLayoutState.materials = calculateLayoutMaterials(panels, layout, roofLayoutState.manual ? roofLayoutState.rails : null);
    roofLayoutState.draw = { roofX, roofY, scale, layout };

    ctx.fillStyle = "#eef3f6";
    ctx.strokeStyle = "#10252e";
    ctx.lineWidth = 2;
    const roofPoints = [
      [roofX + roofLeftAtY(layout, 0) * scale, roofY],
      [roofX + (roofLeftAtY(layout, 0) + roofWidthAtY(layout, 0)) * scale, roofY],
      [roofX + (roofLeftAtY(layout, layout.roofH) + roofWidthAtY(layout, layout.roofH)) * scale, roofY + roofDrawH],
      [roofX + roofLeftAtY(layout, layout.roofH) * scale, roofY + roofDrawH],
    ];
    ctx.beginPath();
    roofPoints.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.setLineDash([6, 5]);
    ctx.strokeStyle = "#8aa0b2";
    ctx.lineWidth = 1;
    const setbackTopY = layout.setback;
    const setbackBottomY = Math.max(layout.setback, layout.roofH - layout.setback);
    const setbackPoints = [
      [roofX + (roofLeftAtY(layout, setbackTopY) + layout.setback) * scale, roofY + setbackTopY * scale],
      [roofX + (roofLeftAtY(layout, setbackTopY) + roofWidthAtY(layout, setbackTopY) - layout.setback) * scale, roofY + setbackTopY * scale],
      [roofX + (roofLeftAtY(layout, setbackBottomY) + roofWidthAtY(layout, setbackBottomY) - layout.setback) * scale, roofY + setbackBottomY * scale],
      [roofX + (roofLeftAtY(layout, setbackBottomY) + layout.setback) * scale, roofY + setbackBottomY * scale],
    ];
    ctx.beginPath();
    setbackPoints.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    ctx.closePath();
    ctx.stroke();
    ctx.setLineDash([]);

    panels.forEach((item, index) => {
      const x = roofX + item.x * scale;
      const y = roofY + item.y * scale;
      const itemW = item.w * scale;
      const itemH = item.h * scale;
      const selected = roofLayoutState.selectedPanels.includes(index) || index === roofLayoutState.selected;
      const stringId = Math.floor(num(item.stringId, 0));
      ctx.fillStyle = stringId > 0 ? stringColor(stringId) : "#143d52";
      ctx.fillRect(x, y, itemW, itemH);
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 1;
      ctx.strokeRect(x, y, itemW, itemH);
      if (stringId > 0) {
        ctx.fillStyle = "#ffffff";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.font = "700 13px Arial";
        ctx.fillText(`S${stringId}`, x + itemW / 2, y + itemH / 2 - (item.pvInput ? 8 : 0));
        if (item.pvInput) {
          ctx.font = "700 11px Arial";
          ctx.fillText(item.pvInput, x + itemW / 2, y + itemH / 2 + 9);
        }
      }
      if (selected) {
        ctx.strokeStyle = "#f59e0b";
        ctx.lineWidth = 3;
        ctx.strokeRect(x + 2, y + 2, itemW - 4, itemH - 4);
      }
    });

    ctx.save();
    roofLayoutState.materials.rails.forEach((rail, index) => {
      const endpoints = railEndpoints(rail);
      ctx.setLineDash([]);
      ctx.strokeStyle = "#ffd21f";
      ctx.lineWidth = index === roofLayoutState.selectedRail ? 5 : 3;
      ctx.beginPath();
      ctx.moveTo(roofX + endpoints.x1 * scale, roofY + endpoints.y1 * scale);
      ctx.lineTo(roofX + endpoints.x2 * scale, roofY + endpoints.y2 * scale);
      ctx.stroke();
      if (index === roofLayoutState.selectedRail) {
        ctx.strokeStyle = "#0f8b6f";
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    });
    ctx.restore();

    roofLayoutState.materials.railJoints.forEach((joint) => {
      const size = 9;
      const x = roofX + joint.x * scale - size / 2;
      const y = roofY + joint.y * scale - size / 2;
      ctx.fillStyle = "#86efac";
      ctx.strokeStyle = "#15803d";
      ctx.lineWidth = 1.5;
      ctx.fillRect(x, y, size, size);
      ctx.strokeRect(x, y, size, size);
    });

    const movingPanels = roofLayoutState.drag && ["panel", "panels"].includes(roofLayoutState.drag.type);
    if (!movingPanels) {
      roofLayoutState.materials.clampMarkers.forEach((marker) => {
        const size = marker.type === "inter" ? 8 : 9;
        const x = roofX + marker.x * scale - size / 2;
        const y = roofY + marker.y * scale - size / 2;
        ctx.fillStyle = marker.type === "inter" ? "#ef1b1b" : "#ff8fc7";
        ctx.strokeStyle = marker.type === "inter" ? "#8b0000" : "#b83280";
        ctx.lineWidth = 1;
        ctx.fillRect(x, y, size, size);
        ctx.strokeRect(x, y, size, size);
      });
    }

    const corners = roofCornerPoints(layout);
    const toCanvas = (point) => ({ x: roofX + point.x * scale, y: roofY + point.y * scale });
    const topLeft = toCanvas(corners[0]);
    const topRight = toCanvas(corners[1]);
    const bottomRight = toCanvas(corners[2]);
    const bottomLeft = toCanvas(corners[3]);
    drawDimensionArrow(ctx, bottomLeft.x, bottomLeft.y + 28, bottomRight.x, bottomRight.y + 28, `${fmt(layout.bottomW, 1)} м`, false, {
      type: "bottomWidth",
      label: "нижнюю ширину",
      inputId: "layoutRoofWidth",
      min: 1,
    });
    if (layout.shape === "hip") {
      const topDimensionY = Math.max(18, topLeft.y - 16);
      drawDimensionArrow(ctx, topLeft.x, topDimensionY, topRight.x, topDimensionY, `верх ${fmt(layout.topW, 1)} м`, false, {
        type: "topWidth",
        label: "верхнюю ширину",
        inputId: "layoutRoofTopWidth",
        min: 0.1,
      });
    }
    drawDimensionArrow(ctx, bottomLeft.x - 28, bottomLeft.y, topLeft.x - 28, topLeft.y, `${fmt(layout.roofH, 1)} м`, true, {
      type: "leftHeight",
      label: "высоту ската",
      inputId: "layoutRoofHeight",
      min: 1,
    });
    drawDimensionArrow(ctx, bottomRight.x + 28, bottomRight.y, topRight.x + 28, topRight.y, `${fmt(layout.roofH, 1)} м`, true, {
      type: "rightHeight",
      label: "высоту ската",
      inputId: "layoutRoofHeight",
      min: 1,
    });

    corners.forEach((corner) => {
      const point = toCanvas(corner);
      ctx.fillStyle = "#ffffff";
      ctx.strokeStyle = "#f59e0b";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(point.x, point.y, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    });

    const occupiedPct = layout.roofArea > 0 ? layout.panels * layout.panelArea / layout.roofArea * 100 : 0;
    const materials = roofLayoutState.materials;
    const strings = panelStringGroups(panels);
    const stringText = strings.groups.length
      ? [
        ...strings.groups.map((group) => `S${group.id}${group.pvInput ? ` · ${group.pvInput}` : ""}: ${group.count}`),
        strings.unassigned ? `без стринга: ${strings.unassigned}` : "",
      ].filter(Boolean).join(", ")
      : (strings.unassigned ? "не размечены" : "0");
    els.roofLayoutMetrics.innerHTML = `
      <div><span>Панелей</span><strong>${layout.panels} шт.</strong></div>
      <div><span>Стринги</span><strong>${strings.count} шт. ${stringText}</strong></div>
      <div><span>Ряды × колонки</span><strong>${materials.rows.length} × ${materials.rows.reduce((max, row) => Math.max(max, row.panels.length), 0)}</strong></div>
      <div><span>Мощность</span><strong>${fmt(layout.kwp, 2)} кВтп</strong></div>
      <div><span>Ориентация ската</span><strong>${azimuthLabel(els.layoutSlopeAzimuth.value)}, ${fmt(num(els.layoutSlopeTilt.value, 35))}°</strong></div>
      <div><span>Форма ската</span><strong>${layout.shape === "hip" ? `вальмовая ${fmt(layout.topW, 1)}/${fmt(layout.bottomW, 1)} м, смещ. ${fmt(layout.topOffset, 1)} м` : "прямоугольная"}</strong></div>
      <div><span>Панель</span><strong>${fmt(layout.panelW, 2)} × ${fmt(layout.panelH, 2)} м</strong></div>
      <div><span>Площадь ската</span><strong>${fmt(layout.roofArea, 1)} м²</strong></div>
      <div><span>Занято панелями</span><strong>${fmt(occupiedPct)} %</strong></div>
      <div><span>Профиль ${fmt(materials.profileLength, 1)} м</span><strong>${materials.railPieces} шт.</strong></div>
      <div><span>Кабель СЭС</span><strong>${layout.cableType.replace("x", " × ")} · ${fmt(layout.cableLength)} м</strong></div>
      <div><span>L-крепеж</span><strong>${materials.roofMounts} шт.</strong></div>
      <div><span>Соединители профиля</span><strong>${materials.railConnectors} шт.</strong></div>
      <div><span>Inter Clamp</span><strong>${materials.middleClamps} компл.</strong></div>
      <div><span>End Clamp</span><strong>${materials.endClamps} компл.</strong></div>
    `;
    els.roofLayoutNote.textContent = layout.fallback
      ? "В выбранной модели нет размеров панели, использован типовой размер 2278 × 1134 мм."
      : `${roofLayoutState.manual ? "Ручная раскладка: Ctrl + клик выбирает несколько панелей, выбранную группу можно перетаскивать. Ctrl + стрелки двигают выбранные панели. " : ""}Размер панели взят из выбранной модели: ${layout.orientation}.`;
    drawRoof3d(panel);
    return layout;
  }

  function roof3dSunState() {
    const season = els.roof3dSeason?.value || "summer";
    const time = els.roof3dTime?.value || "noon";
    const seasonData = {
      summer: { label: "лето", y: 64, altitude: 62, note: "солнце высоко, тени короче" },
      spring: { label: "весна / осень", y: 96, altitude: 40, note: "средняя высота солнца" },
      winter: { label: "зима", y: 142, altitude: 18, note: "солнце низко, тени длиннее" },
    }[season] || { label: "лето", y: 64, altitude: 62, note: "солнце высоко, тени короче" };
    const timeData = {
      morning: { label: "утро", x: 185 },
      noon: { label: "полдень", x: 560 },
      evening: { label: "вечер", x: 930 },
    }[time] || { label: "полдень", x: 560 };
    return { ...seasonData, ...timeData };
  }

  function drawRoof3d(panel) {
    if (!els.roof3dPanel || !els.roof3dCanvas) return;
    els.roof3dPanel.hidden = !roofLayoutState.view3d;
    if (!roofLayoutState.view3d) return;
    const canvas = els.roof3dCanvas;
    const ctx = canvas.getContext("2d");
    const layout = roofLayoutState.draw?.layout || buildRoofLayout(panel);
    const panels = roofLayoutState.panels.length ? roofLayoutState.panels : buildAutoLayoutPanels(layout);
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    const sky = ctx.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, "#e0f2fe");
    sky.addColorStop(0.62, "#f8fafc");
    sky.addColorStop(1, "#e7f4df");
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);

    const mapRoof = (x, y) => {
      const safeW = Math.max(0.1, layout.roofW);
      const safeH = Math.max(0.1, layout.roofH);
      const u = x / safeW;
      const v = y / safeH;
      return {
        x: 230 + u * 620 + v * 72,
        y: 178 + v * 174,
      };
    };
    const roofCorners = roofCornerPoints(layout).map((point) => mapRoof(point.x, point.y));
    const bottomLeft = roofCorners[3];
    const bottomRight = roofCorners[2];
    const topLeft = roofCorners[0];
    const topRight = roofCorners[1];

    ctx.fillStyle = "#f8fafc";
    ctx.strokeStyle = "#cbd5e1";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(bottomLeft.x - 72, bottomLeft.y + 18);
    ctx.lineTo(bottomRight.x + 46, bottomRight.y + 18);
    ctx.lineTo(bottomRight.x + 46, h - 76);
    ctx.lineTo(bottomLeft.x - 72, h - 76);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#d7dde5";
    ctx.beginPath();
    roofCorners.forEach((point, index) => index ? ctx.lineTo(point.x, point.y) : ctx.moveTo(point.x, point.y));
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "#10252e";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.strokeStyle = "rgba(15, 35, 46, 0.22)";
    ctx.beginPath();
    ctx.moveTo(topLeft.x, topLeft.y);
    ctx.lineTo(bottomLeft.x, bottomLeft.y);
    ctx.moveTo(topRight.x, topRight.y);
    ctx.lineTo(bottomRight.x, bottomRight.y);
    ctx.stroke();

    const sun = roof3dSunState();
    const sunGradient = ctx.createRadialGradient(sun.x, sun.y, 6, sun.x, sun.y, 42);
    sunGradient.addColorStop(0, "#fde68a");
    sunGradient.addColorStop(1, "#f59e0b");
    ctx.fillStyle = sunGradient;
    ctx.beginPath();
    ctx.arc(sun.x, sun.y, 34, 0, Math.PI * 2);
    ctx.fill();
    const samplePanels = panels.slice(0, 18);
    ctx.strokeStyle = "rgba(245, 158, 11, 0.34)";
    ctx.lineWidth = 1.5;
    samplePanels.forEach((item, index) => {
      if (index % Math.max(1, Math.ceil(samplePanels.length / 9)) !== 0) return;
      const center = mapRoof(item.x + item.w / 2, item.y + item.h / 2);
      ctx.beginPath();
      ctx.moveTo(sun.x, sun.y);
      ctx.lineTo(center.x, center.y);
      ctx.stroke();
    });

    panels.forEach((item) => {
      const p1 = mapRoof(item.x, item.y);
      const p2 = mapRoof(item.x + item.w, item.y);
      const p3 = mapRoof(item.x + item.w, item.y + item.h);
      const p4 = mapRoof(item.x, item.y + item.h);
      ctx.fillStyle = "#123d52";
      ctx.strokeStyle = "#e2e8f0";
      ctx.lineWidth = 1;
      ctx.beginPath();
      [p1, p2, p3, p4].forEach((point, index) => index ? ctx.lineTo(point.x, point.y) : ctx.moveTo(point.x, point.y));
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    });

    ctx.fillStyle = "#0f172a";
    ctx.font = "700 16px Arial";
    ctx.fillText("3D-вид: дом, кровля и панели", 42, 42);
    ctx.font = "13px Arial";
    ctx.fillStyle = "#475569";
    ctx.fillText(`Солнце: ${sun.label}, ${sun.note}. Угол солнца около ${sun.altitude}°.`, 42, 66);
    ctx.fillText(`Скат: ${azimuthLabel(els.layoutSlopeAzimuth.value)}, угол ${fmt(num(els.layoutSlopeTilt.value, 35))}°. Панелей на листе: ${panels.length}.`, 42, 88);
    if (els.roof3dSummary) {
      els.roof3dSummary.textContent = `Показано: ${sun.label}, ${sun.note}; направление ската ${azimuthLabel(els.layoutSlopeAzimuth.value)}.`;
    }
  }

  function canvasToRoofPoint(event) {
    const draw = roofLayoutState.draw;
    if (!draw) return null;
    const rect = els.roofLayoutCanvas.getBoundingClientRect();
    const x = (event.clientX - rect.left) * (els.roofLayoutCanvas.width / rect.width);
    const y = (event.clientY - rect.top) * (els.roofLayoutCanvas.height / rect.height);
    return {
      x: (x - draw.roofX) / draw.scale,
      y: (y - draw.roofY) / draw.scale,
    };
  }

  function canvasPixelPoint(event) {
    const rect = els.roofLayoutCanvas.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left) * (els.roofLayoutCanvas.width / rect.width),
      y: (event.clientY - rect.top) * (els.roofLayoutCanvas.height / rect.height),
    };
  }

  function findDimensionHandle(event) {
    const point = canvasPixelPoint(event);
    return roofLayoutState.dimensionHandles.find((handle) => (
      point.x >= handle.minX
      && point.x <= handle.maxX
      && point.y >= handle.minY
      && point.y <= handle.maxY
    )) || null;
  }

  function editRoofDimension(handle) {
    const input = byId(handle.inputId);
    if (!input) return;
    const current = num(input.value);
    roofLayoutState.dimensionEditorHandle = handle;
    const rect = els.roofLayoutCanvas.getBoundingClientRect();
    const left = Math.max(6, Math.min(rect.width - 104, handle.x * (rect.width / els.roofLayoutCanvas.width) - 52));
    const top = Math.max(6, Math.min(rect.height - 40, handle.y * (rect.height / els.roofLayoutCanvas.height) - 18));
    els.dimensionEditor.style.left = `${left}px`;
    els.dimensionEditor.style.top = `${top}px`;
    els.dimensionEditorInput.min = String(handle.min);
    els.dimensionEditorInput.value = String(current);
    els.dimensionEditor.hidden = false;
    els.dimensionEditorInput.focus();
    els.dimensionEditorInput.select();
  }

  function closeDimensionEditor(apply = false) {
    if (els.dimensionEditor.hidden) return;
    const handle = roofLayoutState.dimensionEditorHandle;
    const input = handle ? byId(handle.inputId) : null;
    if (apply && handle && input) {
      const next = num(els.dimensionEditorInput.value, NaN);
      if (Number.isFinite(next) && next >= handle.min) {
        setLayoutNumber(input, next, handle.min);
        safeCalculate();
      }
    }
    roofLayoutState.dimensionEditorHandle = null;
    els.dimensionEditor.hidden = true;
  }

  function findLayoutPanel(point) {
    if (!point) return -1;
    for (let index = roofLayoutState.panels.length - 1; index >= 0; index -= 1) {
      const item = roofLayoutState.panels[index];
      if (point.x >= item.x && point.x <= item.x + item.w && point.y >= item.y && point.y <= item.y + item.h) {
        return index;
      }
    }
    return -1;
  }

  function findLayoutRail(point) {
    const draw = roofLayoutState.draw;
    if (!point || !draw || !roofLayoutState.materials) return -1;
    const tolerance = Math.max(0.05, 8 / draw.scale);
    for (let index = roofLayoutState.materials.rails.length - 1; index >= 0; index -= 1) {
      const rail = roofLayoutState.materials.rails[index];
      const vertical = railOrientation(rail) === "vertical";
      const withinX = vertical
        ? Math.abs(point.x - rail.x) <= tolerance
        : point.x >= rail.minX - tolerance && point.x <= rail.maxX + tolerance;
      const withinY = vertical
        ? point.y >= rail.minY - tolerance && point.y <= rail.maxY + tolerance
        : Math.abs(point.y - rail.y) <= tolerance;
      if (withinX && withinY) return index;
    }
    return -1;
  }

  function findRoofHandle(point) {
    const draw = roofLayoutState.draw;
    if (!point || !draw) return null;
    const tolerance = Math.max(0.08, 11 / draw.scale);
    return roofCornerPoints(draw.layout).find((corner) => Math.hypot(point.x - corner.x, point.y - corner.y) <= tolerance) || null;
  }

  function setLayoutNumber(input, value, min = 0.1) {
    input.value = Math.max(min, value).toFixed(1);
  }

  function updateRoofFromHandleDrag(point) {
    const drag = roofLayoutState.drag;
    if (!drag || drag.type !== "roof" || !point) return;
    const deltaX = point.x - drag.startX;
    const deltaY = point.y - drag.startY;
    const isTop = drag.handle.startsWith("top");
    const heightDelta = isTop ? -deltaY : deltaY;
    const nextHeight = Math.max(1, drag.startHeight + heightDelta);
    if (drag.shape === "hip") {
      if (drag.handle === "topLeft") {
        const nextOffset = drag.startTopOffset + deltaX;
        const nextTopWidth = drag.startTopWidth - deltaX;
        setLayoutNumber(els.layoutRoofTopOffset, nextOffset, -100);
        setLayoutNumber(els.layoutRoofTopWidth, nextTopWidth, 0.1);
      } else if (drag.handle === "topRight") {
        const nextTopWidth = drag.startTopWidth + deltaX;
        setLayoutNumber(els.layoutRoofTopWidth, nextTopWidth, 0.1);
      } else if (drag.handle === "bottomLeft") {
        const nextBottomWidth = drag.startBottomWidth - deltaX;
        const nextOffset = drag.startTopOffset - deltaX;
        setLayoutNumber(els.layoutRoofWidth, nextBottomWidth, 1);
        setLayoutNumber(els.layoutRoofTopOffset, nextOffset, -100);
      } else {
        setLayoutNumber(els.layoutRoofWidth, drag.startBottomWidth + deltaX, 1);
      }
    } else {
      const isLeft = drag.handle.endsWith("Left");
      const widthDelta = (isLeft ? -deltaX : deltaX) * 2;
      const nextWidth = Math.max(1, drag.startBottomWidth + widthDelta);
      setLayoutNumber(els.layoutRoofWidth, nextWidth, 1);
      setLayoutNumber(els.layoutRoofTopWidth, nextWidth, 1);
      setLayoutNumber(els.layoutRoofTopOffset, 0, -100);
    }
    setLayoutNumber(els.layoutRoofHeight, nextHeight, 1);
  }

  function enableManualLayoutFromCurrent() {
    const rows = selectedRows();
    const layout = drawRoofLayout(rows.panel);
    if (!roofLayoutState.manual) {
      const slope = roofLayoutState.slopes[roofLayoutState.activeSlope];
      const autoPanels = slope?.autoStringed && Array.isArray(slope.panels) && slope.panels.length === layout.panels
        ? (plainClone(slope.panels) || []).map((item) => normalizeLayoutPanel(item, layout))
        : buildAutoLayoutPanels(layout);
      const autoMaterials = calculateLayoutMaterials(autoPanels, layout, null);
      roofLayoutState.panels = autoPanels;
      roofLayoutState.rails = (autoMaterials.rails || []).map((rail) => clampLayoutRail(rail, layout));
      roofLayoutState.selected = roofLayoutState.panels.length ? 0 : -1;
      roofLayoutState.selectedPanels = [];
      roofLayoutState.selectedRail = -1;
    }
    roofLayoutState.manual = true;
    drawRoofLayout(rows.panel);
  }

  function clearRoofLayoutSheet() {
    roofLayoutState.manual = true;
    roofLayoutState.panels = [];
    roofLayoutState.rails = [];
    roofLayoutState.selected = -1;
    roofLayoutState.selectedPanels = [];
    roofLayoutState.selectedRail = -1;
    roofLayoutState.drag = null;
    roofLayoutState.materials = null;
    safeCalculate();
  }

  function addLayoutPanel() {
    const rows = selectedRows();
    enableManualLayoutFromCurrent();
    const layout = buildRoofLayout(rows.panel);
    const panel = adjacentPanelSpot(layout, roofLayoutState.panels) || nextFreePanelSpot(layout, roofLayoutState.panels);
    if (!panel) {
      els.roofLayoutNote.textContent = "Свободного места под новую панель на этом скате не найдено.";
      return;
    }
    roofLayoutState.panels.push(panel);
    roofLayoutState.selected = roofLayoutState.panels.length - 1;
    roofLayoutState.selectedPanels = [];
    roofLayoutState.selectedRail = -1;
    safeCalculate();
  }

  function addLayoutRail() {
    const rows = selectedRows();
    const layout = buildRoofLayout(rows.panel);
    enableManualLayoutFromCurrent();
    const y = layout.roofH / 2;
    const roofLeft = roofLeftAtY(layout, y);
    const roofRight = roofLeft + roofWidthAtY(layout, y);
    const span = Math.min(layout.profileLength, Math.max(0.1, roofRight - roofLeft));
    const minX = roofLeft + Math.max(0, (roofRight - roofLeft - span) / 2);
    const rail = clampLayoutRail({
      orientation: "horizontal",
      minX,
      maxX: minX + span,
      y,
    }, layout);
    roofLayoutState.rails.push(rail);
    roofLayoutState.selectedRail = roofLayoutState.rails.length - 1;
    roofLayoutState.selected = -1;
    roofLayoutState.selectedPanels = [];
    safeCalculate();
  }

  function makeSelectedPanelsString() {
    enableManualLayoutFromCurrent();
    const indices = selectedPanelIndices().filter((index) => roofLayoutState.panels[index]);
    if (!indices.length) {
      els.roofLayoutNote.textContent = "Выделите панели через Ctrl + клик, затем нажмите «Объединить в стринг».";
      return;
    }
    const id = nextStringId(roofLayoutState.panels);
    const pvInput = els.layoutPvInput?.value || "";
    indices.forEach((index) => {
      roofLayoutState.panels[index] = { ...roofLayoutState.panels[index], stringId: id, pvInput };
    });
    roofLayoutState.selected = -1;
    roofLayoutState.selectedPanels = indices;
    roofLayoutState.selectedRail = -1;
    els.roofLayoutNote.textContent = `Стринг S${id}${pvInput ? ` · ${pvInput}` : ""}: ${indices.length} панелей.`;
    safeCalculate();
  }

  function clearSelectedPanelsString() {
    enableManualLayoutFromCurrent();
    const indices = selectedPanelIndices().filter((index) => roofLayoutState.panels[index]);
    if (!indices.length) {
      els.roofLayoutNote.textContent = "Выделите панели, с которых нужно снять стринг.";
      return;
    }
    indices.forEach((index) => {
      const { stringId, pvInput, ...panel } = roofLayoutState.panels[index];
      roofLayoutState.panels[index] = panel;
    });
    roofLayoutState.selected = -1;
    roofLayoutState.selectedPanels = indices;
    roofLayoutState.selectedRail = -1;
    els.roofLayoutNote.textContent = `Стринг снят с ${indices.length} панелей.`;
    safeCalculate();
  }

  function rotateSelectedLayoutPanel() {
    enableManualLayoutFromCurrent();
    if (roofLayoutState.selectedRail >= 0 && roofLayoutState.rails[roofLayoutState.selectedRail]) {
      const rows = selectedRows();
      const layout = buildRoofLayout(rows.panel);
      const current = clampLayoutRail(roofLayoutState.rails[roofLayoutState.selectedRail], layout);
      const endpoints = railEndpoints(current);
      const centerX = (endpoints.x1 + endpoints.x2) / 2;
      const centerY = (endpoints.y1 + endpoints.y2) / 2;
      const span = Math.max(0.1, endpoints.span || layout.profileLength);
      const rotated = railOrientation(current) !== "vertical";
      const candidate = clampLayoutRail(rotated ? {
        ...current,
        orientation: "vertical",
        x: centerX,
        minY: centerY - span / 2,
        maxY: centerY + span / 2,
      } : {
        ...current,
        orientation: "horizontal",
        minX: centerX - span / 2,
        maxX: centerX + span / 2,
        y: centerY,
      }, layout);
      roofLayoutState.rails[roofLayoutState.selectedRail] = candidate;
      roofLayoutState.selected = -1;
      roofLayoutState.selectedPanels = [];
      els.roofLayoutNote.textContent = rotated
        ? "Профиль повернут вертикально."
        : "Профиль повернут горизонтально.";
      safeCalculate();
      return;
    }
    if (roofLayoutState.selected < 0) {
      els.roofLayoutNote.textContent = "Сначала выберите панель на чертеже.";
      return;
    }
    const rows = selectedRows();
    const layout = buildRoofLayout(rows.panel);
    const current = roofLayoutState.panels[roofLayoutState.selected];
    const centerX = current.x + current.w / 2;
    const centerY = current.y + current.h / 2;
    const rotated = !current.rotated;
    const nextW = rotated ? layout.panelH : layout.panelW;
    const nextH = rotated ? layout.panelW : layout.panelH;
    const candidate = clampLayoutPanel({
      ...current,
      rotated,
      x: centerX - nextW / 2,
      y: centerY - nextH / 2,
    }, layout);
    if (!panelInsideRoof(candidate, layout)) {
      drawRoofLayout(rows.panel);
      els.roofLayoutNote.textContent = "Панель после поворота не помещается в границы ската.";
      return;
    }
    roofLayoutState.panels[roofLayoutState.selected] = candidate;
    roofLayoutState.selectedRail = -1;
    roofLayoutState.selectedPanels = [];
    safeCalculate();
  }

  function deleteSelectedLayoutPanel() {
    if (roofLayoutState.selectedRail >= 0) {
      roofLayoutState.rails.splice(roofLayoutState.selectedRail, 1);
      roofLayoutState.selectedRail = Math.min(roofLayoutState.selectedRail, roofLayoutState.rails.length - 1);
      roofLayoutState.selected = -1;
      roofLayoutState.selectedPanels = [];
      safeCalculate();
      return;
    }
    if (roofLayoutState.selectedPanels.length) {
      const selected = new Set(roofLayoutState.selectedPanels);
      roofLayoutState.panels = roofLayoutState.panels.filter((_, index) => !selected.has(index));
      roofLayoutState.selected = -1;
      roofLayoutState.selectedPanels = [];
      roofLayoutState.selectedRail = -1;
      safeCalculate();
      return;
    }
    if (roofLayoutState.selected < 0) return;
    roofLayoutState.panels.splice(roofLayoutState.selected, 1);
    roofLayoutState.selected = Math.min(roofLayoutState.selected, roofLayoutState.panels.length - 1);
    roofLayoutState.selectedRail = -1;
    roofLayoutState.selectedPanels = [];
    safeCalculate();
  }

  function buildRecommendations(optionData, rows, roofFactor, winter, stringConfiguration = null) {
    const panel = rows.panel;
    const inverter = rows.inverter;
    const vmp = num(panel.vmp_stc_v);
    const voc = num(panel.voc_stc_v);
    const imp = num(panel.imp_stc_a);
    const isc = num(panel.isc_stc_a);
    const mpptMin = num(inverter.mppt_voltage_min_v);
    const mpptMax = num(inverter.mppt_voltage_max_v);
    const maxPvVoltage = num(inverter.max_pv_voltage_v);
    const mpptCount = Math.max(1, num(inverter.mppt_count, 1));
    const stringCount = stringConfiguration?.stringCount ?? selectedStringCount(optionData.panels, roofFactor);
    const panelsPerString = stringConfiguration?.panelsPerString ?? (stringCount > 0 ? Math.ceil(optionData.panels / stringCount) : 0);
    const maxSelectedPanelsPerString = stringConfiguration?.mpptAssignment?.length
      ? Math.max(...stringConfiguration.mpptAssignment.map((item) => item.panels))
      : panelsPerString;
    const items = [];
    const validationLevel = {
      PASS: "ok",
      WARNING: "warn",
      ERROR: "bad",
      UNKNOWN: "warn",
    }[stringConfiguration?.validationStatus || "UNKNOWN"];

    items.push({
      level: validationLevel,
      title: "Статус конфигурации стрингов",
      text: [
        `Статус: ${stringConfiguration?.validationStatus || "UNKNOWN"}.`,
        stringConfiguration?.mpptAssignment?.length
          ? `Распределение: ${stringConfiguration.mpptAssignment.map((item) => `S${item.stringId} - ${item.panels} пан., ${item.pvInput}`).join("; ")}.`
          : "Распределение по MPPT не подтверждено.",
        ...(stringConfiguration?.validationMessages || []),
      ].join("<br>"),
    });

    items.push({
      level: roofFactor.factor >= 0.92 ? "ok" : roofFactor.factor >= 0.8 ? "warn" : "bad",
      title: "Кровля и ориентация",
      text: [
        ...roofFactor.active.map((slope) => {
          const panelText = slope.panelCount > 0 ? `${slope.panelCount} панелей` : `${fmt(slope.share || 100)}% панелей`;
          return `${slope.name}: ${panelText}, ${slope.orientation}, угол ${fmt(slope.tilt)}°, ${slope.connectionText}, ${slope.stringsPerMppt} стринг(а) на 1 MPPT. ${slopeStringLabel(slope)}.`;
        }),
        `Итоговая поправка к выработке: ${fmt(roofFactor.factor * 100)}%. Лучший ориентир для расчета - южный скат около 30-40°.`,
      ].join("<br>"),
    });

    if (roofFactor.manualPanelTotal > 0 && roofFactor.manualPanelTotal !== optionData.panels) {
      items.push({
        level: "warn",
        title: "Сумма панелей по скатам",
        text: `По скатам введено ${roofFactor.manualPanelTotal} панелей, а расчетная рекомендация сейчас ${optionData.panels} панелей. Для точной раскладки выровняйте количество по скатам с итогом расчета.`,
      });
    }

    items.push({
      level: winter.coverage >= 70 ? "ok" : winter.coverage >= 35 ? "warn" : "bad",
      title: "Зимний период",
      text: [
        `Декабрь-февраль дают около ${fmt(winter.pct)}% годовой выработки по региональному профилю.`,
        `Зимняя выработка: ${fmt(winter.generation)} кВт·ч за сезон, в среднем ${fmt(winter.avgMonth)} кВт·ч/мес и ${fmt(winter.avgDay, 1)} кВт·ч/день.`,
        `Зимнее потребление при текущем вводе: ${fmt(winter.consumption)} кВт·ч. Покрытие зимой: ${fmt(winter.coverage)}%.`,
      ].join("<br>"),
    });

    if (!vmp || !voc || !imp || !isc || !mpptMin || !mpptMax || !maxPvVoltage) {
      items.push({
        level: "warn",
        title: "Нужна проверка datasheet",
        text: "Для выбранной панели или инвертора не хватает Voc/Vmp/Imp/Isc или диапазона MPPT. Рекомендацию по строкам нельзя считать надежно.",
      });
      return items;
    }

    const coldVocFactor = 1.12;
    const maxByVoc = Math.floor(maxPvVoltage / (voc * coldVocFactor));
    const maxByVmp = Math.floor(mpptMax / vmp);
    const maxPanelsPerString = Math.max(0, Math.min(maxByVoc, maxByVmp));
    const minPanelsPerString = Math.max(1, Math.ceil(mpptMin / vmp));
    const inputLimit = mpptInputCapacity(panel, inverter);
    const maxParallelStrings = Math.max(...inputLimit.trackers.map((tracker) => tracker.allowed));
    const maxPanelsPerMppt = maxPanelsPerString * maxParallelStrings;
    const requiredMppts = maxPanelsPerMppt > 0 ? Math.ceil(optionData.panels / maxPanelsPerMppt) : 0;
    const availableStringInputs = inputLimit.usableInputs.length;

    items.push({
      level: maxPanelsPerString >= minPanelsPerString ? "ok" : "bad",
      title: "Строка панелей на MPPT",
      text: `Рекомендуемый диапазон: ${minPanelsPerString}-${maxPanelsPerString} панелей последовательно в одной строке. Расчет учитывает Vmp, Voc и запас 12% на холод.`,
    });

    items.push({
      level: "ok",
      title: "Формулы по напряжению",
      text: [
        `Мин. панелей в стринге = ceil(MPPT min / Vmp панели) = ceil(${fmt(mpptMin, 2)} / ${fmt(vmp, 2)}) = ${minPanelsPerString}.`,
        `Макс. по рабочему напряжению = floor(MPPT max / Vmp панели) = floor(${fmt(mpptMax, 2)} / ${fmt(vmp, 2)}) = ${maxByVmp}.`,
        `Макс. по холостому ходу = floor(Max PV voltage / (Voc × 1,12)) = floor(${fmt(maxPvVoltage, 2)} / (${fmt(voc, 2)} × 1,12)) = ${maxByVoc}.`,
        `Итого макс. панелей в стринге = min(${maxByVmp}, ${maxByVoc}) = ${maxPanelsPerString}.`,
      ].join("<br>"),
    });

    items.push({
      level: maxSelectedPanelsPerString >= minPanelsPerString && maxSelectedPanelsPerString <= maxPanelsPerString ? "ok" : "bad",
      title: "Выбранное количество стрингов",
      text: `${optionData.panels} панелей / ${stringCount} стринг(а) = примерно ${panelsPerString} панелей в стринге. Допустимый диапазон для выбранной связки: ${minPanelsPerString}-${maxPanelsPerString}.`,
    });

    items.push({
      level: maxParallelStrings === 0 ? "bad" : inputLimit.status === "UNKNOWN" ? "warn" : "ok",
      title: "Формулы по току",
      text: [
        "Для каждого MPPT: число строк ограничено числом входов, floor(лимит рабочего тока / Imp) и floor(лимит тока КЗ / Isc).",
        ...inputLimit.trackers.map((tracker, index) => `MPPT ${index + 1}: ${tracker.slots} вход(а); по Imp ${tracker.byImp ?? "нет данных"}, по Isc ${tracker.byIsc ?? "нет данных"}; допустимо ${tracker.allowed}.`),
      ].join("<br>"),
    });

    items.push({
      level: maxParallelStrings > 0 ? "ok" : "bad",
      title: "Максимум на один MPPT",
      text: `На MPPT с наибольшим числом допустимых входов: до ${maxPanelsPerMppt} панелей (${maxParallelStrings} стринг(а) × ${maxPanelsPerString} панелей). Токи панели: Imp ${fmt(imp, 2)} А, Isc ${fmt(isc, 2)} А.`,
    });

    const slopeTexts = roofFactor.active.map((slope) => {
      const slopePanels = panelsForSlope(optionData.panels, slope, roofFactor.totalShare);
      const panelsPerSlopeString = Math.ceil(slopePanels / slope.stringsPerMppt);
      const voltageOk = panelsPerSlopeString >= minPanelsPerString && panelsPerSlopeString <= maxPanelsPerString;
      const currentOk = slope.stringsPerMppt <= maxParallelStrings;
      const status = voltageOk && currentOk ? "OK" : "нужна правка";
      return `${slope.name}: около ${slopePanels} панелей, ${slope.stringsPerMppt} стр./MPPT, ${panelsPerSlopeString} панелей в стринге, ${slope.connectionText} - ${status}. ${slopeStringLabel(slope)}.`;
    });
    const slopesOk = roofFactor.active.every((slope) => {
      const slopePanels = panelsForSlope(optionData.panels, slope, roofFactor.totalShare);
      const panelsPerSlopeString = Math.ceil(slopePanels / slope.stringsPerMppt);
      return panelsPerSlopeString >= minPanelsPerString && panelsPerSlopeString <= maxPanelsPerString && slope.stringsPerMppt <= maxParallelStrings;
    });
    items.push({
      level: slopesOk ? "ok" : "warn",
      title: "Разбивка по скатам и MPPT",
      text: [
        ...slopeTexts,
        `Формула: если количество панелей на скате введено, берется оно; иначе панелей на скате = всего панелей × доля ската / сумма долей. Панелей в стринге = ceil(панелей на скате / стрингов на 1 MPPT).`,
      ].join("<br>"),
    });

    items.push({
      level: requiredMppts <= mpptCount && stringCount <= availableStringInputs ? "ok" : "bad",
      title: "Формулы распределения по MPPT",
      text: [
        `Макс. панелей на 1 MPPT = строк на MPPT × макс. панелей в стринге = ${maxParallelStrings} × ${maxPanelsPerString} = ${maxPanelsPerMppt}.`,
        maxPanelsPerMppt > 0 ? `Нужно не менее ${requiredMppts} MPPT, если использовать трекеры с наибольшей ёмкостью.` : "Ни один MPPT не допускает подключение выбранных панелей по току.",
        `Доступно входов под стринги с учётом тока: ${inputLimit.trackers.map((tracker) => tracker.allowed).join(" + ")} = ${availableStringInputs}.`,
        `Проверка выбранных стрингов: ${stringCount} ≤ ${availableStringInputs}.`,
      ].join("<br>"),
    });

    if (stringCount > availableStringInputs) {
      items.push({
        level: "bad",
        title: "Слишком много стрингов",
        text: `Выбрано ${stringCount} стринг(а), а с учётом числа входов и токов каждого MPPT допустимо ${availableStringInputs}.`,
      });
    } else if (requiredMppts > mpptCount) {
      items.push({
        level: "bad",
        title: "Нужно больше MPPT или другой инвертор",
        text: `Для выбранных ${optionData.panels} панелей нужно около ${requiredMppts} MPPT, а у инвертора ${mpptCount}. Уменьшите число панелей или выберите инвертор с большим количеством MPPT/строк.`,
      });
    } else if (stringConfiguration?.validationStatus === "ERROR") {
      items.push({
        level: "bad",
        title: "Конфигурация требует корректировки",
        text: "Окончательное коммерческое предложение нельзя выпускать до устранения ошибок по стрингам, MPPT или исходным техническим данным.",
      });
    } else {
      items.push({
        level: "ok",
        title: "Выбранное количество панелей помещается",
        text: `${optionData.panels} панелей и ${stringCount} стринг(а) можно распределить по ${Math.max(1, requiredMppts)} из ${mpptCount} MPPT. Финально сверить раскладку по кровле и datasheet.`,
      });
    }

    if (String(panel.data_status || "").includes("seed") || String(inverter.data_status || "").includes("suffix_review")) {
      items.push({
        level: "warn",
        title: "Статус данных",
        text: "Часть параметров помечена как стартовая или требующая сверки суффикса модели. Для КП обязательно проверить оригинальные datasheet.",
      });
    }

    return items;
  }

  function renderRecommendations(items) {
    els.recommendationsList.innerHTML = items
      .map((item) => `<div class="recommendation ${item.level}"><strong>${item.title}</strong><span>${item.text}</span></div>`)
      .join("");
  }

  function batteryCapacityAh(battery) {
    const direct = num(battery.capacity_ah || battery.nominal_capacity_ah || battery.capacity);
    if (direct > 0) return direct;
    const text = `${battery.brand || ""} ${battery.model || ""}`;
    const match = text.match(/(\d+(?:[.,]\d+)?)\s*Ah/i);
    if (match) return num(match[1].replace(",", "."));
    const energy = num(battery.nominal_energy_kwh);
    const voltage = num(battery.nominal_voltage_v, battery.battery_voltage_class === "HV" ? 0 : 51.2);
    return energy > 0 && voltage > 0 ? Math.round(energy * 1000 / voltage) : 0;
  }

  function buildBatterySpecs(battery) {
    const cycleText = battery.cycle_life_min && battery.cycle_life_max && battery.cycle_life_min !== battery.cycle_life_max
      ? `${battery.cycle_life_min}-${battery.cycle_life_max}`
      : battery.cycle_life_min || battery.cycle_life_max || "Нет подтвержденных данных";
    const currentParts = [
      battery.recommended_current_a ? `реком. ${battery.recommended_current_a} А` : "",
      battery.max_charge_current_a ? `заряд ${battery.max_charge_current_a} А` : "",
      battery.max_discharge_current_a ? `разряд ${battery.max_discharge_current_a} А` : "",
      battery.max_current_a ? `max ${battery.max_current_a} А` : "",
      battery.peak_current_a ? `пик ${battery.peak_current_a}` : "",
    ].filter(Boolean);
    return [
      ["Марка и модель", equipmentName(battery), ""],
      ...(battery.description ? [["Описание", battery.description, ""]] : []),
      ...(battery.source_document ? [["Источник идентификации", battery.source_document, ""]] : []),
      ...(battery.documentation_url ? [["Документация производителя", `<a href="${escapeHtml(battery.documentation_url)}" target="_blank" rel="noopener">Каталог документов DYNAVOLT (не паспорт данной модели)</a>`, ""]] : []),
      ...(battery.requires_datasheet === "true" ? [["Подтверждение характеристик", "UNKNOWN — нет подтверждённого даташита", ""]] : []),
      ["Серия", battery.series || "Нет подтвержденных данных", ""],
      ["Химия", battery.chemistry || "Нет подтвержденных данных", ""],
      ...(battery.cell_model ? [["Ячейки", battery.cell_model, "Данные ячеек не заменяют паспорт готовой АКБ"]] : []),
      ...(battery.cell_nominal_voltage_v ? [["Напряжение одной ячейки", specValue(battery.cell_nominal_voltage_v, " В"), "Не напряжение готовой АКБ"]] : []),
      ...(battery.cell_cycle_life ? [["Ресурс ячейки (не готовой АКБ)", `${fmt(num(battery.cell_cycle_life))} циклов`, "По спецификации ячейки; не гарантия ресурса аккумуляторной сборки"]] : []),
      ...(battery.cell_charge_discharge_rate ? [["Заряд / разряд ячейки", battery.cell_charge_discharge_rate, "Ток готовой АКБ определяется в том числе ограничениями BMS"]] : []),
      ...(battery.cell_temperature_range ? [["Температуры для ячеек", battery.cell_temperature_range, "Условия эксплуатации готовой сборки требуют подтверждения"]] : []),
      ["Номинальная энергия", specValue(battery.nominal_energy_kwh, " кВт·ч"), ""],
      ["Полезная энергия", specValue(battery.usable_energy_kwh, " кВт·ч"), ""],
      ["Напряжение", battery.voltage_range_v ? `${battery.nominal_voltage_v || "Нет подтвержденных данных"} В (${battery.voltage_range_v})` : specValue(battery.nominal_voltage_v, " В"), ""],
      ["Емкость", specValue(battery.capacity_ah, " Ah"), ""],
      ["Токи заряда/разряда", currentParts.join(" / ") || "Нет подтвержденных данных", ""],
      ["DOD", battery.dod_pct ? `${battery.dod_pct} %` : "Нет подтвержденных данных", ""],
      ["Циклы", cycleText, battery.cycle_life_note || ""],
      ["Связь / BMS", [battery.communication, battery.bms].filter(Boolean).join(" / ") || "Нет подтвержденных данных", ""],
      ["Совместимость", battery.compatibility || "Нет подтвержденных данных", ""],
      ["Габариты", battery.dimensions_label || battery.dimensions_mm || "Нет подтвержденных данных", ""],
      ["Вес", battery.weight_kg ? `${battery.weight_kg} кг` : "Нет подтвержденных данных", ""],
      ...(battery.packaging_description ? [["Упаковка (не габариты оборудования)", battery.packaging_description, ""]] : []),
      ...(battery.accessory_model ? [["Отдельный комплект аксессуаров", `${battery.accessory_model}; не является дополнительной АКБ`, ""]] : []),
      ["IP / монтаж", [battery.ip_rating, battery.installation].filter(Boolean).join(" / ") || "Нет подтвержденных данных", ""],
      ["Масштабирование", battery.scalability || "Нет подтвержденных данных", ""],
      ["Статус проверки", statusLabel(publicDataStatus(battery)), ""],
    ];
  }

  function renderBatteryGuide(battery) {
    const grid = byId("batteryGuideGrid");
    const formula = byId("batteryGuideFormula");
    if (!grid || !formula) return;
    renderEquipmentPhoto(els.batteryPhotoBox, els.batteryPhoto, els.batteryPhotoCaption, battery);
    if (els.batterySpecsTable) {
      els.batterySpecsTable.innerHTML = specsTableHtml(buildBatterySpecs(battery));
    }
    if (battery.battery_voltage_class === "HV") {
      grid.innerHTML = `<div class="batteryGuideCard"><h3>Высоковольтный аккумуляторный шкаф</h3><p>${escapeHtml(battery.description || "Параметры требуют подтверждения производителя.")}</p></div>`;
      formula.textContent = "Номинальная энергия шкафа не определяет время работы без подтверждённых данных о полезной энергии, КПД, напряжении и допустимых токах. Для подбора инвертора необходимо проверить полный диапазон напряжения и совместимость BMS.";
      return;
    }
    const capacityAh = batteryCapacityAh(battery);
    const energy = num(battery.nominal_energy_kwh);
    const isLargeBattery = capacityAh >= 280 || energy >= 14;
    const isSmallBattery = (capacityAh > 0 && capacityAh <= 120) || (energy > 0 && energy <= 6);
    const cards = isLargeBattery
      ? [
          ["Почему 300/314 Ah подходит большинству домов", "АКБ 48/51,2 В на 300-314 Ah дает примерно 15-16 кВт·ч номинального запаса. Для дома до 120 м² с газовым отоплением это близко к среднему суточному потреблению 12-16 кВт·ч, поэтому такая емкость хорошо закрывает бытовой резерв и не выглядит избыточной."],
          ["Режим отключения сети", "Если временно убрать мощные приборы: чайник, посудомоечную машину, утюг, фен, электроплиту и похожие нагрузки, дом может продержаться больше суток. В резерв обычно оставляют холодильник, котел, свет, роутер, насосы, охрану, зарядки телефонов и ноутбука."],
          ["Летняя автономия", "Для солнечной станции такая емкость особенно удачна с мая по сентябрь. Ночью АКБ разряжается примерно до 20-30%, а днем солнечные панели восполняют заряд. Система работает циклично и позволяет меньше зависеть от сети без жесткого ограничения привычных приборов."],
          ["Тариф день-ночь", "Тариф день-ночь усиливает экономику гибридной станции: днем дом питается от солнечных панелей, а ночью можно заряжать электромобиль по дешевому тарифу или дозаряжать АКБ перед пасмурным днем."]
        ]
      : isSmallBattery
        ? [
            ["Что дает АКБ 48 В 100 Ah", "Такая батарея обычно имеет около 4,8-5,12 кВт·ч номинальной емкости. Этого достаточно для базового резерва: холодильник, котел, свет, роутер, зарядки телефонов и ноутбука примерно на 10-12 часов при спокойном потреблении."],
            ["Где такая емкость уместна", "АКБ 48 В 100 Ah больше подходит для квартир, небольших домов и объектов с малым электропотреблением. Это хороший стартовый резерв, но не полноценная суточная автономия для дома с активной бытовой техникой."],
            ["Как увеличить автономность", "Всегда можно добавить еще один такой АКБ и заметно увеличить время работы. При расширении лучше ставить такую же фирму и близкую модель, как уже установлена, чтобы батареи корректно работали вместе."],
            ["Почему важен один производитель", "У разных производителей свои протоколы обмена между BMS. Даже если параметры похожи, связь между BMS разных брендов может не работать, поэтому смешивать АКБ разных фирм в одной системе стоит только после проверки совместимости."]
          ]
        : [
            ["Подбор емкости АКБ", "Для резерва важно считать не только мощность инвертора, но и запас энергии в кВт·ч. Чем выше емкость АКБ, тем дольше дом сможет работать без сети и тем мягче система переживает вечернее и ночное потребление."],
            ["Что считать резервной нагрузкой", "В резерв обычно оставляют холодильник, котел, свет, роутер, насосы, охрану, зарядки телефонов и ноутбука. Мощные приборы лучше временно отключать, если нужно растянуть заряд."],
            ["Солнечная станция и АКБ", "Летом батарея работает в цикле: ночью отдает энергию дому, днем заряжается от солнечных панелей. Поэтому для гибридной станции емкость АКБ нужно подбирать вместе с мощностью массива панелей."],
            ["Расширение системы", "Если автономности не хватает, емкость можно нарастить дополнительными АКБ. Лучше использовать батареи одного производителя и одной линейки, чтобы BMS корректно обменивались данными."]
          ];

    grid.innerHTML = cards.map(([title, text]) => `<div class="batteryGuideCard"><h3>${title}</h3><p>${text}</p></div>`).join("");
    const useful = energy > 0
      ? ` Для выбранной модели ${equipmentName(battery)} номинальная емкость около ${fmt(energy, 2)} кВт·ч; полезный запас при 80-90% разряде примерно ${fmt(energy * 0.8, 1)}-${fmt(energy * 0.9, 1)} кВт·ч.`
      : "";
    formula.innerHTML = `<strong>Быстрая проверка емкости:</strong> полезная энергия АКБ = номинальная емкость × допустимая глубина разряда. Для резерва лучше оставлять 10-20% заряда, чтобы батарея не работала постоянно на пределе.${useful}`;
  }

  function specValue(value, suffix = "") {
    const parsed = num(value);
    if (!String(value || "").trim()) return "Нет подтвержденных данных";
    return parsed ? `${fmt(parsed, 2)}${suffix}` : String(value);
  }

  function buildPanelSpecs(panel) {
    const dimensions = [panel.module_length_mm, panel.module_width_mm, panel.module_depth_mm]
      .filter((value) => String(value || "").trim())
      .map((value) => fmt(num(value)))
      .join(" × ");
    return [
      ["Марка и модель", equipmentName(panel), ""],
      ["Серия", panel.series || "Нет подтвержденных данных", ""],
      ["Мощность STC", specValue(panel.power_stc_w, " Вт"), ""],
      ["Vmp STC", specValue(panel.vmp_stc_v, " В"), "Рабочее напряжение панели"],
      ["Imp STC", specValue(panel.imp_stc_a, " А"), "Рабочий ток панели"],
      ["Voc STC", specValue(panel.voc_stc_v, " В"), "Напряжение холостого хода"],
      ["Isc STC", specValue(panel.isc_stc_a, " А"), "Ток короткого замыкания"],
      ["Темп. коэф. Pmax", specValue(panel.temp_coeff_pmax_pct_c, " %/°C"), ""],
      ["Темп. коэф. Voc", specValue(panel.temp_coeff_voc_pct_c, " %/°C"), ""],
      ["Темп. коэф. Isc", specValue(panel.temp_coeff_isc_pct_c, " %/°C"), ""],
      ["Размеры", dimensions ? `${dimensions} мм` : "Нет подтвержденных данных", "Длина × ширина × толщина"],
      ["Площадь", specValue(panel.module_area_m2, " м²"), ""],
      ["Вес", specValue(panel.module_weight_kg, " кг"), ""],
      ["КПД", specValue(panel.efficiency_pct, " %"), ""],
      ["Стекло", specValue(panel.glass_thickness_mm, " мм"), panel.glass_thickness_mm ? "Закалённое стекло" : ""],
      ["Срок службы", panel.service_life_years ? `${panel.service_life_years} лет` : "Нет подтвержденных данных", ""],
      ["Гарантия", specValue(panel.warranty_years, " лет"), ""],
      ["Класс / исполнение", [panel.cell_grade, panel.module_type === "monofacial" ? "односторонняя" : panel.module_type].filter(Boolean).join(", ") || "Нет подтвержденных данных", ""],
      ["Статус проверки", statusLabel(publicDataStatus(panel)), ""],
    ];
  }

  function buildInverterSpecs(baseInverter, effectiveInverter) {
    const sourceNote = (key) => String(baseInverter[key] || "") !== String(effectiveInverter[key] || "") ? "введено вручную" : "";
    const currentSpec = (value) => String(value || "").split("+").map((item) => specValue(item, " А")).join(" / ");
    return [
      ["Марка и модель", equipmentName(effectiveInverter), ""],
      ...(effectiveInverter.description ? [["Описание", effectiveInverter.description, ""]] : []),
      ...(effectiveInverter.lifecycle_status === "discontinued" ? [["Статус серии", "Снята с производства; наличие и условия поставки уточняются", ""]] : []),
      ["Серия", effectiveInverter.series || "Нет подтвержденных данных", ""],
      ["Тип / фазы", `${effectiveInverter.series || "Нет подтвержденных данных"} / ${effectiveInverter.phase || "Нет подтвержденных данных"}`, ""],
      ["Номинальная AC мощность", specValue(effectiveInverter.nominal_ac_power_w, " Вт"), ""],
      ["Макс. PV мощность", specValue(effectiveInverter.max_pv_input_power_w, " Вт"), sourceNote("max_pv_input_power_w")],
      ...(effectiveInverter.max_pv_access_power_w ? [["Допустимая мощность массива панелей", specValue(effectiveInverter.max_pv_access_power_w, " Вт"), ""]] : []),
      ...(effectiveInverter.max_pv_input_current_a ? [["Макс. суммарный PV ток", specValue(effectiveInverter.max_pv_input_current_a, " А"), ""]] : []),
      ["Макс. PV напряжение", specValue(effectiveInverter.max_pv_voltage_v, " В"), sourceNote("max_pv_voltage_v")],
      ["Стартовое напряжение", specValue(effectiveInverter.startup_voltage_v, " В"), sourceNote("startup_voltage_v")],
      ["MPPT диапазон", `${specValue(effectiveInverter.mppt_voltage_min_v, " В")} - ${specValue(effectiveInverter.mppt_voltage_max_v, " В")}`, [sourceNote("mppt_voltage_min_v"), sourceNote("mppt_voltage_max_v")].filter(Boolean).join(", ")],
      ["MPPT, шт.", specValue(effectiveInverter.mppt_count, ""), sourceNote("mppt_count")],
      ["Строк на MPPT", effectiveInverter.strings_per_mppt || "Нет подтвержденных данных", sourceNote("strings_per_mppt")],
      ["Max рабочий ток/MPPT", currentSpec(effectiveInverter.max_input_current_per_mppt_a), sourceNote("max_input_current_per_mppt_a")],
      ["Max Isc/MPPT", currentSpec(effectiveInverter.max_short_circuit_current_per_mppt_a), sourceNote("max_short_circuit_current_per_mppt_a")],
      ["АКБ напряжение", effectiveInverter.battery_voltage_range_v || effectiveInverter.battery_nominal_voltage_v || "Нет подтвержденных данных", ""],
      ...(effectiveInverter.max_battery_current_a ? [["Макс. ток заряда / разряда АКБ", currentSpec(effectiveInverter.max_battery_current_a), ""]] : []),
      ...(effectiveInverter.battery_input_count ? [["Количество входов АКБ", effectiveInverter.battery_input_count, ""]] : []),
      ...(effectiveInverter.efficiency_max_pct ? [["Максимальный КПД", specValue(effectiveInverter.efficiency_max_pct, " %"), ""]] : []),
      ...(effectiveInverter.ip_rating ? [["Степень защиты", effectiveInverter.ip_rating, ""]] : []),
      ...(effectiveInverter.dimensions_mm ? [["Габариты (Ш × В × Г)", `${effectiveInverter.dimensions_mm.replaceAll("x", " × ")} мм`, ""]] : []),
      ...(effectiveInverter.weight_kg ? [["Вес", specValue(effectiveInverter.weight_kg, " кг"), ""]] : []),
      ...(effectiveInverter.price_rub ? [["Цена по каталогу", `${money(num(effectiveInverter.price_rub))} · по данным пользователя от ${formatDateRu(effectiveInverter.price_date)}`, ""]] : []),
      ...(effectiveInverter.datasheet_url ? [["Даташит", inverterDatasheetLinks(effectiveInverter), ""]] : []),
      ...(effectiveInverter.max_pv_charge_current_a ? [["Ток заряда АКБ от солнечных панелей", `${specValue(effectiveInverter.max_pv_charge_current_a, " А")}${effectiveInverter.pv_charge_current_tolerance_a ? ` ± ${specValue(effectiveInverter.pv_charge_current_tolerance_a, " А")}` : ""}`, ""]] : []),
      ...(effectiveInverter.max_ac_charge_current_a ? [["Ток заряда АКБ от сети / генератора", specValue(effectiveInverter.max_ac_charge_current_a, " А"), ""]] : []),
      ...(effectiveInverter.max_combined_charge_current_a ? [["Суммарный ток заряда АКБ (AC + PV)", specValue(effectiveInverter.max_combined_charge_current_a, " А"), ""]] : []),
      ...(effectiveInverter.has_side_breakers === "false" ? [["Боковой блок автоматов", "Нет; стандартный корпус 03A", ""]] : []),
      ...(effectiveInverter.bypass_power_w ? [["Мощность обходного контура", specValue(effectiveInverter.bypass_power_w, " Вт"), ""]] : []),
      ...(effectiveInverter.bypass_current_a ? [["Ток обходного контура", specValue(effectiveInverter.bypass_current_a, " А"), ""]] : []),
      ...(effectiveInverter.wifi_supported === "true" ? [["Wi-Fi", "Модуль Wi-Fi", ""]] : []),
      ["Статус проверки", statusLabel(publicDataStatus(effectiveInverter)), ""],
    ];
  }

  function inverterDatasheetLinks(inverter) {
    const label = inverter.datasheet_preliminary === "true" ? "Даташит производителя (предварительный)" : "Даташит производителя";
    const local = inverter.datasheet_local_url
      ? `<a href="${escapeHtml(projectAsset(inverter.datasheet_local_url))}" target="_blank" rel="noopener">Скачать PDF</a> · `
      : "";
    return local + `<a href="${escapeHtml(inverter.datasheet_url)}" target="_blank" rel="noopener">${label}</a>`;
  }

  function equipmentFallbackImage(item) {
    if (item?.battery_voltage_class === "HV") return "";
    const brand = String(item?.brand || "").toLowerCase();
    const model = String(item?.model || "").toLowerCase();
    const series = String(item?.series || "").toLowerCase();
    if (item?.power_stc_w || item?.module_length_mm || item?.module_width_mm) {
      return "assets/equipment/panels/generic-solar-panel.svg";
    }
    if (item?.nominal_ac_power_w || item?.max_pv_input_power_w || item?.mppt_count) {
      if (brand === "deye" && model.includes("sg05lp1")) return "assets/equipment/inverters/deye-sg05lp1-eu-am2-p.png";
      if (brand === "powmr" && model.includes("hvm13.2")) return "assets/equipment/inverters/powmr-hvm13-2kw.jpg";
      if (brand === "powmr" && model.includes("hvm4.2")) return "assets/equipment/inverters/powmr-hvm4-2kw.jpg";
      if (brand === "powmr" && model.includes("hvm6.2")) return "assets/equipment/inverters/powmr-hvm6-2kw.jpg";
      if (model.includes("king ii") || model.includes("quantum")) return "assets/equipment/inverters/quantum-power-king-ii-6-2kw-onlain.jpg";
      return "assets/equipment/inverters/generic-hybrid-inverter.svg";
    }
    if (item?.nominal_energy_kwh || item?.capacity_ah || item?.chemistry) {
      if (model.includes("enerlife")) return "assets/equipment/batteries/enerlife-w512100-l.jpg";
      if (model.includes("qpw") || model.includes("quantum")) return "assets/equipment/batteries/quantum-power-qpw-st314.jpg";
      if (num(item?.capacity_ah) >= 250 || num(item?.nominal_energy_kwh) >= 14) return "assets/equipment/batteries/battery-51v-314ah-16kwh-alibaba.jpg";
      if (series.includes("wall") || model.includes("wall")) return "assets/equipment/batteries/battery-51v-100ah-wall-alibaba.jpg";
      return "assets/equipment/batteries/battery-51v-100ah-rack-alibaba.jpg";
    }
    return "";
  }

  function renderEquipmentPhoto(box, image, caption, item) {
    if (!box || !image) return;
    const rawImageUrl = String(item?.image_url || "").trim();
    const fallbackImageUrl = equipmentFallbackImage(item);
    const imageUrl = projectAsset(rawImageUrl || fallbackImageUrl);
    if (!imageUrl) {
      box.hidden = true;
      image.onload = null;
      image.onerror = null;
      image.removeAttribute("src");
      image.alt = "";
      if (caption) caption.textContent = "";
      return;
    }
    image.onerror = () => {
      box.hidden = true;
      image.removeAttribute("src");
    };
    image.onload = () => {
      box.hidden = false;
    };
    image.src = imageUrl;
    image.alt = equipmentName(item);
    box.hidden = false;
    if (caption) {
      const sourceUrl = String(item?.image_source_url || "").trim();
      const modelName = escapeHtml(equipmentName(item));
      const familyNote = item?.image_scope === "manufacturer_product_family" ? " · фото серии производителя" : "";
      caption.innerHTML = sourceUrl
        ? `${modelName}${familyNote} · <a href="${escapeHtml(sourceUrl)}" target="_blank" rel="noopener">источник фото</a>`
        : rawImageUrl ? modelName : `${modelName} · типовое изображение`;
    }
  }

  function renderPanelSpecs(rows, panel) {
    renderEquipmentPhoto(els.panelPhotoBox, els.panelPhoto, els.panelPhotoCaption, panel);
    els.panelSpecsTable.innerHTML = specsTableHtml(rows);
  }

  function renderInverterPhoto(inverter) {
    renderEquipmentPhoto(els.inverterPhotoBox, els.inverterPhoto, els.inverterPhotoCaption, inverter);
  }

  function renderInverterSpecs(rows, inverter) {
    renderInverterPhoto(inverter);
    els.inverterSpecsTable.innerHTML = specsTableHtml(rows);
  }

  function customEstimateDefaults(section) {
    if (section === "Доставка и разгрузка") {
      return { item: "Дополнительная доставка / разгрузка", unit: "компл." };
    }
    if (section === "Работа") {
      return { item: "Дополнительная работа", unit: "компл." };
    }
    return { item: "Дополнительный материал", unit: "шт." };
  }

  function addCustomEstimateRow(section) {
    const defaults = customEstimateDefaults(section);
    estimateCustomRows.push({
      id: `custom_${estimateCustomRowCounter++}`,
      section,
      item: defaults.item,
      qty: 1,
      unit: defaults.unit,
      unitPrice: 0,
      status: "добавлено вручную",
    });
    safeCalculate();
  }

  function findCustomEstimateRow(id) {
    return estimateCustomRows.find((row) => row.id === id);
  }

  function updateEstimateRowInput(target) {
    const id = target.dataset.rowId;
    const field = target.dataset.field;
    const customRow = findCustomEstimateRow(id);
    if (customRow) {
      customRow[field] = ["qty", "unitPrice"].includes(field) ? num(target.value) : target.value;
      return;
    }
    if (["qty", "unitPrice"].includes(field)) {
      estimateOverrides[id] = { ...(estimateOverrides[id] || {}), [field]: num(target.value) };
      if (["inverter", "battery"].includes(id) && field === "unitPrice") estimateOverrides[id].equipmentModel = els[id].value;
    } else if (field === "unit") {
      estimateOverrides[id] = { ...(estimateOverrides[id] || {}), unit: target.value };
    }
  }

  function removeCustomEstimateRow(id) {
    const index = estimateCustomRows.findIndex((row) => row.id === id);
    if (index >= 0) {
      estimateCustomRows.splice(index, 1);
      safeCalculate();
    }
  }

  function removeEstimateRow(id) {
    if (!id) return;
    const index = estimateCustomRows.findIndex((row) => row.id === id);
    if (index >= 0) {
      estimateCustomRows.splice(index, 1);
    } else {
      estimateDeletedRows.add(id);
    }
    safeCalculate();
  }

  function buildEstimate(optionData, rows, includeTotal = true, equipment = null, stringConfiguration = null, generatorCharging = null) {
    const panelsPerRow = 8;
    const reserve = 1 + num(els.mountingReserve.value, 10) / 100;
    const solarEstimateEnabled = effectiveSystemType(rows, rows.inverter) !== "backup";
    const layoutMaterials = roofLayoutState.aggregateMaterials || roofLayoutState.materials;
    const useLayoutMaterials = solarEstimateEnabled && layoutMaterials && (
      layoutMaterials.panels > 0
      || layoutMaterials.railPieces > 0
      || layoutMaterials.roofMounts > 0
      || layoutMaterials.railConnectors > 0
      || layoutMaterials.cableLength > 0
    );
    const materialPanelCount = useLayoutMaterials ? Math.ceil(layoutMaterials.panels || 0) : Math.ceil(optionData.panels);
    const rowCount = useLayoutMaterials
      ? (materialPanelCount > 0 ? Math.max(1, Math.ceil(layoutMaterials.rowCount || layoutMaterials.rows?.length || materialPanelCount / panelsPerRow)) : 0)
      : Math.ceil(optionData.panels / panelsPerRow);
    const layoutStatus = useLayoutMaterials ? "по чертежу кровли" : "";
    const railPieces = useLayoutMaterials ? layoutMaterials.railPieces : Math.ceil(optionData.panels * 2 * 1.15 / 4.2 * reserve);
    const railConnectors = useLayoutMaterials ? layoutMaterials.railConnectors : Math.max(0, railPieces - 1);
    const roofMounts = useLayoutMaterials ? layoutMaterials.roofMounts : Math.ceil(optionData.panels * 3 * reserve);
    const endClamps = useLayoutMaterials ? layoutMaterials.endClamps : Math.ceil(rowCount * 4);
    const middleClamps = useLayoutMaterials ? layoutMaterials.middleClamps : Math.ceil(Math.max(0, optionData.panels - rowCount) * 2 * reserve);
    const groundingClips = Math.ceil(materialPanelCount * reserve);
    const cableClips = Math.ceil(materialPanelCount * 2 * reserve);
    const mc4Sets = Math.ceil(rowCount * 4);
    const fallbackCableLength = Math.ceil(materialPanelCount * 10 * reserve);
    const cableByType = useLayoutMaterials && layoutMaterials.cableLength > 0
      ? layoutMaterials.cableByType
      : { "2x6": fallbackCableLength };
    const cableRouteM = Math.ceil(Object.values(cableByType).reduce((sum, value) => sum + num(value), 0) * 1.1);
    const selected = equipment || selectedEquipment(rows, rows.inverter, Math.ceil(optionData.panels), optionData.kwp);
    const batteryQty = selected.batteryQuantity;
    const prices = equipmentPrices(selected);
    const includeGeneratorOption = els.includeGeneratorInEstimate?.value === "true";
    const generatorOptionName = String(els.generatorEstimateName?.value || "Инверторный генератор").trim();
    const generatorOptionPrice = num(els.generatorEstimatePrice?.value, 0);
    const solarQty = (qty) => (solarEstimateEnabled ? qty : 0);
    const protectionSnapshots = roofLayoutState.slopes.map((slope, index) => layoutSnapshotForSlope(slope, index, rows.panel));
    const protectionRoofFactor = layoutRoofYieldFactor({ slopes: protectionSnapshots });
    const protectionStringCount = stringConfiguration?.stringCount || selectedStringCount(optionData.panels, protectionRoofFactor);
    const protection = pvProtection(rows.panel, protectionStringCount);
    const row = (id, section, item, qty, unit, unitPrice, status = "") => {
      const override = estimateOverrides[id] || {};
      const selectedModel = id === "battery" ? selected.selectedBattery.model : selected.selectedInverter.model;
      const priceApplies = !["inverter", "battery"].includes(id) || !override.equipmentModel || override.equipmentModel === selectedModel;
      return {
        id,
        section,
        item,
        qty: num(override.qty, qty),
        unit: override.unit ?? unit,
        unitPrice: priceApplies ? num(override.unitPrice, unitPrice) : num(unitPrice),
        status,
      };
    };
    const estimateRows = [
      row("panel", "Материал", equipmentName(selected.selectedPanel), solarQty(selected.panelQuantity), "шт.", prices.panel, layoutStatus),
      row("inverter", "Материал", equipmentName(selected.selectedInverter), 1, "шт.", prices.inverter),
      row("battery", "Материал", equipmentName(selected.selectedBattery), batteryQty, "шт.", prices.battery),
      row("generator_option", "Материал", generatorOptionName || `Инверторный генератор ${fmt(generatorCharging?.recommendedGeneratorRatedPowerKw || num(els.generatorRatedPowerKw?.value, 5), 1)} кВт`, includeGeneratorOption ? 1 : 0, "шт.", generatorOptionPrice, "доп. опция"),
      row("roof_mount_l", "Материал", `L-крепление / ${roofLabel(els.roofType.value)}`, solarQty(roofMounts), "шт.", costPrice("roof_mount_l", 250), layoutStatus),
      row("mounting_profile", "Материал", `Монтажный профиль ${useLayoutMaterials ? (layoutMaterials.profileLabel || `${fmt(layoutMaterials.profileLength, 1)} м`) : "4,2 м"} для солнечных панелей`, solarQty(railPieces), "шт.", costPrice("mounting_profile", 3100), layoutStatus),
      row("profile_connector", "Материал", "Стыковой соединитель профиля", solarQty(railConnectors), "шт.", costPrice("profile_connector", 200), layoutStatus),
      row("end_clamp_set", "Материал", "Комплект концевых зажимов End Clamp", solarQty(endClamps), "шт.", costPrice("end_clamp_set", 160), layoutStatus),
      row("inter_clamp_set", "Материал", "Комплект межпанельных зажимов Inter Clamp", solarQty(middleClamps), "шт.", costPrice("inter_clamp_set", 160), layoutStatus),
      row("grounding_clip", "Материал", "Заземление / grounding clip", solarQty(groundingClips), "шт.", costPrice("grounding_clip", 160), layoutStatus),
      row("cable_clip", "Материал", "Кабельные клипсы", solarQty(cableClips), "шт.", costPrice("cable_clip", 50), layoutStatus),
      row("mc4_set", "Материал", "Коннектор MC4, комплект", solarQty(mc4Sets), "шт.", costPrice("mc4_set", 200), layoutStatus),
      row("solar_cable_2x4", "Материал", "Кабель солнечный 2 × 4 мм²", solarQty(Math.ceil(num(cableByType["2x4"]))), "м", costPrice("solar_cable_2x4", 170), layoutStatus),
      row("solar_cable_2x6", "Материал", "Кабель солнечный 2 × 6 мм²", solarQty(Math.ceil(num(cableByType["2x6"]))), "м", costPrice("solar_cable_6mm_black", 200), layoutStatus),
      row("fuse_link_30a", "Материал", `Предохранитель плавкая вставка ${protection.fuseNominal} А`, solarQty(protection.fuseQty), "шт.", costPrice("fuse_link_30a", 400), `${layoutStatus}${layoutStatus ? ", " : ""}Isc панели ${fmt(protection.isc, 1)} А`),
      row("fuse_holder", "Материал", `Держатель плавкой вставки ${protection.fuseNominal} А`, solarQty(protection.holderQty), "шт.", costPrice("fuse_holder", 800)),
      row("dc_breaker", "Материал", `DC-автомат ${protection.breakerNominal} А`, solarQty(protection.breakerQty), "шт.", costPrice("dc_breaker", 2500), `${protectionStringCount} стринг(а)`),
      row("dc_spd_1000v", "Материал", "УЗИП постоянного тока 1000 В", solarQty(2), "шт.", costPrice("dc_spd_1000v", 5400)),
      row("pv_dc_box", "Материал", "Щит постоянного тока для солнечных панелей", solarQty(1), "шт.", costPrice("pv_dc_box", 3500)),
      row("battery_cable_set", "Материал", "Кабель/провод для подключения АКБ и инвертора", 1, "компл.", costPrice("battery_cable_set", 12000)),
      row("phase_selector_relay", "Материал", "Реле выбора фаз 63 А", 1, "шт.", costPrice("phase_selector_relay", 8500)),
      row("delivery_unloading", "Доставка и разгрузка", "Доставка транспортной и разгрузка на объекте", 1, "компл.", costPrice("delivery_unloading", 25000)),
      row("panel_mounting_work", "Работа", "Монтаж панелей и подсистемы", solarQty(materialPanelCount), "шт.", costPrice("panel_mounting_work", 4500), layoutStatus),
      row("inverter_battery_commissioning", "Работа", "Монтаж и подключение инвертора, АКБ, пусконаладка", 1, "компл.", costPrice("inverter_battery_commissioning", 30000)),
      row("pv_box_installation", "Работа", "Сборка и монтаж щита защиты PV для панелей", solarQty(1), "компл.", costPrice("pv_box_installation", 8000)),
      row("cable_route_work", "Работа", "Монтаж кабельных трасс для солнечных панелей", solarQty(cableRouteM), "м", costPrice("cable_route_work", 170)),
    ];
    estimateCustomRows.forEach((customRow) => {
      estimateRows.push({
        ...customRow,
        qty: num(customRow.qty),
        unitPrice: num(customRow.unitPrice),
        custom: true,
      });
    });
    const visibleEstimateRows = estimateRows
      .filter((row) => !estimateDeletedRows.has(row.id))
      .filter((row) => row.custom || (row.qty > 0 && (
        row.qty * row.unitPrice > 0 || (row.id === "battery" && selected.selectedBattery.quote_required === "true")
      )));
    return visibleEstimateRows;
  }

  function backupEstimateWarnings(systemType, estimateRows) {
    if (systemType !== "backup") return [];
    const joined = (estimateRows || []).map((row) => `${row.id} ${row.item}`).join(" ").toLowerCase();
    const required = [
      { label: "защита АКБ", patterns: ["защита акб", "battery protection", "автомат акб", "предохранитель акб"] },
      { label: "сервисный байпас", patterns: ["байпас", "bypass"] },
      { label: "щит резервных линий", patterns: ["щит резерв", "backup load", "резервных линий"] },
      { label: "AC-кабель резервных линий", patterns: ["ac-кабель", "ac cable", "кабель резерв"] },
      { label: "наконечники и коммутация АКБ", patterns: ["наконеч", "коммутац", "battery cable"] },
      { label: "генераторный ввод", patterns: ["генераторный ввод", "generator input"] },
    ];
    return required
      .filter((item) => !item.patterns.some((pattern) => joined.includes(pattern.toLowerCase())))
      .map((item) => `Проверьте смету резервного питания: не найдена позиция "${item.label}". При необходимости добавьте строку вручную.`);
  }

  function buildEconomics(optionData, rows, annualConsumption, tariffValues, selfShare, showPayback, roofFactor, winter, stringConfiguration = null) {
    const dayShare = num(els.dayShare.value, 65) / 100;
    const retailTariff = tariffValues.retail;
    const exportTariff = tariffValues.export;
    const dayTariff = tariffValues.day;
    const nightTariff = tariffValues.night;
    const blended = dayTariff * dayShare + nightTariff * (1 - dayShare);
    const stringCount = stringConfiguration?.stringCount ?? selectedStringCount(optionData.panels, roofFactor);
    const panelsPerString = stringConfiguration?.panelsPerString ?? (stringCount > 0 ? Math.ceil(optionData.panels / stringCount) : 0);
    const rowsOut = [
      ["Регион", regionLabel(rows.region.region), ""],
      ["Кровля", `${roofFactor.label}. Поправка ${fmt(roofFactor.factor * 100)} %`, "средневзвешенно по долям панелей на скатах"],
      ["Стринги", `${stringCount} шт., ${panelsPerString} панелей в стринге`, "по единой инженерной конфигурации"],
      ["Потребление", `${fmt(annualConsumption)} кВт·ч/год`, ""],
      ["Выработка СЭС", `${fmt(optionData.annual)} кВт·ч/год`, ""],
      ["Зимняя выработка", `${fmt(winter.generation)} кВт·ч за дек-фев`, `${fmt(winter.avgMonth)} кВт·ч/мес, ${fmt(winter.avgDay, 1)} кВт·ч/день`],
      ["Зимнее покрытие", `${fmt(winter.coverage)} %`, `потребление дек-фев: ${fmt(winter.consumption)} кВт·ч`],
      ["Покрытие потребления", `${fmt(optionData.coverage)} %`, ""],
      ["Розничный тариф", `${fmt(retailTariff, 2)} ₽/кВт·ч`, rows.tariff.retail_source_url],
      ["Зеленый тариф / экспорт", `${fmt(exportTariff, 2)} ₽/кВт·ч`, rows.tariff.export_source_url],
      ["Экономия за год", money(optionData.savings), ""],
      ["Экономия с день-ночь", money(optionData.dayNightSavings), ""],
      ["Оценочная стоимость", money(optionData.cost), ""],
      ["Смешанный день-ночь тариф", `${fmt(blended, 2)} ₽/кВт·ч`, "черновая оценка"],
    ];
    if (showPayback) {
      rowsOut.splice(rowsOut.length - 1, 0, ["Окупаемость", `${fmt(optionData.payback, 1)} лет`, "только для сетевой станции"]);
    }
    return rowsOut;
  }

  function renderEstimate(rows) {
    const groups = ["Материал", "Доставка и разгрузка", "Работа"];
    const head = `<thead><tr>
      <th class="num">№</th>
      <th>Позиция</th>
      <th class="num">Количество</th>
      <th>Ед.</th>
      <th class="num">Цена</th>
      <th class="num">Сумма</th>
      <th class="estimateActionCell"></th>
    </tr></thead>`;
    const body = groups.map((group) => {
      const groupRows = rows.filter((row) => row.section === group && !row.isTotal);
      const subtotal = groupRows.reduce((sum, row) => sum + row.qty * row.unitPrice, 0);
      const lineRows = groupRows.map((row, index) => `<tr data-estimate-row="1" data-section="${escapeHtml(group)}">
        <td class="num">${index + 1}</td>
        <td>${row.custom
          ? `<input class="estimateTextInput" data-row-id="${escapeHtml(row.id)}" data-field="item" type="text" value="${escapeHtml(row.item)}">`
          : escapeHtml(row.item)}</td>
        <td class="num"><input class="estimateInput qty" data-row-id="${escapeHtml(row.id)}" data-field="qty" type="number" min="0" step="1" value="${row.qty}"></td>
        <td><input class="estimateTextInput unit" data-row-id="${escapeHtml(row.id)}" data-field="unit" type="text" value="${escapeHtml(row.unit)}"></td>
        <td class="num"><input class="estimateInput price" data-row-id="${escapeHtml(row.id)}" data-field="unitPrice" type="number" min="0" step="1" value="${row.unitPrice}"></td>
        <td class="num" data-row-total>${money(row.qty * row.unitPrice)}</td>
        <td class="estimateActionCell"><button class="estimateRemoveRow" type="button" data-row-id="${escapeHtml(row.id)}" title="Удалить строку" aria-label="Удалить строку">×</button></td>
      </tr>`).join("");
      return `<tr class="sectionRow"><td colspan="7">${group}</td></tr>
        ${lineRows}
        <tr class="estimateAddRow"><td colspan="7"><button class="estimateAddButton" type="button" data-section="${escapeHtml(group)}">+ строка</button></td></tr>
        <tr class="subtotalRow"><td colspan="5">Итого: ${group}</td><td class="num">${money(subtotal)}</td><td></td></tr>`;
    }).join("");
    const total = estimateTotal(rows);
    els.estimateTable.innerHTML = `${head}<tbody>${body}<tr class="totalRow"><td colspan="5">Итого по смете</td><td class="num">${money(total)}</td><td></td></tr></tbody>`;
  }

  function estimateRowTotalFromNode(rowNode) {
    const qty = num(rowNode.querySelector("[data-field='qty']")?.value);
    const unitPrice = num(rowNode.querySelector("[data-field='unitPrice']")?.value);
    return qty * unitPrice;
  }

  function updateEstimateTotalsInPlace() {
    const table = els.estimateTable;
    if (!table) return;
    let total = 0;
    table.querySelectorAll("[data-estimate-row]").forEach((rowNode) => {
      const rowTotal = estimateRowTotalFromNode(rowNode);
      const totalCell = rowNode.querySelector("[data-row-total]");
      if (totalCell) totalCell.textContent = money(rowTotal);
      total += rowTotal;
    });
    table.querySelectorAll(".sectionRow").forEach((sectionNode) => {
      let subtotal = 0;
      let node = sectionNode.nextElementSibling;
      while (node && !node.classList.contains("subtotalRow")) {
        if (node.matches("[data-estimate-row]")) subtotal += estimateRowTotalFromNode(node);
        node = node.nextElementSibling;
      }
      const subtotalCell = node?.querySelector(".num");
      if (subtotalCell) subtotalCell.textContent = money(subtotal);
    });
    const totalCell = table.querySelector(".totalRow .num");
    if (totalCell) totalCell.textContent = money(total);
  }

  function renderEconomics(rows) {
    els.economicsTable.innerHTML = tableHtml(["Показатель", "Значение", "Источник/примечание"], rows, []);
  }

  function generationSurplusSummaryMarkup(surplus) {
    const annualKwh = num(surplus?.annualKwh);
    const revenue = num(surplus?.annualRevenueRub);
    const tariff = num(surplus?.exportTariff);
    const canSell = !!surplus?.canSellToGrid;
    const title = canSell ? "Продажа излишков" : "Потенциальные излишки";
    const amount = canSell ? `<div class="surplusAmount">${money(revenue)}</div>` : "";
    const note = canSell
      ? `Расчёт по тарифу продажи ${fmt(tariff, 2)} ₽/кВт·ч. Учитывается только генерация выше введённого месячного потребления.`
      : surplus?.gridExportUnsupported
      ? "Выбранный инвертор не поддерживает отдачу энергии в сеть. Для продажи излишков потребуется другое совместимое оборудование; оформление микрогенерации само по себе эту возможность не добавляет."
      : "При дальнейшем оформлении микрогенерации появится возможность учитывать и продавать излишки солнечной энергии.";
    return `<div class="surplusCard">
      <span>${title}</span>
      <strong>${fmt(annualKwh)} кВт·ч/год</strong>
      ${amount}
      <p>${note}</p>
    </div>`;
  }

  function renderGenerationSurplusSummary(surplus) {
    if (!els.generationSurplusSummary) return;
    els.generationSurplusSummary.innerHTML = generationSurplusSummaryMarkup(surplus);
  }

  function tariffEfficiencyMarkup(state) {
    const options = state?.benefitOptions || {};
    const showDayNight = options.includeDayNightBenefit !== false;
    const gridExportUnsupported = state?.selectedInverter?.supports_grid_export === "false";
    const showMicrogeneration = !gridExportUnsupported && options.includeMicrogenerationBenefit && options.hasBidirectionalMetering && options.hasMicrogenerationConnection;
    if (!showDayNight && !showMicrogeneration) return "";
    const microgenerationText = showMicrogeneration
      ? `<div class="tariffExample">
          <strong>Практический пример</strong>
          <p>В одном из реализованных сценариев применение дифференцированного тарифа увеличило расчётную цену продажи дневных излишков примерно с 5,1 до 7 ₽/кВт·ч.</p>
          <p class="tariffNote">Точная стоимость покупки излишков зависит от региона, гарантирующего поставщика, тарифной зоны и условий договора микрогенерации.</p>
        </div>`
      : gridExportUnsupported
      ? `<p class="tariffNote">Выбранный инвертор не поддерживает отдачу энергии в сеть. Доход от продажи излишков не рассчитывается.</p>`
      : `<p class="tariffNote">При дальнейшем оформлении микрогенерации появится возможность учитывать и продавать излишки солнечной энергии.</p>`;
    return `<div class="tariffEfficiency">
      <h3>Как система использует тарифы эффективнее</h3>
      <p>Солнечная станция производит основную энергию днём, когда стоимость электроэнергии обычно выше. Объект меньше покупает дорогую дневную электроэнергию, а ночью использует сниженный тариф для зарядки электромобиля, аккумуляторов и других управляемых нагрузок.</p>
      <div class="tariffDayNightGrid">
        <div>
          <h4>День</h4>
          <ul>
            <li>питание нагрузок от солнечных панелей;</li>
            <li>заряд аккумуляторов;</li>
            <li>${gridExportUnsupported ? "ограничение генерации при избытке энергии." : "передача излишков в сеть."}</li>
          </ul>
        </div>
        <div>
          <h4>Ночь</h4>
          <ul>
            <li>зарядка электромобиля по более низкому тарифу;</li>
            <li>при необходимости подзарядка АКБ;</li>
            <li>перенос энергоёмких нагрузок на ночное время.</li>
          </ul>
        </div>
      </div>
      ${microgenerationText}
    </div>`;
  }

  function renderTariffEfficiencyBlock(state) {
    if (!els.tariffEfficiencyBlock) return;
    els.tariffEfficiencyBlock.innerHTML = tariffEfficiencyMarkup(state);
  }

  function tableHtml(headers, rows, numericIndexes) {
    const head = `<thead><tr>${headers.map((h, i) => `<th class="${numericIndexes.includes(i) ? "num" : ""}">${h}</th>`).join("")}</tr></thead>`;
    const body = rows.map((row) => `<tr>${row.map((cell, i) => `<td class="${numericIndexes.includes(i) ? "num" : ""}">${cell ?? ""}</td>`).join("")}</tr>`).join("");
    return `${head}<tbody>${body}</tbody>`;
  }

  function reportTableHtml(headers, rows, numericIndexes = []) {
    return `<table>${tableHtml(headers, rows, numericIndexes)}</table>`;
  }

  function confirmedSpecValue(value) {
    const text = String(value ?? "").trim();
    if (!text || /^[?\s-]+$/.test(text) || /\?{2,}/.test(text) || /undefined|null|NaN/i.test(text)) {
      return "Нет подтверждённых данных";
    }
    return text;
  }

  function specsTableHtml(rows) {
    return tableHtml(["Параметр", "Значение"], rows.map((row) => [row[0], confirmedSpecValue(row[1])]), []);
  }

  function reportSpecsTableHtml(rows) {
    return `<table>${specsTableHtml(rows)}</table>`;
  }

  function tableForReport(table) {
    const clone = table.cloneNode(true);
    clone.querySelectorAll(".estimateAddRow").forEach((row) => row.remove());
    if (table === els.estimateTable) {
      clone.querySelectorAll("tr").forEach((row) => {
        if (row.children.length > 1) row.lastElementChild?.remove();
      });
      clone.querySelectorAll(".sectionRow td").forEach((cell) => cell.setAttribute("colspan", "6"));
      clone.querySelectorAll(".subtotalRow td:first-child, .totalRow td:first-child").forEach((cell) => cell.setAttribute("colspan", "5"));
    }
    clone.querySelectorAll("input").forEach((input) => {
      input.replaceWith(document.createTextNode(input.value));
    });
    clone.querySelectorAll("button").forEach((button) => button.remove());
    return clone.outerHTML;
  }

  function roofLayoutReportSections(options = {}) {
    const rows = selectedRows();
    saveActiveLayoutSlope();
    const activeIndex = roofLayoutState.activeSlope;
    const sections = roofLayoutState.slopes.map((slope, index) => {
      loadLayoutSlope(index);
      const layout = drawRoofLayout(rows.panel);
      saveActiveLayoutSlope();
      const image = els.roofLayoutCanvas.toDataURL("image/png");
      const occupiedPct = layout.roofArea > 0 ? layout.panels * layout.panelArea / layout.roofArea * 100 : 0;
      const metrics = options.commercial
        ? `<div class="metrics">
          <div><span>Панелей</span><strong>${layout.panels} шт.</strong></div>
          <div><span>Мощность</span><strong>${fmt(layout.kwp, 2)} кВтп</strong></div>
          <div><span>Площадь ската</span><strong>${fmt(layout.roofArea, 1)} м²</strong></div>
          <div><span>Занято панелями</span><strong>${fmt(occupiedPct)} %</strong></div>
        </div>`
        : els.roofLayoutMetrics.innerHTML;
      const title = escapeHtml(slope.name || `Скат ${index + 1}`);
      return `<div class="reportRoofSlope">
  <h3>${title}</h3>
  <img class="reportChart reportRoofImage" src="${image}" alt="${title}">
  <div class="reportMetrics">${metrics}</div>
</div>`;
    }).join("");
    loadLayoutSlope(activeIndex);
    drawRoofLayout(rows.panel);
    renderLayoutSlopeTabs();
    return sections;
  }

  function reportAppendixMarkup() {
    return `<section class="reportAppendix">
  <h2>Памятка по подбору MPPT, стрингов и АКБ</h2>
  <h3>MPPT и параллельные стринги</h3>
  <ul>
    <li><strong>MPPT 1+1</strong> обычно означает один MPPT-контроллер и два входа для параллельных стрингов.</li>
    <li>Два стринга на одном MPPT должны быть одинаковыми: одна модель панели, одинаковое количество панелей, один угол и одна ориентация.</li>
    <li>Юг + запад, восток + запад или разные углы на одном MPPT 1+1 подключать нельзя: такие скаты нужно разводить на разные MPPT.</li>
    <li><strong>2 MPPT</strong> означает два независимых трекера. На них можно посадить разные скаты, если каждый стринг попадает в диапазон напряжения и тока инвертора.</li>
    <li>Проверка стринга: Voc зимой ниже максимального PV-напряжения инвертора, Vmp в рабочем диапазоне MPPT, ток стринга не выше допустимого входного тока.</li>
  </ul>
  <h3>Как считать LiFePO4 АКБ</h3>
  <ul>
    <li>Энергия АКБ: напряжение × емкость / 1000. Например, 48 В × 100 А·ч = 4,8 кВт·ч.</li>
    <li>Полезная энергия с учетом глубины разряда 80-90%: 4,8 × 0,8...0,9 = примерно 3,8-4,3 кВт·ч.</li>
    <li>Время работы: полезная энергия / нагрузка. При нагрузке 400 Вт: 3,8-4,3 кВт·ч / 0,4 кВт = примерно 9,5-10,8 часа.</li>
    <li>Эконом-режим 300-500 Вт обычно включает холодильник, сетевое оборудование, автоматику котла, освещение и малую бытовую нагрузку.</li>
    <li>Для резерва дома лучше считать не только емкость АКБ, но и пиковую мощность инвертора, пусковые токи насосов/холодильника и минимальный остаток заряда.</li>
  </ul>
  <h3>АКБ 300-315 Ah: основной вариант для дома</h3>
  <ul>
    <li>АКБ 48/51,2 В на 300-315 Ah дает примерно 15-16 кВт·ч номинальной емкости. Это хорошо подходит большинству домов до 120 м² с газовым отоплением, где среднее потребление часто составляет около 12-16 кВт·ч в сутки.</li>
    <li>Если на время отключения сети ограничить мощные приборы: чайник, посудомоечную машину, утюг, фен, электроплиту и похожие нагрузки, такой АКБ может поддерживать дом больше суток.</li>
    <li>Для солнечной станции такая емкость особенно удобна с мая по сентябрь: ночью батарея разряжается примерно до 20-30%, а днем солнечные панели восполняют заряд. Система работает циклично и дает высокий уровень автономии.</li>
    <li>При тарифе день-ночь днем дом закрывает часть потребления от солнечных панелей, а ночью можно заряжать электромобиль по дешевому тарифу или дозаряжать АКБ перед пасмурным днем.</li>
  </ul>
  <h3>АКБ 48 В 100 Ah: базовый резерв</h3>
  <ul>
    <li>АКБ 48/51,2 В на 100 Ah обычно имеет около 4,8-5,12 кВт·ч номинальной емкости. Этого хватает на холодильник, котел, свет, роутер, зарядки телефонов и ноутбука примерно до 10-12 часов при спокойном потреблении.</li>
    <li>Такая емкость больше подходит для квартир, небольших домов и объектов с маленьким электропотреблением. Это хороший стартовый резерв, но не полноценная суточная автономия для дома с активной бытовой техникой.</li>
    <li>Автономность можно заметно увеличить, добавив еще один такой АКБ. Лучше выбирать такую же фирму и близкую модель, как уже установлена.</li>
    <li>У разных производителей свои протоколы обмена между BMS. Даже если характеристики похожи, связь между BMS разных брендов может не работать, поэтому смешивать АКБ разных фирм стоит только после проверки совместимости.</li>
  </ul>
  <h3>Практические рекомендации клиенту</h3>
  <ul>
    <li>Для резервного питания сначала составить список критичных нагрузок и их мощность в ваттах.</li>
    <li>Для автономии на ночь считать потребление в кВт·ч, а не только мощность инвертора.</li>
    <li>Для солнечной части обязательно сверять выбранную схему с паспортом инвертора и фактической ориентацией скатов.</li>
  </ul>
  <h3>Часто задаваемые вопросы</h3>
  <div class="reportFaq">
    <p><strong>Стабилизирует ли гибридный инвертор входное напряжение от электросети?</strong></p>
    <p>Обычно нет. Большинство гибридных инверторов не заменяют стабилизатор напряжения. Если в сети часто просадки или повышенное напряжение, перед инвертором нужно ставить отдельный стабилизатор подходящей мощности.</p>
    <p>Исключения бывают у инверторов с онлайн-преобразованием: они работают по другому принципу и могут стабилизировать напряжение. Для таких моделей отдельный стабилизатор перед инвертором обычно не требуется, но это нужно подтверждать по паспорту конкретного оборудования.</p>
    <p><strong>Можно ли подключить генератор к инвертору при пропадании электросети, чтобы заряжать АКБ?</strong></p>
    <p>Да, можно, если инвертор поддерживает вход генератора или заряд АКБ от внешнего AC-источника. Генератор лучше выбирать инверторный: у него стабильнее частота и напряжение, поэтому инвертору проще принять питание.</p>
    <p>Для однофазных гибридных инверторов обычно подходит однофазный генератор. Для трехфазных гибридных инверторов нужен трехфазный генератор и правильная схема подключения по требованиям производителя.</p>
    <p><strong>Что означает зеленый тариф и как подключить продажу излишков в сеть?</strong></p>
    <p>В бытовом разговоре это часто называют зеленым тарифом, но корректнее говорить о подключении объекта микрогенерации и продаже излишков электроэнергии гарантирующему поставщику. Смысл простой: солнечная станция сначала покрывает собственное потребление дома, а лишняя энергия уходит в сеть и учитывается отдельным направлением счетчика.</p>
    <p>Для подключения нужно обратиться в свою энергосбытовую или сетевую организацию по месту жительства, подать заявление через сайт или личный кабинет и приложить данные по оборудованию: инвертору, солнечным панелям, схеме подключения и точке присоединения. Конкретный перечень документов лучше уточнять в своей сбытовой компании, потому что требования и форма заявки отличаются по регионам.</p>
    <p>Если установленный счетчик не умеет считать электроэнергию в обе стороны, его меняют или настраивают. Стоимость оформления, работ и учета зависит от региона, технических условий и существующего прибора учета; на практике это может быть сумма порядка нескольких десятков тысяч рублей, точную стоимость подтверждает сетевая или сбытовая организация.</p>
    <p>После подключения излишки выработки фиксируются прибором учета, а сбытовая компания делает взаиморасчет по итогам расчетного периода. Это не превращает домашнюю СЭС в отдельный бизнес, но помогает снизить расходы на электроэнергию и улучшить экономику станции, особенно если днем есть избыток солнечной генерации.</p>
    <p><strong>Как деградируют солнечные панели и сколько мощности останется через 20 лет?</strong></p>
    <p>В открытом обзоре NREL по полевым испытаниям PV-модулей собраны почти 2000 значений деградации; медианное значение составило около 0,5% в год. У многих современных модулей в гарантии отдельно указывают повышенную деградацию в первый год, а затем более низкую ежегодную деградацию.</p>
    <p>Для черновой оценки можно считать: первый год около 1%, далее примерно 0,5% в год. Точные значения нужно смотреть в гарантии производителя конкретной панели.</p>
    <p>Пример: панель 590 Вт при 1% в первый год и 0,5% в последующие годы через 20 лет даст примерно 531 Вт. Потеря составит около 59 Вт, то есть примерно 10% от начальной мощности.</p>
    <p>С точки зрения клиента это означает, что СЭС не перестает работать через 20 лет, но годовая выработка постепенно снижается. Поэтому при подборе мощности полезно закладывать небольшой запас по панелям.</p>
  </div>
</section>`;
  }

  function renderAppendixPanel() {
    if (!els.appendixContent) return;
    els.appendixContent.innerHTML = reportAppendixMarkup()
      .replace(/^<section class="reportAppendix">/, "")
      .replace(/<\/section>$/, "");
  }

  function reportInverterPhotoMarkup() {
    if (!els.inverterPhotoBox || els.inverterPhotoBox.hidden || !els.inverterPhoto?.src) return "";
    const caption = els.inverterPhotoCaption ? els.inverterPhotoCaption.innerHTML : "";
    return `<figure class="equipmentPhoto reportEquipmentPhoto"><img src="${escapeHtml(els.inverterPhoto.src)}" alt="${escapeHtml(els.inverterPhoto.alt)}"><figcaption>${caption}</figcaption></figure>`;
  }

  function reportPanelPhotoMarkup() {
    if (!els.panelPhotoBox || els.panelPhotoBox.hidden || !els.panelPhoto?.src) return "";
    const caption = els.panelPhotoCaption ? els.panelPhotoCaption.innerHTML : "";
    return `<figure class="equipmentPhoto reportEquipmentPhoto"><img src="${escapeHtml(els.panelPhoto.src)}" alt="${escapeHtml(els.panelPhoto.alt)}"><figcaption>${caption}</figcaption></figure>`;
  }

  function reportBatteryPhotoMarkup() {
    if (!els.batteryPhotoBox || els.batteryPhotoBox.hidden || !els.batteryPhoto?.src) return "";
    const caption = els.batteryPhotoCaption ? els.batteryPhotoCaption.innerHTML : "";
    return `<figure class="equipmentPhoto reportEquipmentPhoto"><img src="${escapeHtml(els.batteryPhoto.src)}" alt="${escapeHtml(els.batteryPhoto.alt)}"><figcaption>${caption}</figcaption></figure>`;
  }

  function reportSummaryMarkup(state) {
    if (!state) return reportPanelMarkup(".summary");
    const showPayback = stationType(state.selectedInverter) === "grid";
    const metrics = [
      ["Рекомендуемая мощность", `${fmt(state.standard.kwp, 2)} кВтп`],
      ["Панелей", `${state.panelQuantity} шт. (по чертежу)`],
      ["Стрингов", `${state.stringConfiguration.stringCount} шт.`],
      ["Годовая выработка", `${fmt(state.standard.annual)} кВт·ч/год`],
      ["Зима дек-фев", `${fmt(state.winter.generation)} кВт·ч`],
      ["Зимнее покрытие", `${fmt(state.winter.coverage)} %`],
      ["Поправка кровли", `${fmt(state.roofFactor.factor * 100)} %`],
      ...(showPayback ? [["Окупаемость", `${fmt(state.standard.payback, 1)} лет`]] : []),
    ];
    return `<h2>Итог расчета</h2>
      <div class="metrics">${metrics.map(([label, value]) => `<div><span>${label}</span><strong>${value}</strong></div>`).join("")}</div>
      <div class="notice">${escapeHtml(statusText(state))}</div>`;
  }

  function reportInputsMarkup(state) {
    if (!state) return reportPanelMarkup(".inputs");
    const projectInputs = state.projectInputs || projectInputData();
    const rows = [
      ["Адрес объекта", projectInputs.objectAddress || "не указан"],
      ["Контактные данные", projectInputs.objectContact || "не указаны"],
      ["Регион", regionLabel(state.rows.region.region)],
      ["Потребление", `${fmt(num(els.monthlyConsumption.value))} кВт·ч/мес`],
      ["Панель", equipmentName(state.selectedPanel)],
      ["Инвертор", equipmentName(state.selectedInverter)],
      ["АКБ", `${equipmentName(state.selectedBattery)} × ${state.batteryQuantity} шт.`],
      ["Суточный тариф", `${fmt(state.tariffValues.retail, 2)} ₽/кВт·ч`],
      ["День / ночь", `${fmt(state.tariffValues.day, 2)} / ${fmt(state.tariffValues.night, 2)} ₽/кВт·ч`],
      ["Зеленый тариф", `${fmt(state.tariffValues.export, 2)} ₽/кВт·ч`],
    ];
    return `<h2>Исходные данные</h2>${reportTableHtml(["Параметр", "Значение"], rows, [])}`;
  }

  function estimateReportTableFromRows(rows) {
    const groups = ["Материал", "Доставка и разгрузка", "Работа"];
    const head = `<thead><tr>
      <th class="num">№</th>
      <th>Позиция</th>
      <th class="num">Количество</th>
      <th>Ед.</th>
      <th class="num">Цена</th>
      <th class="num">Сумма</th>
    </tr></thead>`;
    const body = groups.map((group) => {
      const groupRows = rows.filter((row) => row.section === group && !row.isTotal && row.qty > 0 && row.qty * row.unitPrice > 0);
      if (!groupRows.length) return "";
      const subtotal = groupRows.reduce((sum, row) => sum + row.qty * row.unitPrice, 0);
      const lineRows = groupRows.map((row, index) => `<tr>
        <td class="num">${index + 1}</td>
        <td>${escapeHtml(row.item)}</td>
        <td class="num">${fmt(row.qty, 2)}</td>
        <td>${escapeHtml(row.unit)}</td>
        <td class="num">${money(row.unitPrice)}</td>
        <td class="num">${money(row.qty * row.unitPrice)}</td>
      </tr>`).join("");
      return `<tr class="sectionRow"><td colspan="6">${group}</td></tr>
        ${lineRows}
        <tr class="subtotalRow"><td colspan="5">Итого: ${group}</td><td class="num">${money(subtotal)}</td></tr>`;
    }).join("");
    const total = estimateTotal(rows);
    return `<table>${head}<tbody>${body}<tr class="totalRow"><td colspan="5">Итого по смете</td><td class="num">${money(total)}</td></tr></tbody></table>`;
  }

  const reportModeOrders = {
    commercial: [
      "cover",
      "customerBenefits",
      "generationAutonomy",
      "roofLayout",
      "equipmentCards",
      "priceSummary",
      "batteryRuntime",
      "generatorCharging",
      "winterRecommendation",
      "termsWarranty",
      "contacts",
      "completedProjects",
    ],
    engineering: [
      "engineeringCover",
      "inputData",
      "compatibilityChecks",
      "stringCalculation",
      "mpptCalculation",
      "generatorChargingEngineering",
      "panelDatasheet",
      "inverterDatasheet",
      "batteryDatasheet",
      "technicalNotes",
    ],
  };

  const reportSettings = {
    includeEducationalAppendix: false,
    runtimeReferenceLoadW: 400,
  };

  function normalizeReportMode(mode) {
    return ["commercial", "engineering", "full"].includes(mode) ? mode : "commercial";
  }

  function reportTitle(mode) {
    return {
      commercial: "Коммерческое предложение",
      engineering: "Инженерное приложение",
      full: "Коммерческое предложение и инженерное приложение",
    }[normalizeReportMode(mode)];
  }

  function batteryEnergyKwh(state) {
    return num(state?.selectedBattery?.nominal_energy_kwh) * num(state?.batteryQuantity);
  }

  function batteryPricePending(state) {
    return num(state?.batteryQuantity) > 0 && state?.selectedBattery?.quote_required === "true"
      && !state?.estimate?.some((row) => row.id === "battery" && row.qty > 0 && row.unitPrice > 0);
  }

  function usefulBatteryEnergyKwh(state) {
    const compatibility = batteryVoltageCompatibility(state);
    if (compatibility.status !== "ERROR" && state?.storageSizing?.eligible) return state.storageSizing.usableEnergyKwh;
    if (compatibility.status === "ERROR" || compatibility.calculationBlocked) return 0;
    const dailySettings = state?.backupLoadPlan?.runtimeSettings || state?.backupLoadPlan?.dailySizing?.settings;
    if (dailySettings && window.LINE_ENERGY_BACKUP_RUNTIME) {
      return window.LINE_ENERGY_BACKUP_RUNTIME.dailyBackupBatteryEnergy(state.selectedBattery, dailySettings) * num(state.batteryQuantity);
    }
    const dod = num(state?.selectedBattery?.dod_pct, 85) / 100;
    return batteryEnergyKwh(state) * Math.min(1, Math.max(0.1, dod || 0.85));
  }

  function hasBatteryReserve(state) {
    const compatibility = batteryVoltageCompatibility(state);
    return batteryEnergyKwh(state) > 0 && num(state?.batteryQuantity) > 0 && compatibility.status !== "ERROR" && !compatibility.calculationBlocked;
  }

  function isHybridSystem(state) {
    return (state?.systemType || stationType(state?.selectedInverter)) === "hybrid";
  }

  function averageDailyGenerationKwh(state) {
    const annual = num(state?.standard?.annual);
    return annual > 0 ? annual / 365 : 0;
  }

  function batteryRuntimeHours(state, loadW = reportSettings.runtimeReferenceLoadW) {
    if (state?.backupLoadPlan?.valid === false || (inverterPowerKw(state) > 0 && num(loadW) / 1000 > inverterPowerKw(state))) return 0;
    const loadKw = num(loadW) / 1000;
    const auxiliaryKw = state?.storageSizing?.eligible ? state.storageSizing.auxiliaryPowerKw : 0;
    return loadKw + auxiliaryKw > 0 ? usefulBatteryEnergyKwh(state) / (loadKw + auxiliaryKw) : 0;
  }

  function buildGeneratorRecommendation(state) {
    const enabled = isHybridSystem(state) && hasBatteryReserve(state);
    const supported = state?.selectedInverter?.generator_input_supported;
    const compatibilityStatus = supported === false ? "UNKNOWN" : supported === true ? "PASS" : "UNKNOWN";
    const minimumPowerKw = 5;
    const preferredPowerRangeKw = [6, 8];
    const text = compatibilityStatus === "PASS"
      ? `Для зимнего периода и длительных отключений рекомендуется инверторный генератор не менее ${minimumPowerKw} кВт, предпочтительно ${preferredPowerRangeKw[0]}-${preferredPowerRangeKw[1]} кВт. Он позволит подзаряжать АКБ при низкой солнечной генерации.`
      : `Для зимнего периода и длительных отключений рекомендуется предусмотреть инверторный генератор не менее ${minimumPowerKw} кВт, предпочтительно ${preferredPowerRangeKw[0]}-${preferredPowerRangeKw[1]} кВт. Возможность подключения генератора нужно подтвердить по паспорту выбранного инвертора.`;
    return {
      enabled,
      minimumPowerKw,
      preferredPowerRangeKw,
      compatibilityStatus,
      text,
    };
  }

  function inverterPowerKw(state) {
    return num(state?.selectedInverter?.nominal_ac_power_w) / 1000;
  }

  function annualCoveragePct(state) {
    const consumption = num(state?.annualConsumption);
    return consumption > 0 ? Math.min(100, state.standard.annual / consumption * 100) : 0;
  }

  function annualSavings(state) {
    const selfShare = num(els.selfShare.value, 70) / 100;
    return state.standard.annual * selfShare * state.tariffValues.retail
      + state.standard.annual * (1 - selfShare) * state.tariffValues.export;
  }

  function estimateSectionTotal(state, section) {
    return state.estimate
      .filter((row) => row.section === section && !row.isTotal)
      .reduce((sum, row) => sum + row.qty * row.unitPrice, 0);
  }

  function projectAsset(path) {
    const value = String(path || "");
    if (!value || /^(https?:|data:|blob:)/i.test(value)) return value;
    const host = window.location?.hostname || "";
    const local = window.location?.protocol === "file:" || host === "127.0.0.1" || host === "localhost" || host.endsWith("github.io");
    return local ? value : `https://sharahmatov-cmd.github.io/Line-Energy-Solar-Designer/${value}`;
  }

  function defaultProposalTerms(systemType) {
    const backup = systemType === "backup";
    return {
      deliveryTime: "по согласованию, обычно 5-15 рабочих дней после оплаты",
      installationTime: "1-3 рабочих дня после готовности объекта",
      paymentTerms: "Материалы: 50% при запуске заказа, 50% после доставки материалов на объект. Работы оплачиваются по факту выполнения. Возможна рассрочка через Т-Банк: условия обсуждаются после одобрения банка. Возможна оплата кредитной картой: +10% к сумме оплаты картой.",
      equipmentWarranty: "по гарантии производителя оборудования",
      installationWarranty: "12 месяцев на выполненные монтажные работы",
      includedWorks: backup
        ? "Поставка оборудования, монтаж инвертора и аккумуляторной системы, прокладка силовых и коммуникационных кабелей, установка защитной автоматики, подключение резервных линий, настройка и пусконаладка."
        : "поставка оборудования, монтаж крепежа и панелей, подключение инвертора и АКБ, пусконаладка",
      excludedWorks: backup
        ? "Реконструкция вводного щита, скрытые трассы, строительные и отделочные работы, генератор и автоматика запуска, дополнительные резервируемые линии, если они не указаны в смете."
        : "строительные работы, усиление кровли, замена вводного щита и согласования, если не указано отдельно",
      surveyRequired: "Финальная стоимость подтверждается после осмотра объекта и проверки места монтажа",
    };
  }

  function proposalDateValue(date = new Date()) {
    if (!Number.isFinite(date.getTime())) return "";
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  }

  function proposalIssueDateFromUi() {
    const value = byId("proposalIssueDate")?.value || "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const date = new Date(`${value}T12:00:00`);
    return proposalDateValue(date) === value ? date : null;
  }

  function proposalTermsFromUi() {
    const defaults = defaultProposalTerms(currentProjectState?.systemType || proposalTermsMode);
    const terms = Object.fromEntries(proposalTermFields.map(([key, id]) => [key, String(byId(id)?.value ?? defaults[key]).trim()]));
    const days = Number(byId("proposalValidityDays")?.value);
    const validDays = Number.isInteger(days) && days >= 1 && days <= 3650 ? days : null;
    const lastTwo = validDays % 100;
    const suffix = lastTwo >= 11 && lastTwo <= 14 ? "дней" : validDays % 10 === 1 ? "день" : [2, 3, 4].includes(validDays % 10) ? "дня" : "дней";
    return { ...terms, proposalIssueDate: proposalIssueDateFromUi(), proposalValidityDays: validDays,
      proposalValidity: validDays === null ? "Срок требует уточнения" : `${validDays} ${suffix}` };
  }

  function restoreProposalTerms(values = {}, createdAt = null) {
    const rows = selectedRows();
    const mode = effectiveSystemType(rows, rows.inverter);
    const defaults = defaultProposalTerms(mode);
    proposalTermFields.forEach(([key, id]) => { if (!values[id]) byId(id).value = defaults[key]; });
    if (!values.proposalValidityDays) byId("proposalValidityDays").value = 5;
    if (!values.proposalIssueDate) byId("proposalIssueDate").value = proposalDateValue(createdAt ? new Date(createdAt) : new Date()) || proposalDateValue();
    if (!values.printReport_termsWarranty && byId("printReport_termsWarranty")) byId("printReport_termsWarranty").checked = true;
    proposalTermsMode = mode;
  }

  function syncProposalTerms(systemType) {
    if (proposalTermsMode !== systemType) {
      const previous = defaultProposalTerms(proposalTermsMode);
      const next = defaultProposalTerms(systemType);
      proposalTermFields.forEach(([key, id]) => {
        if (byId(id).value === previous[key]) byId(id).value = next[key];
      });
      proposalTermsMode = systemType;
    }
    const terms = proposalTermsFromUi();
    const expires = proposalValidityDate(terms.proposalIssueDate, terms.proposalValidityDays);
    byId("proposalValidUntil").value = expires ? proposalDateValue(expires) : "";
    byId("proposalTermsStatus").hidden = !!expires;
    byId("proposalTermsStatus").textContent = expires ? "" : "Укажите дату КП и целое число дней от 1 до 3650. Дата окончания пока не определена.";
  }

  function reportConfig() {
    const projectInputs = currentProjectState?.projectInputs || projectInputData();
    return {
      clientName: "",
      objectName: "",
      objectRegion: regionLabel(currentProjectState?.rows?.region?.region || ""),
      objectAddress: projectInputs.objectAddress || "",
      customerContact: projectInputs.objectContact || "",
      proposalNumber: activeProposalNumber() || `LE-${new Date().toISOString().slice(0, 10).replaceAll("-", "")}`,
      ...proposalTermsFromUi(),
      logo: projectAsset("assets/report/line-energy-logo.png"),
      projectCoverImage: projectAsset("assets/report/cover-solar-house.png"),
      companyName: "Line-Energy",
      printCompanyContacts: els.printCompanyContacts ? els.printCompanyContacts.checked : true,
      contactPerson: "Специалист Line-Energy",
      phone: "+7 905 677-71-65",
      website: "line-energy.ru",
      shopUrl: "https://line-energy.ru/magazin-solnechnyh-sistem",
      messenger: "MAX / Telegram / WhatsApp",
      telegramUrl: "https://t.me/LINE_ENERGYRU",
      telegramQr: projectAsset("assets/report/telegram-qr.png"),
      maxUrl: "https://max.ru/channel_Line_energy",
      maxQr: projectAsset("assets/report/max-qr.png"),
      qrCode: "",
      nextStepText: "Следующий шаг: согласовать осмотр объекта, подтвердить состав оборудования и сроки монтажа.",
    };
  }

  function proposalValidityDate(generatedAt, validityText) {
    const raw = typeof validityText === "number" ? validityText : String(validityText ?? "").match(/^(\d+)(?:\s.*)?$/)?.[1];
    const days = Number(raw);
    if (!Number.isInteger(days) || days < 1 || days > 3650 || !(generatedAt instanceof Date) || !Number.isFinite(generatedAt.getTime())) return null;
    const date = new Date(generatedAt);
    date.setDate(date.getDate() + days);
    return date;
  }

  function systemTypeLabel(state) {
    const type = state?.systemType || stationType(state?.selectedInverter);
    if (type === "hybrid") return "Гибридная солнечная электростанция";
    if (type === "backup") return "Резервная система электроснабжения";
    if (type === "grid") return "Сетевая солнечная электростанция";
    return "Солнечная электростанция";
  }

  function buildCommercialCoverViewModel(state, generatedAt = new Date()) {
    const cfg = reportConfig();
    const createdAt = generatedAt instanceof Date ? generatedAt : new Date();
    const material = estimateSectionTotal(state, "Материал");
    const installation = estimateSectionTotal(state, "Работа");
    const delivery = estimateSectionTotal(state, "Доставка и разгрузка");
    return {
      company: {
        name: cfg.companyName,
        logo: cfg.logo || "",
        showContacts: cfg.printCompanyContacts !== false,
        phone: cfg.printCompanyContacts === false ? "" : cfg.phone,
        website: cfg.printCompanyContacts === false ? "" : cfg.website,
      },
      proposal: {
        number: formatProposalNumber(cfg.proposalNumber),
        generatedAt: cfg.proposalIssueDate || createdAt,
        validityDate: proposalValidityDate(cfg.proposalIssueDate, cfg.proposalValidityDays),
        status: state?.validationStatus || "UNKNOWN",
      },
      customer: {
        name: cfg.clientName,
        objectName: cfg.objectName,
        address: cfg.objectAddress && cfg.objectAddress !== cfg.objectRegion ? cfg.objectAddress : "",
        region: cfg.objectRegion || cfg.objectAddress,
        contact: cfg.customerContact || "",
      },
      system: {
        isBackup: state?.systemType === "backup",
        type: systemTypeLabel(state),
        pvPowerKw: num(state?.standard?.kwp),
        inverterPowerKw: inverterPowerKw(state),
        batteryEnergyKwh: batteryEnergyKwh(state),
        batteryCalculationBlocked: batteryVoltageCompatibility(state).status === "ERROR" || !!batteryVoltageCompatibility(state).calculationBlocked,
        energyEstimate: state?.storageSizing?.eligible ? state.storageSizing : null,
        usefulBatteryEnergyKwh: usefulBatteryEnergyKwh(state),
        runtimeHours: batteryRuntimeHours(state, state?.backupLoadPlan?.effectiveAverageLoadW),
        runtimeReferenceLoadW: num(state?.backupLoadPlan?.effectiveAverageLoadW, reportSettings.runtimeReferenceLoadW),
        dailyRuntimeKwh: state?.backupLoadPlan?.dailySizing?.dailyKwh,
        averageDailyGenerationKwh: averageDailyGenerationKwh(state),
        annualGenerationKwh: num(state?.standard?.annual),
        coveragePercent: annualCoveragePct(state),
        backupRuntime: state?.backupRuntime || null,
      },
      generatorRecommendation: buildGeneratorRecommendation(state),
      pricing: {
        equipmentAndMaterials: material,
        installation,
        delivery,
        total: estimateTotal(state?.estimate || []),
        incomplete: batteryPricePending(state),
        deliveryIncluded: delivery > 0,
      },
      projectCoverImage: cfg.projectCoverImage,
      note: cfg.surveyRequired,
    };
  }

  function commercialCoverStatusMarkup(vm) {
    if (vm.proposal.status === "PASS") return `<div class="coverStatus pass">Конфигурация проверена</div>`;
    if (vm.proposal.status === "WARNING") return `<div class="coverStatus warning">Требуется уточнение отдельных параметров</div>`;
    if (vm.proposal.status === "ERROR") return `<div class="coverStatus error">Предварительная версия. Конфигурация требует корректировки</div>`;
    return `<div class="coverStatus unknown">Параметры требуют подтверждения</div>`;
  }

  function CommercialCoverHeader(vm) {
    return `<div class="commercialCoverHeader">
      <div class="commercialLogoWrap">
        ${vm.company.logo ? `<img class="commercialLogoImage" src="${escapeHtml(vm.company.logo)}" alt="${escapeHtml(vm.company.name)}">` : `<div class="commercialLogoMark">Line-Energy</div>`}
        <div>
          <div class="commercialCompanyName">${escapeHtml(vm.company.name)}</div>
          <div class="commercialCompanyProduct">Солнечные электростанции и резервное питание</div>
        </div>
      </div>
      <div class="proposalMetaBox">
        <div><span>КП</span><strong>${escapeHtml(vm.proposal.number)}</strong></div>
        <div><span>Дата</span><strong>${formatDateRu(vm.proposal.generatedAt)}</strong></div>
        <div><span>Действует до</span><strong>${vm.proposal.validityDate ? formatDateRu(vm.proposal.validityDate) : "Уточняется"}</strong></div>
      </div>
    </div>`;
  }

  function ProjectIdentity(vm) {
    const subtitle = vm.system.isBackup ? "Резервное питание" : "Поставка и монтаж солнечной электростанции";
    const lines = [
      vm.customer.name ? `<div><span>Клиент</span><strong>${escapeHtml(vm.customer.name)}</strong></div>` : "",
      vm.customer.objectName ? `<div><span>Объект</span><strong>${escapeHtml(vm.customer.objectName)}</strong></div>` : "",
      vm.customer.address ? `<div><span>Адрес</span><strong>${escapeHtml(vm.customer.address)}</strong></div>` : "",
      vm.customer.region ? `<div><span>Регион</span><strong>${escapeHtml(vm.customer.region)}</strong></div>` : "",
      vm.customer.contact ? `<div><span>Контактные данные</span><strong>${escapeHtml(vm.customer.contact)}</strong></div>` : "",
    ].filter(Boolean).join("");
    return `<div class="projectIdentity">
      <h1>Коммерческое предложение</h1>
      <p>${escapeHtml(subtitle)}</p>
      ${lines ? `<div class="projectIdentityGrid">${lines}</div>` : ""}
    </div>`;
  }

  function SystemSummary(vm) {
    const pvPower = requiredMetricValue(vm.system.pvPowerKw, (value) => formatPowerKw(value, "кВтп"));
    const inverterPower = requiredMetricValue(vm.system.inverterPowerKw, formatPowerKw);
    const battery = hasNumber(vm.system.batteryEnergyKwh)
      ? ` с аккумуляторным резервом ${formatEnergyKwh(vm.system.batteryEnergyKwh)}`
      : "";
    const hasReserve = hasNumber(vm.system.batteryEnergyKwh);
    const isBackup = vm.system.isBackup;
    const summaryText = vm.system.energyEstimate
      ? `Выбраны инвертор ${inverterPower} и накопитель ${formatEnergyKwh(vm.system.batteryEnergyKwh)}. При нагрузке ${fmt(vm.system.energyEstimate.totalLoadKw, 2)} кВт с учётом собственного потребления расчётная автономность составляет около ${fmt(vm.system.energyEstimate.runtimeHours, 1)} ч. Это предварительная энергетическая оценка; электрическая совместимость и допустимые токи требуют подтверждения.`
      : vm.system.batteryCalculationBlocked
      ? `В проект выбраны инвертор ${inverterPower} и накопитель ${formatEnergyKwh(vm.system.batteryEnergyKwh)}. Данные аккумуляторной системы требуют подтверждения: автономность, мощность заряда и совместимость с инвертором пока не определены.`
      : isBackup
      ? `Предлагается резервная система электроснабжения на базе инвертора ${inverterPower}${battery}. Решение хорошо подходит для объектов с частыми и веерными отключениями: инвертор автоматически переключает критичные нагрузки на резервный источник питания практически мгновенно. При необходимости систему можно дополнить солнечными панелями для подзаряда АКБ и снижения зависимости от сети.`
      : hasReserve
      ? `Предлагается гибридная система на базе инвертора ${inverterPower}${battery}. Решение рассчитано на резервное питание критичных нагрузок, работу при отключениях сети и подзаряд АКБ от солнечных панелей.`
      : `Предлагается система мощностью ${pvPower} на базе инвертора ${inverterPower}. Решение рассчитано на солнечную генерацию и снижение потребления из сети; резервное питание при отключениях требует добавления гибридного инвертора и АКБ.`;
    return `<div class="commercialSystemSummary">
      <h2>${escapeHtml(vm.system.type)}</h2>
      <p>${escapeHtml(summaryText)}</p>
      ${commercialCoverStatusMarkup(vm)}
    </div>`;
  }

  function KeyMetricCard(metric) {
    return `<div class="coverKpiCard">
      <span>${escapeHtml(metric.label)}</span>
      <strong>${escapeHtml(metric.value)}</strong>
      ${metric.caption ? `<small>${escapeHtml(metric.caption)}</small>` : ""}
    </div>`;
  }

  function KeyMetricGrid(vm) {
    const metrics = vm.system.isBackup
      ? [
        { label: "Мощность инвертора", value: requiredMetricValue(vm.system.inverterPowerKw, formatPowerKw) },
        hasNumber(vm.system.batteryEnergyKwh) ? { label: "Ёмкость АКБ", value: formatEnergyKwh(vm.system.batteryEnergyKwh) } : null,
        hasNumber(vm.system.batteryEnergyKwh)
          ? {
            label: vm.system.energyEstimate ? "Расчётная автономность" : "Автономность объекта",
            value: vm.system.runtimeHours > 0 ? `около ${fmt(vm.system.runtimeHours, 1)} ч` : "Рассчитывается индивидуально",
            caption: vm.system.energyEstimate
              ? "предварительная энергетическая оценка"
              : vm.system.dailyRuntimeKwh
              ? `при потреблении ${fmt(vm.system.dailyRuntimeKwh, 2)} кВт·ч/сутки`
              : `при средней нагрузке ${fmt(vm.system.runtimeReferenceLoadW / 1000, 3)} кВт`,
          }
          : null,
      ]
      : [
      { label: "Мощность панелей", value: requiredMetricValue(vm.system.pvPowerKw, (value) => formatPowerKw(value, "кВтп")) },
      { label: "Мощность инвертора", value: requiredMetricValue(vm.system.inverterPowerKw, formatPowerKw) },
      hasNumber(vm.system.batteryEnergyKwh) ? { label: "Ёмкость АКБ", value: formatEnergyKwh(vm.system.batteryEnergyKwh) } : null,
      { label: "Годовая генерация", value: requiredMetricValue(vm.system.annualGenerationKwh, (value) => formatEnergyKwh(value, "кВт·ч/год")) },
      { label: "Покрытие потребления", value: requiredMetricValue(vm.system.coveragePercent, formatPercent) },
      hasNumber(vm.system.batteryEnergyKwh)
        ? {
          label: vm.system.energyEstimate ? "Расчётная автономность" : "Резерв критичных нагрузок",
          value: vm.system.runtimeHours > 0 ? `до ${fmt(vm.system.runtimeHours, 1)} ч` : "Рассчитывается индивидуально",
          caption: vm.system.runtimeHours > 0 ? `при средней нагрузке ${fmt(vm.system.runtimeReferenceLoadW)} Вт` : "",
        }
        : { label: "Средняя выработка в день", value: requiredMetricValue(vm.system.averageDailyGenerationKwh, (value) => formatEnergyKwh(value, "кВт·ч/день")) },
    ];
    const visibleMetrics = metrics.filter(Boolean);
    return `<div class="coverKpiGrid">${visibleMetrics.map(KeyMetricCard).join("")}</div>`;
  }

  function TotalPriceBlock(vm) {
    const delivery = vm.pricing.deliveryIncluded
      ? `<div>Доставка включена в предварительный расчёт.</div>`
      : "";
    return `<div class="coverPriceBlock">
      <span>Стоимость проекта под ключ</span>
      <strong>${vm.pricing.incomplete ? "По запросу" : formatCurrencyRub(vm.pricing.total) || "уточняется после расчёта"}</strong>
      <p>Оборудование, материалы, монтаж и пусконаладка.</p>
      <p>Предложение действительно до: ${vm.proposal.validityDate ? formatDateRu(vm.proposal.validityDate) : "уточняется"}.</p>
      ${delivery}
    </div>`;
  }

  function CommercialCoverFooter(vm) {
    const contactBlock = vm.company.showContacts
      ? `<div>
        <strong>${escapeHtml(vm.company.phone || "")}</strong>
        ${vm.company.website ? `<span>${escapeHtml(vm.company.website)}</span>` : ""}
      </div>`
      : "<div></div>";
    return `<div class="commercialCoverFooter">
      <div>${escapeHtml(vm.note ?? "Финальная стоимость подтверждается после осмотра объекта.")}</div>
      ${contactBlock}
      <div class="coverPageNumber">1</div>
    </div>`;
  }

  function ProjectCoverImage(vm) {
    return vm.projectCoverImage
      ? `<div class="projectCoverImage"><img src="${escapeHtml(vm.projectCoverImage)}" alt="Объект проекта"></div>`
      : "";
  }

  function coverMarkup(state, generatedAt) {
    const vm = buildCommercialCoverViewModel(state, generatedAt);
    const coverStyle = vm.projectCoverImage ? ` style="--cover-bg: url('${escapeHtml(vm.projectCoverImage)}')"` : "";
    return `<div class="commercialCover"${coverStyle}>
      ${CommercialCoverHeader(vm)}
      ${ProjectIdentity(vm)}
      ${ProjectCoverImage(vm)}
      ${SystemSummary(vm)}
      ${KeyMetricGrid(vm)}
      ${TotalPriceBlock(vm)}
      ${CommercialCoverFooter(vm)}
    </div>`;
  }

  function systemSummaryMarkup(state) {
    if (state?.systemType === "backup") {
      const normalRuntime = state.backupRuntime?.scenarioMap?.normal?.runtimeText || "рассчитывается индивидуально";
      const economyRuntime = state.backupRuntime?.scenarioMap?.economy?.runtimeText || "";
      const rows = [
        ["Тип системы", "Резервная система электроснабжения"],
        ["Инвертор", `${equipmentName(state.selectedInverter)} · ${fmt(inverterPowerKw(state), 1)} кВт`],
        hasBatteryReserve(state) ? ["АКБ", `${equipmentName(state.selectedBattery)} · ${state.batteryQuantity} шт. · ${fmt(batteryEnergyKwh(state), 1)} кВт·ч`] : null,
        ["Автономность дома", normalRuntime],
        economyRuntime ? ["Экономичный режим", economyRuntime] : null,
      ].filter(Boolean);
      return `<h2>Краткое описание системы</h2>${reportTableHtml(["Показатель", "Значение"], rows, [])}`;
    }
    const rows = [
      ["Мощность станции", `${fmt(state.standard.kwp, 2)} кВтп`],
      ["Солнечные панели", `${equipmentName(state.selectedPanel)} · ${state.panelQuantity} шт.`],
      ["Инвертор", `${equipmentName(state.selectedInverter)} · ${fmt(inverterPowerKw(state), 1)} кВт`],
      hasBatteryReserve(state) ? ["АКБ", `${equipmentName(state.selectedBattery)} · ${state.batteryQuantity} шт. · ${fmt(batteryEnergyKwh(state), 1)} кВт·ч`] : null,
      ["Годовая генерация", `${fmt(state.standard.annual)} кВт·ч/год`],
      ["Покрытие потребления", `${fmt(annualCoveragePct(state))} %`],
      hasBatteryReserve(state) ? ["Резерв критичных нагрузок", `${fmt(batteryRuntimeHours(state, state?.backupLoadPlan?.effectiveAverageLoadW), 1)} ч при средней нагрузке ${fmt(num(state?.backupLoadPlan?.effectiveAverageLoadW, reportSettings.runtimeReferenceLoadW))} Вт`] : null,
    ].filter(Boolean);
    return `<h2>Краткое описание системы</h2>${reportTableHtml(["Показатель", "Значение"], rows, [])}`;
  }

  function customerBenefitsMarkup(state) {
    const isBackup = state?.systemType === "backup";
    const hasReserve = hasBatteryReserve(state) && (isHybridSystem(state) || isBackup);
    const benefits = isBackup
      ? [
        ["Защита при отключениях", "Система хорошо подходит для объектов с частыми аварийными и веерными отключениями электросети."],
        ["Быстрое переключение", "При пропадании сети инвертор автоматически переводит критичные нагрузки на резервное питание практически мгновенно."],
        ["Работа от АКБ", "Аккумуляторный резерв поддерживает холодильник, котёл, свет, связь, роутер и другие важные нагрузки."],
        ["Можно добавить солнечные панели", "При необходимости резервную систему можно расширить солнечными панелями для подзаряда АКБ и снижения зависимости от внешней сети."],
      ]
      : hasReserve
      ? [
        ["Автономность", "АКБ поддерживает критичные нагрузки при отключении сети."],
        ["Независимость от отключений", "Гибридный инвертор переключает питание объекта на резервную часть системы."],
        ["Веерные отключения", "Система помогает переживать плановые и аварийные отключения без полной остановки объекта."],
        ["Подзаряд от солнца", "Днем солнечные панели восстанавливают заряд АКБ и питают часть нагрузки."],
      ]
      : [
        ["Солнечная генерация", "Панели вырабатывают электроэнергию в светлое время суток."],
        ["Снижение сетевого потребления", "Часть дневной нагрузки закрывается собственной генерацией."],
        ["Масштабируемость", "Состав системы можно уточнять после обследования объекта."],
        ["Готовность к модернизации", "Резервное питание можно добавить отдельным гибридным решением с АКБ."],
      ];
    if (!isBackup && state?.benefitOptions?.includeDayNightBenefit !== false) {
      benefits.push([
        "Выгодный тариф день/ночь",
        "Днём солнечные панели покрывают потребление объекта в период более высокой стоимости электроэнергии. Ночью электромобиль, аккумуляторы и управляемые нагрузки можно заряжать по более низкому тарифу.",
      ]);
    }
    if (!isBackup && state?.selectedInverter?.supports_grid_export !== "false" && state?.benefitOptions?.includeMicrogenerationBenefit && state?.benefitOptions?.hasBidirectionalMetering && state?.benefitOptions?.hasMicrogenerationConnection) {
      benefits.push([
        "Продажа излишков",
        "После оформления объекта микрогенерации неиспользованная солнечная энергия может передаваться во внешнюю сеть. При дифференцированном учёте дневные излишки могут оплачиваться выгоднее, чем при одноставочном тарифе.",
      ]);
    }
    const cards = benefits.map(([title, text]) => `<article class="customerBenefitCard"><h3>${escapeHtml(title)}</h3><p>${escapeHtml(text)}</p></article>`).join("");
    return `<h2>Что получает клиент</h2><div class="customerBenefitsGrid">${cards}</div>`;
  }

  function generationAutonomyMarkup(state, chartImage) {
    const averageDailyGeneration = averageDailyGenerationKwh(state);
    const rows = [
      ["Годовая генерация", `${fmt(state.standard.annual)} кВт·ч/год`],
      ["Средняя выработка в день", averageDailyGeneration > 0 ? `${fmt(averageDailyGeneration, 1)} кВт·ч/день` : "Не рассчитано"],
      ["Зимняя генерация", `${fmt(state.winter.generation)} кВт·ч за декабрь-февраль`],
      ["Покрытие потребления", `${fmt(annualCoveragePct(state))} %`],
      hasBatteryReserve(state) ? ["Номинальная емкость АКБ", `${fmt(batteryEnergyKwh(state), 1)} кВт·ч`] : null,
      hasBatteryReserve(state) ? ["Ориентировочно полезная емкость АКБ", `${fmt(usefulBatteryEnergyKwh(state), 1)} кВт·ч`] : null,
      hasBatteryReserve(state) ? ["Резерв при выбранной нагрузке", `${fmt(batteryRuntimeHours(state, state?.backupLoadPlan?.effectiveAverageLoadW), 1)} ч при ${fmt(num(state?.backupLoadPlan?.effectiveAverageLoadW, reportSettings.runtimeReferenceLoadW))} Вт`] : null,
    ].filter(Boolean);
    return `<h2>Генерация и автономность</h2>
      <div class="generationChartGrid reportGenerationChartGrid">
        <img class="reportChart" src="${chartImage}" alt="График выработки">
        ${generationSurplusSummaryMarkup(state.surplus)}
      </div>
      ${tariffEfficiencyMarkup(state)}
      ${reportTableHtml(["Показатель", "Значение"], rows, [])}
      <p class="reportNote">Фактическая выработка зависит от погоды, затенения, температуры, ориентации скатов, состояния оборудования и профиля потребления объекта.</p>`;
  }

  function generationEconomicsMarkup(state, chartImage) {
    return generationAutonomyMarkup(state, chartImage);
  }

  function commercialEquipmentPhotoMarkup(box, image, caption) {
    if (!box || box.hidden || !image?.getAttribute("src")) return "";
    const captionText = String(caption?.textContent || image.alt || "").replace(/\s*·?\s*источник фото\s*/i, "").trim();
    return `<figure class="equipmentPhoto">
      <img src="${escapeHtml(image.getAttribute("src"))}" alt="${escapeHtml(image.alt || captionText)}">
      ${captionText ? `<figcaption>${escapeHtml(captionText)}</figcaption>` : ""}
    </figure>`;
  }

  function commercialEquipmentCardsMarkup(state) {
    const showPanelCard = state?.systemType !== "backup" && num(state?.panelQuantity) > 0;
    const card = (title, photoMarkup, rows) => `<article class="commercialEquipmentCard">
      <div class="commercialEquipmentPhoto">${photoMarkup || `<div class="commercialEquipmentPhotoEmpty">Фото не добавлено</div>`}</div>
      <div class="commercialEquipmentInfo">
        <h3>${escapeHtml(title)}</h3>
        <dl>
          ${rows.map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`).join("")}
        </dl>
      </div>
    </article>`;
    const cards = [
      showPanelCard ? card("Солнечные панели", commercialEquipmentPhotoMarkup(els.panelPhotoBox, els.panelPhoto, els.panelPhotoCaption), [
        ["Модель", equipmentName(state.selectedPanel)],
        ["Количество", `${state.panelQuantity} шт.`],
        ["Мощность одной панели", `${fmt(num(state.selectedPanel.power_stc_w))} Вт`],
        ["Суммарная мощность", `${fmt(state.standard.kwp, 2)} кВтп`],
      ]) : "",
      card("Инвертор", commercialEquipmentPhotoMarkup(els.inverterPhotoBox, els.inverterPhoto, els.inverterPhotoCaption), [
        ["Модель", equipmentName(state.selectedInverter)],
        ["Тип", stationType(state.selectedInverter) === "hybrid" ? "Гибридный" : stationType(state.selectedInverter) === "grid" ? "Сетевой" : "уточняется"],
        ["Номинальная мощность", `${fmt(inverterPowerKw(state), 1)} кВт`],
        ...(state.selectedInverter.description ? [["Описание", state.selectedInverter.description]] : []),
      ]),
      num(state.batteryQuantity) > 0 ? card("Аккумуляторная батарея", commercialEquipmentPhotoMarkup(els.batteryPhotoBox, els.batteryPhoto, els.batteryPhotoCaption), [
        ["Модель", equipmentName(state.selectedBattery)],
        ["Количество", `${state.batteryQuantity} шт.`],
        ["Общая ёмкость", `${fmt(batteryEnergyKwh(state), 1)} кВт·ч`],
        ...(state.selectedBattery.weight_kg ? [["Масса одной АКБ", `${fmt(num(state.selectedBattery.weight_kg), 1)} кг`]] : []),
        ...(state.selectedBattery.dimensions_label || state.selectedBattery.dimensions_mm
          ? [["Габариты одной АКБ", state.selectedBattery.dimensions_label || state.selectedBattery.dimensions_mm]] : []),
        ...(state.selectedBattery.description ? [["Описание", state.selectedBattery.description]] : []),
      ]) : "",
    ].filter(Boolean).join("");
    return `<h2>Состав оборудования</h2>
      <div class="commercialEquipmentList">${cards}</div>`;
  }

  function priceSummaryMarkup(state) {
    const material = estimateSectionTotal(state, "Материал");
    const delivery = estimateSectionTotal(state, "Доставка и разгрузка");
    const work = estimateSectionTotal(state, "Работа");
    const rows = [
      ["Оборудование и материалы", money(material)],
      ["Монтаж и пусконаладка", money(work)],
      ["Доставка", money(delivery)],
      ["Итоговая стоимость под ключ", batteryPricePending(state) ? "По запросу: не указана стоимость аккумуляторного шкафа" : money(material + work + delivery)],
    ];
    return `<h2>Стоимость проекта</h2>
      ${reportTableHtml(["Раздел", "Стоимость"], rows, [1])}
      <h3>Подробная смета</h3>
      ${estimateReportTableFromRows(state.estimate)}`;
  }

  function backupLoadPlanReportMarkup(state) {
    const plan = state?.backupLoadPlan;
    if (!reportEnabled("backupAppliances") || plan?.source !== "appliances" || !plan?.enabledRows?.length) return "";
    const rows = plan.enabledRows.map((row) => [
      row.name,
      row.watts > 0 ? `${fmt(row.watts, 0)} Вт` : "-",
      `${fmt(row.quantity, 0)} шт.`,
      row.hoursPerDay > 0 ? `${fmt(row.hoursPerDay, 2)} ч` : "-",
      row.energyPerCycleKwh > 0 ? `${fmt(row.energyPerCycleKwh, 3)} кВт·ч` : "-",
      row.cyclesPerDay > 0 ? `${fmt(row.cyclesPerDay, 0)}` : "-",
      `${fmt(row.dailyKwh, 2)} кВт·ч`,
      `${fmt(row.averageLoadW, 0)} Вт`,
    ]);
    const summaryRows = [
      ["Источник расчёта нагрузки", "по выбранным электроприборам"],
      ["Суточное потребление выбранных приборов", `${fmt(plan.dailyKwh, 2)} кВт·ч/сутки`],
      ["Средняя нагрузка по приборам", `${fmt(plan.averageLoadW, 0)} Вт`],
      ["Нагрузка, принятая в расчёт автономности", `${fmt(plan.effectiveAverageLoadW, 0)} Вт`],
    ];
    return `<h3>Расчёт резервных электроприборов</h3>
      ${reportTableHtml(["Параметр", "Значение"], summaryRows, [])}
      ${reportTableHtml(["Прибор", "Мощность", "Кол-во", "Время", "кВт·ч/цикл", "Циклов/л", "Энергия/сутки", "Средняя нагрузка"], rows, [])}
      <p class="reportNote">Для чайника значение кВт·ч/цикл считается как энергия на нагрев 1 литра воды. Для откатных ворот цикл означает одно открытие/закрытие.</p>`;
  }

  function backupRuntimeAdviceMarkup() {
    if (!reportEnabled("backupAdvice")) return "";
    return `<h3>Как увеличить время работы</h3>
      <p>Оставить только критичные нагрузки объекта, отключить необязательное энергоёмкое оборудование и распределить его работу во времени. Контролировать заряд АКБ; при длительных отключениях использовать подзарядку только от совместимого источника.</p>`;
  }

  function storageEnergyReportMarkup(state) {
    const sizing = state.storageSizing;
    const value = (number, unit) => number === null ? "Не определено" : `${fmt(number, 1)} ${unit}`;
    const rows = [
      ["АКБ", equipmentName(state.selectedBattery)],
      ["Количество по смете", `${sizing.quantity} шт.`],
      ["Номинальная энергия системы", value(sizing.nominalEnergyKwh, "кВт·ч")],
      ["Расчётно доступная энергия AC", value(sizing.usableEnergyKwh, "кВт·ч")],
      ["Средняя нагрузка объекта", value(sizing.loadKw, "кВт")],
      ["Собственное потребление системы", value(sizing.auxiliaryPowerKw, "кВт")],
      ["Требуемое время работы", value(sizing.targetHours, "ч")],
      ["Расчётная автономность", value(sizing.runtimeHours, "ч")],
      ["Требуемая номинальная ёмкость", value(sizing.requiredNominalEnergyKwh, "кВт·ч")],
      ["Количество шкафов по энергии", sizing.requiredQuantity === null ? "Не определено" : `${sizing.requiredQuantity} шт.`],
    ];
    const loadRows = sizing.loadRows.map((row) => [
      value(row.loadKw, "кВт"),
      row.runtimeHours === null ? row.powerExceeded ? "Превышена мощность инвертора" : "Не определено" : value(row.runtimeHours, "ч"),
    ]);
    const body = [
      reportEnabled("backupSummary") ? reportTableHtml(["Показатель", "Значение"], rows) : "",
      reportEnabled("backupScenarios") ? `<h3>Время работы при разных нагрузках</h3>${reportTableHtml(["Средняя нагрузка", "Расчётная автономность"], loadRows)}` : "",
      backupLoadPlanReportMarkup(state),
      backupRuntimeAdviceMarkup(),
    ].filter(Boolean).join("");
    if (!body) return "";
    return `<h2>Энергетическая оценка автономности АКБ</h2>
      <p>Предварительный расчёт по энергии. Он не подтверждает электрическую совместимость оборудования или допустимую мощность аккумуляторного шкафа.</p>
      ${body}
      <p class="reportNote">${escapeHtml(storageEnergyAssumptionText(sizing))}</p>
      <p>Количество рассчитано только по энергии. Возможность совместной работы шкафов требует подтверждения производителя.</p>
      ${sizing.messages.map((message) => `<p>${escapeHtml(message)}</p>`).join("")}`;
  }

  function batteryRuntimeMarkup(state) {
    if (state?.storageSizing && num(state.batteryQuantity) > 0) return storageEnergyReportMarkup(state);
    if (!hasBatteryReserve(state)) return "";
    const runtime = state.backupRuntime || calculateBackupRuntimeForEquipment(state);
    const estimate = backupRuntimeEstimate(state);
    const scenarioRows = (runtime.scenarios || []).map((scenario) => [
      scenario.title,
      scenario.dailyText,
      scenario.averageLoadText,
      scenario.runtimeText,
    ]);
    const comparisonData = batteryComparisonForLoad(state);
    const comparison = reportEnabled("backupComparison") && comparisonData.rows.length
      ? `<h3>Сравнение вариантов аккумуляторной системы</h3>
        ${reportTableHtml(comparisonData.headers, comparisonData.rows, [])}`
      : "";
    const summary = reportEnabled("backupSummary")
      ? `<h3>${state.backupLoadPlan?.dailySizing ? "Расчёт по суточному потреблению" : "Расчёт по выбранной нагрузке объекта"}</h3>
        ${reportTableHtml(["Показатель", "Значение"], backupRuntimeSummaryRows(state), [])}
        ${estimate.warning ? `<p>${escapeHtml(estimate.warning)}</p>` : ""}
        <p>Время работы = расчётно доступная энергия АКБ ÷ средняя нагрузка объекта. Расчёт выполнен от полностью заряженной АКБ без подзарядки от сети, солнечных панелей или генератора.</p>` : "";
    const scenarios = reportEnabled("backupScenarios") && scenarioRows.length
      ? `<h3>Типовые режимы нагрузки</h3>${reportTableHtml(["Режим работы", "Суточное потребление", "Средняя нагрузка", "Ориентировочная автономность"], scenarioRows, [])}` : "";
    const body = [summary, scenarios, backupLoadPlanReportMarkup(state), comparison, backupRuntimeAdviceMarkup()].filter(Boolean).join("");
    if (!body) return "";
    return `<h2>На сколько хватит аккумуляторной системы</h2>
      ${body}
      <p class="reportNote">Предварительная энергетическая оценка. Фактическое время зависит от текущего заряда, температуры, состояния АКБ и изменения нагрузки. Пусковые токи оборудования и мощность по каждой фазе проверяются отдельно.</p>`;
  }


  function generatorChargingReportMarkup(state) {
    const result = state?.generatorCharging;
    if (result?.blocked && state.storageSizing?.eligible) return `<h2>Подзарядка аккумуляторного шкафа</h2><p>Для расчёта заряда необходимо подтвердить напряжение, токи и протокол BMS. Энергетическая оценка автономности приведена отдельно и не подтверждает возможность подключения.</p>`;
    if (result?.blocked) return `<h2>Проверка аккумуляторной системы</h2><p>Параметры и совместимость требуют подтверждения. Расчёт автономности и подзарядки недоступен.</p>`;
    if (!result?.visible) return "";
    const rows = [
      ["Тип генератора", result.input.generatorType === "inverter" ? "инверторный" : "синхронный"],
      ["Номинальная мощность генератора", `${fmt(result.input.generatorRatedPowerKw, 1)} кВт`],
      ["Рекомендуемая длительная мощность", `${fmt(result.generatorRecommendedContinuousPowerKw, 1)} кВт`],
      ["Ток заряда АКБ", `${fmt(result.allowedChargeCurrentA, 0)} А`],
      ["Мощность на заряд АКБ", `${fmt(result.generatorChargingPowerKw, 2)} кВт от генератора`],
      ["Средняя нагрузка объекта", `${fmt(result.houseAverageLoadKw, 2)} кВт`],
      ["Свободный резерв генератора", `${fmt(result.generatorAvailableReserveKw, 2)} кВт`],
      ["SOC старт / цель", `${fmt(result.input.batteryCurrentSocPercent)}% / ${fmt(result.input.batteryTargetSocPercent)}%`],
      ["Ориентировочное время заряда", result.estimatedChargingTimeText],
      ["Подбор генератора", `минимум ${fmt(result.minimumGeneratorRatedPowerKw, 1)} кВт, ближайший стандарт ${fmt(result.recommendedGeneratorRatedPowerKw, 1)} кВт`],
      ["Статус", result.status],
    ];
    const autoText = result.autoStart?.enabled
      ? "SOC ниже порога -> команда инвертора -> запуск генератора -> питание дома и заряд АКБ -> достижение целевого SOC -> остановка генератора"
      : "Автозапуск не включён в расчёт. Возможность ручного или автоматического запуска уточняется по выбранному генератору и инвертору.";
    return `<h2>Подзарядка АКБ от генератора</h2>
      <p>Генератор -> инвертор -> питание объекта -> заряд АКБ</p>
      ${reportTableHtml(["Параметр", "Значение"], rows, [])}
      <p>${escapeHtml(autoText)}</p>`;
  }

  function generatorChargingEngineeringMarkup(state) {
    const result = state?.generatorCharging;
    if (result?.blocked) return `<h2>Проверка аккумуляторной системы</h2>${result.messages.map((message) => `<p>${escapeHtml(message)}</p>`).join("")}`;
    if (!result?.visible) return "";
    const formulaRows = [
      ["Допустимый ток", "min(ток пользователя, лимит инвертора, лимит BMS/АКБ)"],
      ["DC-мощность заряда", "напряжение заряда АКБ × допустимый ток / 1000"],
      ["Мощность от генератора", "DC-мощность заряда / КПД зарядного тракта"],
      ["Требуемая мощность", "заряд АКБ + средняя нагрузка дома + плановый резерв"],
      ["Время заряда", "ёмкость АКБ × (SOC цель - SOC сейчас) / DC-мощность × поправка профиля"],
    ];
    const detailRows = [
      ["Статус", result.status],
      ["Сообщения", [...(result.messages || []), ...(result.autoStart?.messages || [])].map(escapeHtml).join("<br>") || "PASS"],
      ["Разрешённый ток заряда", `${fmt(result.allowedChargeCurrentA, 0)} А`],
      ["DC-мощность заряда", `${fmt(result.dcChargingPowerKw, 2)} кВт`],
      ["Мощность заряда от генератора", `${fmt(result.generatorChargingPowerKw, 2)} кВт`],
      ["Длительная мощность генератора", `${fmt(result.generatorRecommendedContinuousPowerKw, 2)} кВт`],
      ["Требуется с резервом", `${fmt(result.generatorTotalRequiredPowerKw, 2)} кВт`],
      ["Резерв после плановой нагрузки", `${fmt(result.generatorReserveAfterPlannedMarginKw, 2)} кВт`],
      ["Загрузка генератора", `${fmt(result.generatorLoadPercent, 0)} %`],
      ["Энергия до заряда", `${fmt(result.energyToChargeKwh, 1)} кВт·ч`],
      ["Время заряда", result.estimatedChargingTimeText],
    ];
    const comparisonRows = (result.comparisonRows || []).map((row) => [
      `${fmt(row.allowedChargeCurrentA, 0)} А`,
      `${fmt(row.generatorChargingPowerKw, 2)} кВт`,
      `${fmt(row.generatorTotalRequiredPowerKw, 2)} кВт`,
      `${fmt(row.generatorLoadPercent, 0)} %`,
      `${fmt(row.generatorAvailableReserveKw, 2)} кВт`,
      row.estimatedChargingTimeText,
      row.status,
    ]);
    return `<h2>Расчёт подзарядки АКБ от генератора</h2>
      ${reportTableHtml(["Формула", "Описание"], formulaRows, [])}
      ${reportTableHtml(["Параметр", "Значение"], detailRows, [])}
      <h3>Сравнение токов заряда</h3>
      ${reportTableHtml(["Ток", "Заряд от генератора", "Всего нагрузка", "Загрузка", "Свободный резерв", "Время", "Статус"], comparisonRows, [])}`;
  }  function winterRecommendationMarkup(state) {
    const recommendation = buildGeneratorRecommendation(state);
    if (!recommendation.enabled) return "";
    const rows = [
      ["Минимальная мощность генератора", `${fmt(recommendation.minimumPowerKw, 1)} кВт`],
      ["Предпочтительный диапазон", `${fmt(recommendation.preferredPowerRangeKw[0], 1)}-${fmt(recommendation.preferredPowerRangeKw[1], 1)} кВт`],
      ["Статус совместимости", recommendation.compatibilityStatus],
      ["Рекомендация", recommendation.text],
    ];
    return `<h2>Рекомендация для зимнего периода</h2>${reportTableHtml(["Параметр", "Значение"], rows, [])}`;
  }

  function termsWarrantyMarkup(state) {
    const cfg = reportConfig();
    const rows = [
      ["Срок поставки", cfg.deliveryTime],
      ["Срок монтажа", cfg.installationTime],
      ["Условия оплаты", cfg.paymentTerms],
      ["Гарантия на оборудование", cfg.equipmentWarranty],
      ["Гарантия на монтаж", cfg.installationWarranty],
      ["Включенные работы", cfg.includedWorks],
      ["Не включено", cfg.excludedWorks],
      ["Срок действия КП", cfg.proposalValidity],
      ["Осмотр объекта", cfg.surveyRequired],
    ];
    const printedRows = rows.filter(([, value]) => String(value ?? "").trim())
      .map(([label, value]) => [escapeHtml(label), escapeHtml(value).replace(/\r?\n/g, "<br>")]);
    return `<h2>Условия и гарантии</h2>${reportTableHtml(["Условие", "Описание"], printedRows, [])}`;
  }

  function completedProjectsPhotosMarkup() {
    return completedProjectPhotos.map(([file, description]) => `<figure>
      <img src="${escapeHtml(projectAsset(`assets/completed-projects/${file}`))}" alt="${escapeHtml(description)}" width="960" height="1280">
    </figure>`).join("");
  }

  function completedProjectsMarkup() {
    return `<h2>Примеры выполненных работ</h2><div class="completedProjectsGallery">${completedProjectsPhotosMarkup()}</div>`;
  }

  function contactsMarkup() {
    const cfg = reportConfig();
    if (cfg.printCompanyContacts === false) return "";
    const rows = [
      ["Компания", cfg.companyName],
      ["Контактное лицо", cfg.contactPerson],
      ["Телефон", cfg.phone],
      ["Сайт", cfg.website],
      ["Онлайн-магазин", cfg.shopUrl],
      ["Мессенджер", cfg.messenger],
      ["Следующий шаг", cfg.nextStepText],
    ];
    const qrCards = [
      ["Telegram", cfg.telegramUrl, cfg.telegramQr],
      ["MAX", cfg.maxUrl, cfg.maxQr],
    ].map(([label, url, image]) => `<article class="contactQrCard">
      <div class="contactQrImage"><img src="${escapeHtml(image)}" alt="QR ${escapeHtml(label)}"></div>
      <div>
        <strong>${escapeHtml(label)}</strong>
        <a href="${escapeHtml(url)}">${escapeHtml(url)}</a>
      </div>
    </article>`).join("");
    return `<h2>Контакты</h2>${reportTableHtml(["Поле", "Значение"], rows, [])}
      <div class="contactQrGrid">${qrCards}</div>`;
  }

  function engineeringCoverMarkup(state, now) {
    const rows = [
      ["Дата формирования", now],
      ["Статус проверки", state.validationStatus],
      ["Панель", equipmentName(state.selectedPanel)],
      ["Инвертор", equipmentName(state.selectedInverter)],
      ["АКБ", `${equipmentName(state.selectedBattery)} × ${state.batteryQuantity}`],
      ["Стринги", `${state.stringConfiguration.stringCount} шт.`],
    ];
    return `<h1>Инженерное приложение</h1>${reportTableHtml(["Параметр", "Значение"], rows, [])}`;
  }

  function compatibilityChecksMarkup(state) {
    const rows = [
      ["Статус", state.validationStatus],
      ["Сообщения", state.validationMessages.length ? state.validationMessages.map(escapeHtml).join("<br>") : "PASS"],
      ["Панель", equipmentName(state.selectedPanel)],
      ["Инвертор", equipmentName(state.selectedInverter)],
      ["АКБ", equipmentName(state.selectedBattery)],
    ];
    return `<h2>Проверки совместимости</h2>${reportTableHtml(["Проверка", "Результат"], rows, [])}
      <div class="reportRecommendations">${els.recommendationsList.innerHTML}</div>`;
  }

  function stringCalculationMarkup(state) {
    const voltage = maxPanelsPerString(state.selectedPanel, state.selectedInverter);
    const assignmentRows = state.stringConfiguration.mpptAssignment.map((item) => [
      `S${item.stringId}`,
      `${item.panels} пан.`,
      item.pvInput,
      `MPPT ${item.mppt}`,
    ]);
    const formulaRows = [
      ["Voc cold", "Voc(STC) × 1,12 × panelsPerString ≤ max PV voltage"],
      ["Vmp work", "Vmp(STC) × panelsPerString должен быть в диапазоне MPPT"],
      ["Текущий максимум", voltage.message || "Нет подтвержденных данных"],
    ];
    return `<h2>Расчет стрингов</h2>
      ${reportTableHtml(["Формула", "Проверка"], formulaRows, [])}
      ${reportTableHtml(["Стринг", "Панелей", "PV-вход", "MPPT"], assignmentRows, [])}`;
  }

  function mpptCalculationMarkup(state) {
    const inputLimit = mpptInputCapacity(state.selectedPanel, state.selectedInverter);
    const rows = [
      ["Количество MPPT", specValue(state.selectedInverter.mppt_count, "")],
      ["Входы/стринги на MPPT", state.selectedInverter.strings_per_mppt || "Нет подтвержденных данных"],
      ["Доступные PV-входы с учётом тока", inputLimit.usableInputs.map((item) => item.label).join(", ") || "Нет подходящих входов"],
      ["Imp проверка", "Imp панели × число параллельных стрингов ≤ max input current MPPT"],
      ["Isc проверка", "Isc панели × число параллельных стрингов ≤ max short-circuit current MPPT"],
      ["Статус", inputLimit.status],
      ["Комментарий", inputLimit.message],
    ];
    return `<h2>Расчёт MPPT</h2>${reportTableHtml(["Параметр", "Значение"], rows, [])}`;
  }

  function technicalNotesMarkup(state) {
    const rows = [
      ["Системные допущения", "Расчет является инженерной моделью и требует сверки объекта, кровли, кабельных трасс и актуальных datasheet."],
      ["Деградация", "Для черновой оценки используется первый год около 1%, далее около 0,5% в год; точные значения берутся из гарантии панели."],
      ["Внутренние предупреждения", state.validationMessages.length ? state.validationMessages.map(escapeHtml).join("<br>") : "Нет"],
      ["Статус данных", [publicDataStatus(state.selectedPanel), publicDataStatus(state.selectedInverter), publicDataStatus(state.selectedBattery)].join(" / ")],
    ];
    return `<h2>Технические примечания</h2>${reportTableHtml(["Раздел", "Описание"], rows, [])}`;
  }

  function reportSectionMarkup(key, state, context) {
    const { chartImage, roofLayoutSections, now, generatedAt } = context;
    const sections = {
      cover: () => coverMarkup(state, generatedAt),
      customerBenefits: () => customerBenefitsMarkup(state),
      systemSummary: () => systemSummaryMarkup(state),
      generationAutonomy: () => generationAutonomyMarkup(state, chartImage),
      generationEconomics: () => generationEconomicsMarkup(state, chartImage),
      roofLayout: () => `<h2>Раскладка панелей</h2>${roofLayoutSections}`,
      equipmentCards: () => commercialEquipmentCardsMarkup(state),
      priceSummary: () => priceSummaryMarkup(state),
      batteryRuntime: () => batteryRuntimeMarkup(state),
      generatorCharging: () => generatorChargingReportMarkup(state),
      winterRecommendation: () => winterRecommendationMarkup(state),
      termsWarranty: () => termsWarrantyMarkup(state),
      contacts: () => contactsMarkup(),
      completedProjects: () => completedProjectsMarkup(),
      engineeringCover: () => engineeringCoverMarkup(state, now),
      inputData: () => reportInputsMarkup(state),
      compatibilityChecks: () => compatibilityChecksMarkup(state),
      stringCalculation: () => stringCalculationMarkup(state),
      mpptCalculation: () => mpptCalculationMarkup(state),
      generatorChargingEngineering: () => reportEnabled("generatorCharging") ? generatorChargingEngineeringMarkup(state) : "",
      panelDatasheet: () => `<h2>Datasheet панели</h2>${reportPanelPhotoMarkup()}${state ? reportSpecsTableHtml(state.panelSpecs) : els.panelSpecsTable.outerHTML}`,
      inverterDatasheet: () => `<h2>Datasheet инвертора</h2>${reportInverterPhotoMarkup()}${state ? reportSpecsTableHtml(state.inverterSpecs) : els.inverterSpecsTable.outerHTML}`,
      batteryDatasheet: () => `<h2>Datasheet АКБ</h2>${reportBatteryPhotoMarkup()}${reportSpecsTableHtml(buildBatterySpecs(state.selectedBattery))}`,
      technicalNotes: () => technicalNotesMarkup(state),
      faq: () => reportAppendixMarkup(),
    };
    if (!sections[key]) return "";
    const markup = sections[key]();
    return markup ? reportSection(key, markup) : "";
  }

  function reportOrderForState(order, state) {
    if (state?.systemType !== "backup") return order;
    const solarOnlySections = new Set([
      "generationAutonomy",
      "generationEconomics",
      "roofLayout",
      "winterRecommendation",
      "stringCalculation",
      "mpptCalculation",
      "panelDatasheet",
    ]);
    return order.filter((key) => !solarOnlySections.has(key));
  }

  function buildReportByMode(mode, state, context) {
    const normalized = normalizeReportMode(mode);
    const engineeringOrder = reportSettings.includeEducationalAppendix
      ? reportModeOrders.engineering
      : reportModeOrders.engineering.filter((key) => key !== "faq");
    if (normalized === "full") {
      return [
        ...reportOrderForState(reportModeOrders.commercial, state).filter((key) => key !== "completedProjects"),
        "engineeringCover",
        ...reportOrderForState(engineeringOrder, state).filter((key) => key !== "engineeringCover"),
        "completedProjects",
      ].map((key) => reportSectionMarkup(key, state, context)).join("");
    }
    const order = reportOrderForState(normalized === "engineering" ? engineeringOrder : reportModeOrders[normalized], state);
    return order.map((key) => reportSectionMarkup(key, state, context)).join("");
  }

  function reportMarkup(mode = "full") {
    const state = currentProjectState;
    const chartImage = els.chart.toDataURL("image/png");
    const roofLayoutSections = roofLayoutReportSections({ commercial: true });
    const now = new Date().toLocaleString("ru-RU");
    const estimateReportTable = state ? estimateReportTableFromRows(state.estimate) : tableForReport(els.estimateTable);
    const reportNote = state?.validationStatus === "ERROR"
      ? "Черновой инженерный отчет. Конфигурация требует корректировки; генерация окончательного коммерческого предложения заблокирована до устранения ошибок."
      : "Черновой расчет. Перед коммерческим предложением сверить datasheet, объект, тарифы и нормы.";
    return `<div class="reportSheet">
  <h1>Line-Energy Solar Designer</h1>
  <div class="reportMeta">Отчет сформирован: ${now}</div>
  ${reportSection("summary", reportSummaryMarkup(state))}
  ${reportSection("chart", `<h2>График выработки</h2><img class="reportChart" src="${chartImage}" alt="График выработки">`)}
  ${reportSection("economics", `<h2>Экономическое обоснование</h2>${els.economicsTable.outerHTML}`, "reportEconomicsPage")}
  ${reportSection("inputs", reportInputsMarkup(state))}
  ${reportSection("roof", `<h2>Чертёж кровли и раскладка панелей</h2>${roofLayoutSections}`)}
  ${reportSection("estimate", `<h2>Смета материалов и работ</h2>${estimateReportTable}`)}
  ${reportSection("batteryGuide", reportPanelMarkup(".batteryGuidePanel"))}
  ${reportSection("recommendations", `<h2>Рекомендации по совместимости</h2><div class="reportRecommendations">${els.recommendationsList.innerHTML}</div>`)}
  ${reportSection("panelSpecs", `<h2>Технические данные панели</h2>${reportPanelPhotoMarkup()}${state ? reportSpecsTableHtml(state.panelSpecs) : els.panelSpecsTable.outerHTML}`)}
  ${reportSection("inverterSpecs", `<h2>Технические данные инвертора</h2>${reportInverterPhotoMarkup()}${state ? reportSpecsTableHtml(state.inverterSpecs) : els.inverterSpecsTable.outerHTML}`)}
  ${reportSection("appendix", reportAppendixMarkup())}
  <div class="reportNote">${reportNote}</div>
</div>`;
  }

  function reportMarkupNew(mode = "full") {
    const state = currentProjectState;
    const chartImage = els.chart.toDataURL("image/png");
    const roofLayoutSections = roofLayoutReportSections({ commercial: true });
    const generatedAt = new Date();
    const now = formatDateRu(generatedAt);
    const normalized = normalizeReportMode(mode);
    const reportNote = state?.validationStatus === "ERROR"
      ? "Черновой инженерный отчет. Конфигурация требует корректировки; генерация окончательного коммерческого предложения заблокирована до устранения ошибок."
      : "";
    const shellHeader = normalized === "engineering"
      ? `<h1>${reportTitle(normalized)}</h1><div class="reportMeta">Отчет сформирован: ${now}</div>`
      : "";
    return `<div class="reportSheet" data-report-mode="${normalized}">
  ${shellHeader}
  ${buildReportByMode(normalized, state, { chartImage, roofLayoutSections, now, generatedAt })}
  ${reportNote ? `<div class="reportNote">${reportNote}</div>` : ""}
</div>`;
  }

  const reportFormatStorageKey = "lineEnergyReportFormat";

  function selectedReportMode() {
    const selected = document.querySelector('input[name="reportModeChoice"]:checked')?.value || "standard";
    return selected === "engineeringIncluded" ? "full" : "commercial";
  }

  function restoreReportFormatChoice() {
    const saved = localStorage.getItem(reportFormatStorageKey);
    if (saved === "engineeringIncluded" && els.reportModeEngineering) {
      els.reportModeEngineering.checked = true;
    } else if (els.reportModeStandard) {
      els.reportModeStandard.checked = true;
    }
  }

  function bindReportFormatChoice() {
    document.querySelectorAll('input[name="reportModeChoice"]').forEach((input) => {
      input.addEventListener("change", () => {
        if (input.checked) localStorage.setItem(reportFormatStorageKey, input.value);
      });
    });
  }

  function exportReport(reportMode = selectedReportMode()) {
    safeCalculate();
    const state = currentProjectState;
    document.getElementById("reportView")?.remove();
    const report = document.createElement("section");
    report.id = "reportView";
    report.className = "reportView";
    report.innerHTML = `
      <div class="reportActions">
        <button id="reportPrintBtn" type="button">Печать / Сохранить PDF</button>
        <button id="reportBackBtn" type="button">Вернуться к расчету</button>
      </div>
      ${reportMarkupNew(normalizeReportMode(reportMode))}
    `;
    document.body.appendChild(report);
    document.body.classList.add("reportMode");
    let printPending = false;
    const printWhenReady = async () => {
      if (printPending) return;
      printPending = true;
      try {
        await Promise.all([...report.querySelectorAll("img")].map((image) => image.decode().catch(() => {})));
        await document.fonts.ready;
        if (report.isConnected && document.body.classList.contains("reportMode")) window.print();
      } finally {
        printPending = false;
      }
    };
    byId("reportPrintBtn").addEventListener("click", printWhenReady);
    byId("reportBackBtn").addEventListener("click", () => {
      document.body.classList.remove("reportMode");
      report.remove();
    });
    els.exportStatus.textContent = state?.validationStatus === "ERROR"
      ? "Отчет открыт как черновой. Есть ошибки: окончательное КП заблокировано до корректировки."
      : "Отчет открыт на этой странице. Нажмите «Печать / Сохранить PDF».";
    setTimeout(printWhenReady, 300);
  }

  window.LINE_ENERGY_REPORTS = {
    modes: ["commercial", "engineering", "full"],
    exportReport,
    reportMarkup: reportMarkupNew,
    selectedReportMode,
    reportSettings,
    buildCommercialCoverViewModel,
    coverMarkup,
    formatters: {
      formatCurrencyRub,
      formatEnergyKwh,
      formatPowerKw,
      formatPercent,
      formatDateRu,
      formatProposalNumber,
    },
    sectionOrder: (mode = "full") => {
      const normalized = normalizeReportMode(mode);
      const engineeringOrder = reportSettings.includeEducationalAppendix
        ? reportModeOrders.engineering
        : reportModeOrders.engineering.filter((key) => key !== "faq");
      if (normalized === "full") {
        return [
          ...reportModeOrders.commercial,
          "engineeringCover",
          ...engineeringOrder.filter((key) => key !== "engineeringCover"),
        ];
      }
      return [...(normalized === "engineering" ? engineeringOrder : reportModeOrders[normalized])];
    },
  };

  function drawChart(values) {
    const canvas = els.chart;
    const ctx = canvas.getContext("2d");
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);
    const leftPad = 48;
    const topPad = 42;
    const bottomPad = 86;
    const chartH = h - topPad - bottomPad;
    const chartW = w - leftPad * 2;
    const monthlyConsumption = Math.max(0, num(els.monthlyConsumption.value));
    const max = Math.max(...values, monthlyConsumption) * 1.15 || 1;
    ctx.strokeStyle = "#d8dee8";
    ctx.lineWidth = 1;
    for (let i = 0; i < 5; i++) {
      const y = topPad + chartH * i / 4;
      ctx.beginPath();
      ctx.moveTo(leftPad, y);
      ctx.lineTo(w - leftPad, y);
      ctx.stroke();
    }
    if (monthlyConsumption > 0) {
      const yConsumption = topPad + chartH * (1 - monthlyConsumption / max);
      ctx.save();
      ctx.strokeStyle = "#f59e0b";
      ctx.lineWidth = 2;
      ctx.setLineDash([8, 5]);
      ctx.beginPath();
      ctx.moveTo(leftPad, yConsumption);
      ctx.lineTo(w - leftPad, yConsumption);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = "#92400e";
      ctx.font = "12px Arial";
      ctx.textAlign = "left";
      ctx.fillText(`Потребление ${fmt(monthlyConsumption)} кВт·ч/мес`, leftPad + 4, Math.max(14, yConsumption - 7));
      ctx.restore();
    }
    const barW = chartW / values.length * 0.62;
    values.forEach((value, i) => {
      const x = leftPad + chartW * (i + 0.19) / values.length;
      const barH = chartH * value / max;
      const y = topPad + chartH - barH;
      ctx.fillStyle = "#0f8b6f";
      ctx.fillRect(x, y, barW, barH);
      if (monthlyConsumption > 0 && value > monthlyConsumption) {
        const surplusH = chartH * (value - monthlyConsumption) / max;
        ctx.fillStyle = "#fbbf24";
        ctx.fillRect(x, y, barW, surplusH);
      }
      ctx.fillStyle = "#334155";
      ctx.font = "13px Arial";
      ctx.textAlign = "center";
      ctx.fillText(months[i], x + barW / 2, h - 48);
      ctx.fillText(fmt(value), x + barW / 2, y - 6);
      const avgDaily = value / new Date(2026, i + 1, 0).getDate();
      ctx.fillStyle = "#64748b";
      ctx.font = "11px Arial";
      ctx.fillText(`${fmt(avgDaily, 1)}/день`, x + barW / 2, h - 25);
    });
    ctx.fillStyle = "#64748b";
    ctx.font = "11px Arial";
    ctx.textAlign = "left";
    ctx.fillText("Средняя суточная выработка:", leftPad, h - 8);
    if (monthlyConsumption > 0) {
      ctx.fillStyle = "#92400e";
      ctx.textAlign = "right";
      ctx.fillText("жёлтый сегмент — потенциальный избыток в сеть", w - leftPad, h - 8);
    }
  }

  function bind() {
    byId("resetProposalTermsBtn").addEventListener("click", () => {
      if (!confirm("Вернуть стандартные условия для текущего типа системы?")) return;
      restoreProposalTerms();
      safeCalculate();
    });
    els.applyDailyBackupBtn?.addEventListener("click", applyDailyBackupSizing);
    els.applyStorageQuantityBtn?.addEventListener("click", applyStorageQuantity);
    ["input", "change"].forEach((eventName) => {
      els.backupAverageLoadKw?.addEventListener(eventName, () => {
        els.houseAverageLoadW.value = els.backupAverageLoadKw.value === "" ? "" : num(els.backupAverageLoadKw.value) * 1000;
        els.backupLoadSource.value = "manual";
      });
      els.backupDailyConsumptionKwh?.addEventListener(eventName, () => {
        els.dailyBackupKwh.value = els.backupDailyConsumptionKwh.value;
        els.backupLoadSource.value = "daily";
      });
      els.storageLoadSource?.addEventListener(eventName, () => {
        els.backupLoadSource.value = els.storageLoadSource.value;
      });
      els.storageAverageLoadKw?.addEventListener(eventName, () => {
        els.houseAverageLoadW.value = els.storageAverageLoadKw.value === "" ? "" : num(els.storageAverageLoadKw.value) * 1000;
        els.backupLoadSource.value = "manual";
      });
      els.storageDailyKwh?.addEventListener(eventName, () => {
        els.dailyBackupKwh.value = els.storageDailyKwh.value;
        els.backupLoadSource.value = "daily";
      });
      els.batteryQty.addEventListener(eventName, () => {
        if (estimateOverrides.battery) {
          delete estimateOverrides.battery.qty;
        }
      });
    });
    els.region.addEventListener("change", () => {
      setTariffInputsFromRegion();
      safeCalculate();
    });
    els.panel.addEventListener("change", () => {
      invalidateRoofLayoutMaterials();
      safeCalculate();
    });
    els.inverter.addEventListener("change", () => {
      safeCalculate();
    });
    els.battery.addEventListener("change", () => {
      els.battery.querySelector("option[data-archived-battery]:not(:checked)")?.remove();
      safeCalculate();
    });
    [els.inverterBrand, els.inverterType, els.inverterPhase].forEach((node) => {
      node.addEventListener("change", () => {
        fillInverterModels();
        safeCalculate();
      });
    });
    const useApplianceLoadPlan = () => {
      if (els.backupLoadSource && els.backupLoadSource.value !== "appliances") {
        els.backupLoadSource.value = "appliances";
      }
      safeCalculate();
    };
    els.backupApplianceTable?.addEventListener("input", useApplianceLoadPlan);
    els.backupApplianceTable?.addEventListener("change", useApplianceLoadPlan);
    [...document.querySelectorAll("select,input")].forEach((node) => {
      if (node.dataset.reportKey) return;
      node.addEventListener("input", safeCalculate);
      node.addEventListener("change", safeCalculate);
    });
    els.estimateTable.addEventListener("click", (event) => {
      const target = event.target;
      if (target.classList.contains("estimateAddButton")) {
        addCustomEstimateRow(target.dataset.section);
      }
      if (target.classList.contains("estimateRemoveRow")) {
        removeEstimateRow(target.dataset.rowId);
      }
    });
    els.estimateTable.addEventListener("input", (event) => {
      const target = event.target;
      if (!target.classList.contains("estimateInput") && !target.classList.contains("estimateTextInput")) return;
      updateEstimateRowInput(target);
      updateEstimateTotalsInPlace();
    });
    els.estimateTable.addEventListener("change", (event) => {
      const target = event.target;
      if (!target.classList.contains("estimateInput") && !target.classList.contains("estimateTextInput")) return;
      updateEstimateRowInput(target);
      updateEstimateTotalsInPlace();
      if (target.dataset.rowId === "battery") {
        if (target.dataset.field === "qty") {
          const quantity = Math.max(0, Math.ceil(num(target.value)));
          els.batteryQty.value = quantity;
          estimateOverrides.battery.qty = quantity;
        }
        safeCalculate();
      }
    });
    byId("calculateBtn").addEventListener("click", safeCalculate);
    byId("calculateInputsBtn").addEventListener("click", safeCalculate);
    els.saveProposalBtn?.addEventListener("click", () => runArchiveAction(() => saveCurrentProposal()));
    els.archiveToggleBtn?.addEventListener("click", () => {
      if (!els.proposalArchivePanel.hidden) {
        setProposalArchiveVisible(false);
        if (els.exportStatus) els.exportStatus.textContent = "Архив КП скрыт";
        return;
      }
      runArchiveAction(async () => {
        if (window.LINE_ENERGY_PRIVATE_ARCHIVE) await window.LINE_ENERGY_PRIVATE_ARCHIVE.refresh();
        renderProposalArchive();
        setProposalArchiveVisible(true);
        if (els.exportStatus) els.exportStatus.textContent = "Архив КП открыт";
      }, "Загрузка архива…");
    });
    els.archiveCloseBtn?.addEventListener("click", () => {
      setProposalArchiveVisible(false);
      if (els.exportStatus) els.exportStatus.textContent = "Архив КП скрыт";
    });
    els.exportProposalsBtn?.addEventListener("click", exportProposalArchive);
    els.importProposalsBtn?.addEventListener("click", () => els.proposalImportFile?.click());
    els.proposalImportFile?.addEventListener("change", () => importProposalArchive(els.proposalImportFile.files?.[0]));
    els.proposalArchiveTable?.addEventListener("click", (event) => {
      const button = event.target.closest("[data-proposal-action]");
      if (!button) return;
      const id = button.dataset.proposalId;
      if (button.dataset.proposalAction === "open") openProposal(id);
      if (button.dataset.proposalAction === "copy") runArchiveAction(() => copyProposal(id));
      if (button.dataset.proposalAction === "delete") runArchiveAction(() => deleteProposal(id));
    });
    els.layoutSlopeTabs.addEventListener("click", (event) => {
      const button = event.target.closest("[data-slope-index]");
      if (!button) return;
      switchLayoutSlope(num(button.dataset.slopeIndex, 0));
    });
    els.layoutAddSlopeBtn.addEventListener("click", addLayoutSlope);
    els.layoutAutoBtn.addEventListener("click", () => {
      roofLayoutState.manual = false;
      roofLayoutState.selected = -1;
      roofLayoutState.selectedPanels = [];
      roofLayoutState.selectedRail = -1;
      roofLayoutState.rails = [];
      roofLayoutState.drag = null;
      safeCalculate();
    });
    els.layoutManualBtn.addEventListener("click", () => {
      enableManualLayoutFromCurrent();
      safeCalculate();
    });
    els.layoutAddPanelBtn.addEventListener("click", addLayoutPanel);
    els.layoutAddRailBtn.addEventListener("click", addLayoutRail);
    els.layoutMakeStringBtn.addEventListener("click", makeSelectedPanelsString);
    els.layoutClearStringBtn.addEventListener("click", clearSelectedPanelsString);
    els.layoutAlignPanelsBtn.addEventListener("click", alignLayoutPanels);
    els.layoutRotatePanelBtn.addEventListener("click", rotateSelectedLayoutPanel);
    els.layout3dToggleBtn?.addEventListener("click", () => {
      roofLayoutState.view3d = !roofLayoutState.view3d;
      els.layout3dToggleBtn.classList.toggle("active", roofLayoutState.view3d);
      els.layout3dToggleBtn.textContent = roofLayoutState.view3d ? "Скрыть 3D" : "Вид 3D";
      drawRoof3d(selectedRows().panel);
    });
    [els.roof3dSeason, els.roof3dTime].forEach((input) => {
      input?.addEventListener("change", () => drawRoof3d(selectedRows().panel));
    });
    els.layoutDeletePanelBtn.addEventListener("click", deleteSelectedLayoutPanel);
    els.layoutClearBtn.addEventListener("click", clearRoofLayoutSheet);
    els.dimensionEditor.addEventListener("pointerdown", (event) => event.stopPropagation());
    els.dimensionEditorInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter") closeDimensionEditor(true);
      if (event.key === "Escape") closeDimensionEditor(false);
    });
    els.dimensionEditorInput.addEventListener("blur", () => closeDimensionEditor(true));
    els.roofLayoutCanvas.addEventListener("dblclick", (event) => {
      if (event.ctrlKey) return;
      if (!els.dimensionEditor.hidden) closeDimensionEditor(true);
      enableManualLayoutFromCurrent();
      const point = canvasToRoofPoint(event);
      const panelIndex = findLayoutPanel(point);
      if (panelIndex < 0) return;
      event.preventDefault();
      roofLayoutState.drag = null;
      roofLayoutState.selected = panelIndex;
      roofLayoutState.selectedPanels = [];
      roofLayoutState.selectedRail = -1;
      drawRoofLayout(selectedRows().panel);
    });
    els.roofLayoutCanvas.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      if (!els.dimensionEditor.hidden) closeDimensionEditor(true);
      const dimensionHandle = findDimensionHandle(event);
      if (dimensionHandle) {
        editRoofDimension(dimensionHandle);
        return;
      }
      const previousSelection = selectedPanelIndices();
      enableManualLayoutFromCurrent();
      const point = canvasToRoofPoint(event);
      const roofHandle = findRoofHandle(point);
      if (roofHandle) {
        const layout = roofLayoutState.draw.layout;
        roofLayoutState.selected = -1;
        roofLayoutState.selectedPanels = [];
        roofLayoutState.selectedRail = -1;
        roofLayoutState.drag = {
          type: "roof",
          handle: roofHandle.id,
          shape: layout.shape,
          startX: point.x,
          startY: point.y,
          startBottomWidth: layout.bottomW,
          startTopWidth: layout.topW,
          startTopOffset: layout.topOffset,
          startHeight: layout.roofH,
        };
        els.roofLayoutCanvas.setPointerCapture(event.pointerId);
        return;
      }
      const hitPanelIndex = findLayoutPanel(point);
      const selectedPanelHit = hitPanelIndex >= 0 && previousSelection.includes(hitPanelIndex);
      const railIndex = hitPanelIndex >= 0 && (event.ctrlKey || selectedPanelHit)
        ? -1 : findLayoutRail(point);
      const panelIndex = railIndex >= 0 ? -1 : hitPanelIndex;
      roofLayoutState.drag = null;
      roofLayoutState.selectedRail = railIndex;
      roofLayoutState.selected = panelIndex;
      if (event.ctrlKey && panelIndex >= 0) {
        roofLayoutState.selected = -1;
        roofLayoutState.selectedPanels = previousSelection.includes(panelIndex)
          ? previousSelection
          : [...previousSelection, panelIndex].sort((a, b) => a - b);
      } else {
        roofLayoutState.selectedPanels = [];
      }
      if (railIndex >= 0) {
        roofLayoutState.selectedPanels = [];
        const group = connectedRailIndices(railIndex, roofLayoutState.rails);
        roofLayoutState.drag = {
          type: "rail",
          index: railIndex,
          group,
          startX: point.x,
          startY: point.y,
          rails: group.map((index) => ({ ...roofLayoutState.rails[index] })),
        };
        els.roofLayoutCanvas.setPointerCapture(event.pointerId);
      } else if (event.ctrlKey && panelIndex >= 0) {
        event.preventDefault();
        roofLayoutState.drag = {
          type: "panels",
          group: roofLayoutState.selectedPanels.slice(),
          panels: roofLayoutState.panels.map((panel) => ({ ...panel })),
          startX: point.x,
          startY: point.y,
          moved: false,
          toggleOnClick: selectedPanelHit ? panelIndex : -1,
        };
        els.roofLayoutCanvas.setPointerCapture(event.pointerId);
      } else if (panelIndex >= 0) {
        roofLayoutState.selectedPanels = [];
        const item = roofLayoutState.panels[panelIndex];
        roofLayoutState.drag = { type: "panel", index: panelIndex, dx: point.x - item.x, dy: point.y - item.y };
        els.roofLayoutCanvas.setPointerCapture(event.pointerId);
      }
      drawRoofLayout(selectedRows().panel);
    });
    els.roofLayoutCanvas.addEventListener("pointermove", (event) => {
      if (!roofLayoutState.drag) return;
      const point = canvasToRoofPoint(event);
      const draw = roofLayoutState.draw;
      if (!point || !draw) return;
      if (roofLayoutState.drag.type === "roof") {
        updateRoofFromHandleDrag(point);
      } else if (roofLayoutState.drag.type === "rail") {
        const deltaX = point.x - roofLayoutState.drag.startX;
        const deltaY = point.y - roofLayoutState.drag.startY;
        const movedRails = roofLayoutState.drag.rails.map((rail) => {
          const vertical = railOrientation(rail) === "vertical";
          return clampLayoutRail(vertical ? {
            ...rail,
            x: rail.x + deltaX,
            minY: rail.minY + deltaY,
            maxY: rail.maxY + deltaY,
          } : {
            ...rail,
            minX: rail.minX + deltaX,
            maxX: rail.maxX + deltaX,
            y: rail.y + deltaY,
          }, draw.layout);
        });
        const snappedRails = snapRailGroup(movedRails, roofLayoutState.drag.group, roofLayoutState.rails, draw.layout);
        roofLayoutState.drag.group.forEach((railIndex, offset) => {
          roofLayoutState.rails[railIndex] = snappedRails[offset];
        });
      } else if (roofLayoutState.drag.type === "panels") {
        const deltaX = point.x - roofLayoutState.drag.startX;
        const deltaY = point.y - roofLayoutState.drag.startY;
        const rect = els.roofLayoutCanvas.getBoundingClientRect();
        const threshold = 4 * els.roofLayoutCanvas.width / rect.width / draw.scale;
        if (!roofLayoutState.drag.moved && Math.hypot(deltaX, deltaY) < threshold) return;
        roofLayoutState.drag.moved = true;
        const selected = new Set(roofLayoutState.drag.group);
        const movedPanels = roofLayoutState.drag.panels.map((panel, index) => selected.has(index) ? normalizeLayoutPanel({
          ...panel,
          x: panel.x + deltaX,
          y: panel.y + deltaY,
        }, draw.layout) : panel);
        const tolerance = 10 * els.roofLayoutCanvas.width / rect.width / draw.scale;
        const snappedPanels = snapLayoutPanelGroup(movedPanels, roofLayoutState.drag.group, draw.layout, tolerance);
        if (validPanelGroup(snappedPanels, draw.layout) && roofLayoutState.drag.group.every((index) => (
          validPanelPlacement(snappedPanels[index], index, snappedPanels, draw.layout)
        ))) {
          roofLayoutState.panels = snappedPanels;
        }
      } else {
        const item = roofLayoutState.panels[roofLayoutState.drag.index];
        const rawCandidate = clampLayoutPanel({
          ...item,
          x: point.x - roofLayoutState.drag.dx,
          y: point.y - roofLayoutState.drag.dy,
        }, draw.layout);
        // Keep the magnetic distance constant in screen pixels at any canvas size.
        const rect = els.roofLayoutCanvas.getBoundingClientRect();
        const tolerance = 10 * els.roofLayoutCanvas.width / rect.width / draw.scale;
        const candidate = snapLayoutPanel(rawCandidate, roofLayoutState.drag.index, roofLayoutState.panels, draw.layout, tolerance);
        const movedPanels = roofLayoutState.panels.map((panel, index) => (
          index === roofLayoutState.drag.index ? candidate : panel
        ));
        if (validPanelPlacement(candidate, roofLayoutState.drag.index, roofLayoutState.panels, draw.layout)) {
          roofLayoutState.panels = movedPanels;
        }
      }
      drawRoofLayout(selectedRows().panel);
    });
    ["pointerup", "pointercancel", "lostpointercapture"].forEach((eventName) => {
      els.roofLayoutCanvas.addEventListener(eventName, (event) => {
        if (!roofLayoutState.drag) return;
        const drag = roofLayoutState.drag;
        // A Ctrl press on a selected panel toggles it only if no drag followed.
        if (eventName === "pointerup" && drag.type === "panels" && !drag.moved && drag.toggleOnClick >= 0) {
          roofLayoutState.selectedPanels = drag.group.filter((index) => index !== drag.toggleOnClick);
        }
        roofLayoutState.drag = null;
        if (els.roofLayoutCanvas.hasPointerCapture(event.pointerId)) {
          els.roofLayoutCanvas.releasePointerCapture(event.pointerId);
        }
        safeCalculate();
      });
    });
    window.addEventListener("keydown", (event) => {
      if (["Delete", "Backspace"].includes(event.key)) {
        const active = document.activeElement;
        if (active && ["INPUT", "SELECT", "TEXTAREA"].includes(active.tagName)) return;
        if (roofLayoutState.selected >= 0 || roofLayoutState.selectedPanels.length || roofLayoutState.selectedRail >= 0) {
          event.preventDefault();
          deleteSelectedLayoutPanel();
        }
        return;
      }
      if (!event.ctrlKey || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
      const active = document.activeElement;
      if (active && ["INPUT", "SELECT", "TEXTAREA"].includes(active.tagName)) return;
      if (!roofLayoutState.manual || !roofLayoutState.panels.length) return;
      if (!roofLayoutState.selectedPanels.length) return;
      const draw = roofLayoutState.draw || { layout: buildRoofLayout(selectedRows().panel) };
      const step = event.shiftKey ? 0.1 : 0.05;
      const deltaX = event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0;
      const deltaY = event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0;
      if (movePanelGroup(deltaX, deltaY, draw.layout)) {
        event.preventDefault();
        safeCalculate();
      }
    });
    els.applyLayoutToSlopeBtn.addEventListener("click", () => {
      const rows = selectedRows();
      drawRoofLayout(rows.panel);
      saveActiveLayoutSlope();
      syncPrimaryRoofInputs(summarizeRoofLayoutSlopes(rows.panel));
      safeCalculate();
    });
    restoreReportFormatChoice();
    bindReportFormatChoice();
    els.resetBackupRuntimeScenarios?.addEventListener("click", () => {
      if (els.backupNormalMinKwh) els.backupNormalMinKwh.value = 14;
      if (els.backupNormalMaxKwh) els.backupNormalMaxKwh.value = 16;
      if (els.houseAverageLoadW) els.houseAverageLoadW.value = 400;
      if (els.backupEconomyKwh) els.backupEconomyKwh.value = 8;
      if (els.showBatteryComparison) els.showBatteryComparison.value = "true";
      if (els.batteryComparisonDod) els.batteryComparisonDod.value = 90;
      if (els.batteryComparisonEfficiency) els.batteryComparisonEfficiency.value = 92;
      if (els.batteryComparisonReserve) els.batteryComparisonReserve.value = 95;
      safeCalculate();
    });
    byId("printBtn").addEventListener("click", () => exportReport(selectedReportMode()));
    byId("resetBtn").addEventListener("click", () => {
      activeProposalId = null;
      Object.keys(estimateOverrides).forEach((key) => delete estimateOverrides[key]);
      estimateCustomRows.splice(0, estimateCustomRows.length);
      estimateDeletedRows.clear();
      estimateCustomRowCounter = 1;
      roofLayoutState.manual = false;
      roofLayoutState.panels = [];
      roofLayoutState.rails = [];
      roofLayoutState.selected = -1;
      roofLayoutState.selectedPanels = [];
      roofLayoutState.selectedRail = -1;
      roofLayoutState.drag = null;
      roofLayoutState.draw = null;
      roofLayoutState.materials = null;
      roofLayoutState.aggregateMaterials = null;
      if (els.objectAddress) els.objectAddress.value = "";
      if (els.objectContact) els.objectContact.value = "";
      els.monthlyConsumption.value = 1000;
      els.targetCoverage.value = 70;
      els.roofMainTilt.value = 35;
      els.roofSlopeCount.value = 1;
      els.roof1PanelCount.value = 0;
      els.roof1Share.value = 100;
      els.roof1Tilt.value = 35;
      els.roof1StringsPerMppt.value = 1;
      els.roof2PanelCount.value = 0;
      els.roof2Share.value = 0;
      els.roof2Tilt.value = 35;
      els.roof2StringsPerMppt.value = 1;
      els.roof3PanelCount.value = 0;
      els.roof3Share.value = 0;
      els.roof3Tilt.value = 35;
      els.roof3StringsPerMppt.value = 1;
      els.roof4PanelCount.value = 0;
      els.roof4Share.value = 0;
      els.roof4Tilt.value = 35;
      els.roof4StringsPerMppt.value = 1;
      els.manualMaxPvVoltage.value = "";
      els.manualMpptMin.value = "";
      els.manualMpptMax.value = "";
      els.manualMpptCount.value = "";
      els.manualStringsPerMppt.value = "";
      els.manualMaxInputCurrent.value = "";
      els.manualMaxShortCurrent.value = "";
      els.manualMaxPvPower.value = "";
      els.manualStartupVoltage.value = "";
      els.batteryQty.value = "";
      els.selfShare.value = 70;
      els.dayShare.value = 65;
      els.mountingReserve.value = 10;
      if (els.includeDayNightBenefit) els.includeDayNightBenefit.checked = true;
      if (byId("printCompletedProjects")) byId("printCompletedProjects").checked = true;
      if (els.includeMicrogenerationBenefit) els.includeMicrogenerationBenefit.checked = false;
      if (els.hasBidirectionalMetering) els.hasBidirectionalMetering.checked = false;
      if (els.hasMicrogenerationConnection) els.hasMicrogenerationConnection.checked = false;
      if (els.systemMode) els.systemMode.value = "auto";
      if (els.generatorChargingEnabled) els.generatorChargingEnabled.value = "true";
      if (els.generatorRatedPowerKw) els.generatorRatedPowerKw.value = 5;
      if (els.generatorContinuousLoadPercent) els.generatorContinuousLoadPercent.value = 80;
      if (els.generatorType) els.generatorType.value = "inverter";
      if (els.generatorPhases) els.generatorPhases.value = "single-phase";
      if (els.batteryCurrentSocPercent) els.batteryCurrentSocPercent.value = 20;
      if (els.batteryTargetSocPercent) els.batteryTargetSocPercent.value = 90;
      if (els.batteryChargingVoltageV) els.batteryChargingVoltageV.value = 54;
      if (els.batteryChargeCurrentA) els.batteryChargeCurrentA.value = 50;
      if (els.houseAverageLoadW) els.houseAverageLoadW.value = 400;
      if (els.backupLoadSource) els.backupLoadSource.value = "manual";
      if (els.backupAverageLoadKw) els.backupAverageLoadKw.value = 0.4;
      if (els.backupDailyConsumptionKwh) els.backupDailyConsumptionKwh.value = "";
      ["printBackupSummary", "printBackupAppliances"].forEach((id) => { byId(id).checked = true; });
      ["printBackupScenarios", "printBackupComparison", "printBackupAdvice"].forEach((id) => { byId(id).checked = false; });
      byId("printReport_batteryRuntime").checked = true;
      [
        ["storageTargetHours", 24], ["storageInitialSoc", 100], ["storageDod", 90],
        ["storageEfficiency", 92], ["storageReserve", 95], ["storageAuxiliaryKw", 0],
        ["storageLoadSource", "manual"], ["storageAverageLoadKw", 0.4], ["storageDailyKwh", ""],
      ].forEach(([id, value]) => { if (els[id]) els[id].value = value; });
      [els.dailyBackupKwh, els.dailyBackupPeakKw, els.dailyBackupPhaseKw].forEach((field) => {
        if (field) field.value = "";
      });
      if (els.backupNormalMinKwh) els.backupNormalMinKwh.value = 14;
      if (els.backupNormalMaxKwh) els.backupNormalMaxKwh.value = 16;
      if (els.backupEconomyKwh) els.backupEconomyKwh.value = 8;
      if (els.showBatteryComparison) els.showBatteryComparison.value = "true";
      if (els.batteryComparisonDod) els.batteryComparisonDod.value = 90;
      if (els.batteryComparisonEfficiency) els.batteryComparisonEfficiency.value = 92;
      if (els.batteryComparisonReserve) els.batteryComparisonReserve.value = 95;
      if (els.houseReservePowerW) els.houseReservePowerW.value = 500;
      if (els.chargerEfficiencyPercent) els.chargerEfficiencyPercent.value = 90;
      if (els.chargingProfileFactor) els.chargingProfileFactor.value = "1.10";
      if (els.inverterMaxGeneratorChargeCurrentA) els.inverterMaxGeneratorChargeCurrentA.value = "";
      if (els.batteryMaxChargeCurrentA) els.batteryMaxChargeCurrentA.value = "";
      if (els.generatorInputSupported) els.generatorInputSupported.value = "unknown";
      if (els.generatorDryContactSupported) els.generatorDryContactSupported.value = "unknown";
      if (els.remoteStartSupported) els.remoteStartSupported.value = "unknown";
      if (els.generatorAutoStartEnabled) els.generatorAutoStartEnabled.value = "false";
      if (els.generatorStartSocPercent) els.generatorStartSocPercent.value = 20;
      if (els.generatorStopSocPercent) els.generatorStopSocPercent.value = 80;
      if (els.generatorWarmupSeconds) els.generatorWarmupSeconds.value = 30;
      if (els.generatorCooldownSeconds) els.generatorCooldownSeconds.value = 60;
      if (els.generatorMinimumRunMinutes) els.generatorMinimumRunMinutes.value = 30;
      if (els.generatorControlType) els.generatorControlType.value = "dryContactTwoWire";      els.layoutRoofShape.value = "rectangle";
      els.layoutRoofWidth.value = 10;
      els.layoutRoofTopWidth.value = 6;
      els.layoutRoofTopOffset.value = 2;
      els.layoutRoofHeight.value = 6;
      els.layoutPanelOrientation.value = "portrait";
      els.layoutSlopeTilt.value = 35;
      els.layoutSlopeAzimuth.value = "south";
      els.layoutSetback.value = 0.3;
      els.layoutGap.value = 0.03;
      els.layoutPanelOverhang.value = 0.2;
      els.layoutMaxPanels.value = "";
      els.layoutProfileLength.value = 3.5;
      els.layoutCableType.value = "2x6";
      els.layoutCableLength.value = 0;
      fillSelects();
      resetLayoutSlopes();
      restoreProposalTerms();
      safeCalculate();
    });
  }

  async function startCalculator() {
    try {
      if (window.LINE_ENERGY_PRIVATE_ARCHIVE) await window.LINE_ENERGY_PRIVATE_ARCHIVE.ready;
      fillSelects();
      restoreProposalTerms();
      resetLayoutSlopes();
      renderAppendixPanel();
      byId("completedProjectsPreview").innerHTML = completedProjectsPhotosMarkup();
      addReportToggles();
      addCollapseToggles();
      updateRoofMainTiltLabel();
      updateRoofSlopeVisibility();
      bind();
      renderProposalArchive();
      safeCalculate();
      setProposalArchiveVisible(!!window.LINE_ENERGY_PRIVATE_ARCHIVE || readProposalArchive().length > 0);
    } catch (error) {
      if (!window.LINE_ENERGY_PRIVATE_ARCHIVE) throw error;
      document.querySelector("main")?.setAttribute("hidden", "");
      if (els.exportStatus) els.exportStatus.textContent = `Архив не загружен: ${error.message}`;
      const login = document.createElement("a");
      login.href = "/login"; login.textContent = "Войти в кабинет";
      document.querySelector(".topbar")?.append(login);
    }
  }
  startCalculator();
})();
