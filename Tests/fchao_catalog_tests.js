const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const web = path.join(__dirname, "../Web");
const context = vm.createContext({ window: {},
  num: (value, fallback = 0) => String(value ?? "").trim() && Number.isFinite(Number(value)) ? Number(value) : fallback,
  els: { includeMicrogenerationBenefit: { checked: true }, hasBidirectionalMetering: { checked: true }, hasMicrogenerationConnection: { checked: true } },
});
vm.runInContext(fs.readFileSync(path.join(web, "data.js"), "utf8"), context);
const rows = context.window.SOLAR_DATA.inverters.filter((row) => row.brand === "FCHAO");
assert.equal(rows.length, 2);
const model = rows.find((row) => row.model === "0918KHP-6.2KW-03A");
const hl = rows.find((row) => row.model === "0918KHP-6.2KW-HL");
assert.ok(model && hl);
for (const [key, value] of Object.entries({ nominal_ac_power_w: "6200", max_pv_input_power_w: "7200",
  max_pv_voltage_v: "500", startup_voltage_v: "65", mppt_voltage_min_v: "65", mppt_voltage_max_v: "450",
  battery_nominal_voltage_v: "48", max_pv_input_current_a: "20", max_pv_charge_current_a: "90",
  max_ac_charge_current_a: "80", max_combined_charge_current_a: "100", has_side_breakers: "false",
  supports_grid_export: "false", supports_parallel: "false", weight_kg: "9.3", dimensions_mm: "300x460x140",
})) assert.equal(model[key], value, key);
assert.equal(model.mppt_count, "", "Tracker count must not be inferred from the HL model");
assert.equal(model.max_input_current_per_mppt_a, "");
assert.equal(model.pv_charge_current_tolerance_a, "", "Screenshot tolerance must not be attached to the PDF's 90 A value");
assert.match(model.description, /без бокового блока автоматов/);
assert.match(model.description, /100 А ±5 А/);
assert.match(model.data_status, /conflict_needs_review/);
assert.notEqual(model.image_url, hl.image_url);
assert.equal(fs.readFileSync(path.join(web, model.image_url)).subarray(0, 2).toString("hex"), "ffd8");
assert.equal(fs.readFileSync(path.join(web, model.datasheet_local_url)).subarray(0, 5).toString(), "%PDF-");
assert.equal(hl.mppt_count, "1");
assert.equal(hl.max_pv_charge_current_a, "100");
const source = fs.readFileSync(path.join(web, "app.js"), "utf8");
for (const name of ["buildSurplusMetrics"]) {
  const start = source.indexOf(`  function ${name}(`);
  const end = source.indexOf("\n  function ", start + 1);
  vm.runInContext(source.slice(start, end), context);
}
const surplus = context.buildSurplusMetrics(Array(12).fill(1000), 100, 7, model);
assert.ok(surplus.annualKwh > 0);
assert.equal(surplus.canSellToGrid, false);
assert.equal(surplus.annualRevenueRub, 0);
assert.equal(context.buildSurplusMetrics(Array(12).fill(1000), 100, 7, {}).canSellToGrid, true);
console.log("PASS: separate FCHAO 03A without side breakers, correct PDF/photo, source conflicts and no grid-export revenue");
