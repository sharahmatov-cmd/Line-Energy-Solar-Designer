const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const assert = require("node:assert/strict");

const source = fs.readFileSync(path.join(__dirname, "../Web/app.js"), "utf8");
const context = vm.createContext({ Date });
for (const name of ["defaultProposalTerms", "proposalDateValue", "proposalValidityDate"]) {
  const start = source.indexOf(`  function ${name}(`);
  assert.ok(start >= 0, name);
  const end = source.indexOf("\n  function ", start + 1);
  vm.runInContext(source.slice(start, end), context);
}
const created = new Date(2026, 11, 30, 12);
const original = created.getTime();
assert.equal(context.proposalDateValue(context.proposalValidityDate(created, 10)), "2027-01-09");
assert.equal(context.proposalDateValue(context.proposalValidityDate(created, "5 дней")), "2027-01-04");
assert.equal(created.getTime(), original, "Expiry calculation must not change the issue date");
assert.equal(context.proposalDateValue(context.proposalValidityDate(new Date(2028, 1, 28, 12), 1)), "2028-02-29");
assert.equal(context.proposalDateValue(context.proposalValidityDate(new Date(2028, 1, 28, 12), 2)), "2028-03-01");
for (const days of [0, -1, 1.5, 3651, "", null, undefined, "-1 дней", "1.5 дня", "5-10 дней", "уточнить"]) {
  assert.equal(context.proposalValidityDate(created, days), null, JSON.stringify(days));
}
assert.equal(context.proposalValidityDate(new Date(NaN), 5), null);
assert.equal(context.proposalValidityDate(null, 5), null);
const backup = context.defaultProposalTerms("backup");
const hybrid = context.defaultProposalTerms("hybrid");
assert.equal(Object.keys(backup).length, 8);
assert.match(backup.paymentTerms, /50%/);
assert.match(backup.includedWorks, /резервных линий/);
assert.ok(!backup.includedWorks.includes("монтаж крепежа и панелей"));
assert.match(hybrid.includedWorks, /монтаж крепежа и панелей/);
console.log("PASS: editable proposal defaults, expiry dates, leap years, invalid periods and immutable issue dates");
