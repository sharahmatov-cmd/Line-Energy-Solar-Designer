const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const assert = require("node:assert/strict");

const context = vm.createContext({ window: {} });
vm.runInContext(fs.readFileSync(path.join(__dirname, "../Web/data.js"), "utf8"), context);
const batteries = context.window.SOLAR_DATA.batteries;
const battery = batteries.find((row) => row.model === "51V 314 Ah ячейки RJEtech");
assert.ok(battery);
assert.equal(battery.weight_kg, "125");
assert.equal(battery.dimensions_mm, "440x270x840");
assert.equal(battery.dimensions_label, "44 × 27 × 84 см");
assert.equal(battery.nominal_voltage_v, "51");
assert.equal(battery.capacity_ah, "314");
assert.equal(battery.nominal_energy_kwh, "16.014");
assert.equal(battery.chemistry, "LiFePO4");
assert.equal(battery.cell_model, "LFP314Ah-0.5P");
assert.equal(battery.cell_nominal_voltage_v, "3.2");
assert.equal(battery.cell_cycle_life, "8000");
assert.equal(battery.cell_charge_discharge_rate, "0.5P / 0.5P");
assert.match(battery.description, /RJEtech LFP314Ah-0.5P/);
assert.match(battery.description, /BMS/);
assert.match(battery.description, /инверторами разных производителей/);
assert.match(battery.compatibility, /48\/51 В/);
assert.match(battery.compatibility, /конкретной модели проверяется/);
for (const key of ["cycle_life_min", "cycle_life_max", "max_charge_current_a", "max_discharge_current_a", "usable_energy_kwh", "bms"]) {
  assert.equal(battery[key], "", `${key} must not inherit cell-level ratings`);
}
assert.equal(battery.previous_model, "51V 314 Ah ячейки EVE");
assert.equal(battery.image_url, "assets/equipment/batteries/rjetech-51v-314ah.jpg");
const photo = fs.readFileSync(path.join(__dirname, "../Web", battery.image_url));
assert.equal(photo.readUInt16BE(0), 0xffd8);
assert.ok(photo.length > 10000);
assert.equal(batteries.filter((row) => row.cell_model === "LFP314Ah-0.5P").length, 1);
console.log("PASS: RJEtech pack weight/dimensions, separate cell specs, updated photo, unchanged energy and archive alias");
