const assert = require("node:assert/strict");
const {
  parsePrescriptionCommand: rx,
  parsePharmacyCommand: pharmacy,
  parseBookingCommand: book,
  prescriptionQuantity,
} = require("../src/commands.ts");
const { blankItem } = require("../src/data.ts");
const medicines = [
  {
    id: "cetzine",
    name: "Cetzine",
    salt: "Cetirizine",
    strength: "10 mg",
    qty: 80,
    stockTracked: 1,
  },
  {
    id: "dolo",
    name: "Dolo 650",
    salt: "Paracetamol",
    strength: "650 mg",
    qty: 0,
    stockTracked: 1,
  },
  {
    id: "unlisted-para",
    name: "Paracetamol (strength not recorded)",
    salt: "",
    strength: "",
    qty: 0,
    stockTracked: 0,
  },
  {
    id: "unlisted-other",
    name: "Demo Extra (50 mg)",
    salt: "",
    strength: "50 mg",
    qty: 0,
    stockTracked: 0,
  },
];
const directions = "one tablet once daily after food for three days";
const para = rx(
  "Give paracetamol. Take paracetamol " +
    directions +
    ". Take an adequate amount of rest and get a hemoglobin blood test done.",
  medicines,
  [],
);
assert.deepEqual(para.item?.unlistedMedicine, {
  name: "Paracetamol",
  strength: "",
});
assert.equal(para.item.quantity, 3);
assert.equal(prescriptionQuantity(para.item), 3);
assert.equal(para.advice, "Take an adequate amount of rest");
assert.equal(para.tests, "get a hemoglobin blood test done");
assert.equal(
  rx("Prescribe Dolo 650 " + directions, medicines, []).item?.medicineId,
  "dolo",
);
assert.equal(
  rx("Prescribe Dolo 650, 600 mg, " + directions, medicines, []).kind,
  "invalid",
);
assert.equal(
  rx("Give paracetamol. Take Cetzine " + directions, medicines, []).kind,
  "invalid",
);
assert.equal(
  rx(
    "Give paracetamol 650 mg. Take paracetamol 500 mg " + directions,
    medicines,
    [],
  ).kind,
  "invalid",
);
const addUnknown = rx("Prescribe Demo Extra " + directions, medicines, []);
assert.deepEqual(addUnknown.item?.unlistedMedicine, {
  name: "Demo Extra",
  strength: "",
});
const update = "Replace paracetamol with Cetzine " + directions + ".";
for (const original of [
  para.item,
  { ...para.item, medicineId: "unlisted-para", unlistedMedicine: undefined },
]) {
  const result = rx(update, medicines, [blankItem, original]);
  assert.equal(result.kind, "replace");
  assert.equal(result.row, 1);
  assert.equal(result.item.medicineId, "cetzine");
}
const explicit = {
  ...para.item,
  unlistedMedicine: { name: "Paracetamol", strength: "250 mg" },
};
assert.equal(rx(update, medicines, [para.item, explicit]).kind, "invalid");
assert.equal(
  rx("Replace paracetamol 250 mg with Cetzine", medicines, [
    para.item,
    explicit,
  ]).row,
  1,
);
assert.equal(
  rx("Replace demo extra 50 mg with Dolo 650", medicines, [
    { ...blankItem, medicineId: "unlisted-other" },
  ]).target?.medicineId,
  "dolo",
);
assert.equal(
  rx("Replace Cetzine with Dolo 650", medicines, [
    { ...blankItem, medicineId: "cetzine" },
  ]).item,
  undefined,
);
assert.equal(
  rx("Replace Cetzine with Dolo 650", medicines, []).kind,
  "invalid",
);
assert.equal(
  pharmacy("Do we have Dolo 650 in stock?", medicines)?.medicine.qty,
  0,
);
assert.equal(
  pharmacy("Check availability of Cetzine.", medicines)?.medicine.qty,
  80,
);
assert.equal(
  pharmacy("Check stock for Demo Mystery.", medicines)?.kind,
  "unrecorded",
);
assert.equal(
  pharmacy("Request 10 units of Dolo 650.", medicines)?.quantity,
  10,
);
assert.equal(
  pharmacy("Dispense prescription for Rahul Verma.", medicines)?.patient,
  "Rahul Verma",
);
assert.equal(
  book("Book Rahul Verma with Dr. Sharma today morning")?.session,
  "morning",
);
assert.equal(
  book("Book phone 9000000201 with Dr. Sharma today afternoon")?.patient,
  "9000000201",
);
assert.equal(
  book("Register Demo Rao, phone number 9000000987, age 29, female.")?.details
    ?.name,
  "Demo Rao",
);
console.log(
  "PASS screenshot transcripts, optional and conflicting strengths, unknown names, saved/unsaved replacement, ambiguity, pharmacy stock/search/request/dispense and reception commands",
);

const flowFirst = rx(
  "Prescribe cetirizine, one tablet once daily after food for three days.",
  medicines,
  [],
);
assert.equal(flowFirst.item.unlistedMedicine.name, "Cetirizine");
const flowFollowup =
  "Replace cetirizine with Dolo 650 tablet once daily after food for 3 days.";
const actualFlow = rx(flowFollowup, medicines, [flowFirst.item]);
assert.equal(actualFlow.kind, "replace");
assert.equal(actualFlow.row, 0);
assert.deepEqual(actualFlow.item, {
  medicineId: "dolo",
  dosage: "",
  frequency: "Once daily",
  food: "After food",
  duration: "3 days",
  quantity: 0,
});
assert.deepEqual(
  rx(
    "Replace cetirizine with Dolo 650 tablet, one tablet once daily after food for 3 days.",
    medicines,
    [flowFirst.item],
  ).item,
  { ...actualFlow.item, dosage: "1 tablet", quantity: 3 },
);
assert.deepEqual(
  rx(
    "Replace cetirizine with Dolo 650 one tablet once daily after food for 3 days.",
    medicines,
    [flowFirst.item],
  ).item,
  { ...actualFlow.item, dosage: "1 tablet", quantity: 3 },
);
assert.equal(
  rx("Prescribe Cetzine 2 tablets once daily for 3 days.", medicines, []).item
    .quantity,
  6,
);
assert.equal(
  rx("Prescribe Cetzine 1.5 tablets once daily for 3 days.", medicines, [])
    .kind,
  "invalid",
);
assert.equal(
  rx("Prescribe Cetzine half a tablet once daily for 3 days.", medicines, [])
    .kind,
  "invalid",
);
assert.equal(
  rx(
    "Prescribe Cetzine, take 650 tablets once daily for 3 days.",
    medicines,
    [],
  ).kind,
  "invalid",
);
assert.equal(
  rx("Prescribe Demo Extra tablet once daily for 3 days.", medicines, []).item
    .unlistedMedicine.name,
  "Demo Extra",
);
assert.equal(
  rx("Prescribe Demo Extra tablet once daily for 3 days.", medicines, []).item
    .quantity,
  0,
);
console.log(
  "PASS live follow-up wording: brand number retained, missing count left blank, explicit counts work, fractional and out-of-range counts rejected",
);

const multi = [];
let recordedAdvice = [];
let recordedTests = [];
function applyCommand(command, expectedKind) {
  const result = rx(command, medicines, multi);
  assert.equal(result.kind, expectedKind, command + ": " + result.message);
  if (result.kind === "add") multi.push(result.item);
  if (result.kind === "replace")
    multi[result.row] = result.item ?? { ...blankItem, ...result.target };
  if (result.advice) recordedAdvice.push(result.advice);
  if (result.tests) recordedTests.push(result.tests);
  return result;
}
const prescribeLines = [
  "Prescribe Demo Lark, one tablet once daily after food for three days. Advise bring the symptom log.",
  "Prescribe Demo Finch, two tablets twice daily before breakfast and after dinner for two days.",
  "Prescribe Demo Wren, one tablet twice daily with lunch and with dinner for five days.",
  "Prescribe Demo Heron, one tablet three times a day before food for four days.",
];
for (const line of prescribeLines) applyCommand(line, "add");
assert.deepEqual(
  multi.map((m) => m.quantity),
  [3, 8, 10, 12],
);
assert.deepEqual(
  multi.map((m) => m.food),
  [
    "After food",
    "Before breakfast and after dinner",
    "With lunch and with dinner",
    "Before food",
  ],
);
const originalLark = multi[0];
const originalHeron = multi[3];
const editLines = [
  "Replace Demo Finch with Demo Robin, one tablet twice daily before breakfast and before dinner for three days.",
  "Update directions for Demo Wren to two tablets once daily after lunch for four days.",
  "Change Demo Heron to Demo Swift, two tablets once daily with dinner for three days.",
  "Replace Demo Lark with Demo Martin.",
  "Update Demo Martin to one tablet once daily before breakfast for seven days.",
  "Update Demo Robin to one tablet three times daily before food for three days.",
];
assert.equal(applyCommand(editLines[0], "replace").row, 1);
assert.equal(multi[0], originalLark);
assert.equal(multi[3], originalHeron);
assert.equal(applyCommand(editLines[1], "replace").row, 2);
assert.equal(applyCommand(editLines[2], "replace").row, 3);
assert.equal(applyCommand(editLines[3], "replace").row, 0);
assert.equal(multi[0].quantity, 0);
assert.equal(applyCommand(editLines[4], "replace").row, 0);
assert.equal(applyCommand(editLines[5], "replace").row, 1);
assert.deepEqual(
  multi.map((m) => m.unlistedMedicine.name),
  ["Demo Martin", "Demo Robin", "Demo Wren", "Demo Swift"],
);
assert.deepEqual(
  multi.map((m) => m.quantity),
  [7, 9, 8, 6],
);
const notes =
  "Precautions: Bring the symptom log. Advise note any changes. Recommended tests: Complete blood count. Recommend a ferritin blood test.";
applyCommand(notes, "notes");
assert.deepEqual(recordedAdvice, [
  "bring the symptom log",
  "Bring the symptom log\nnote any changes",
]);
assert.deepEqual(recordedTests, [
  "Complete blood count\na ferritin blood test",
]);
assert.equal(
  rx(
    "Update Missing Medicine to one tablet once daily for two days.",
    medicines,
    multi,
  ).kind,
  "invalid",
);
assert.equal(
  rx("Update Demo Martin to one tablet once daily for two days.", medicines, [
    multi[0],
    ...multi,
  ]).kind,
  "invalid",
);
assert.equal(
  rx(
    "Prescribe Demo Finch, one tablet twice daily before breakfast, and after dinner for three days.",
    medicines,
    [],
  ).item.quantity,
  6,
);
assert.equal(
  rx(
    "Update Dolo 650 to one tablet once daily after food for two days.",
    medicines,
    [{ ...blankItem, medicineId: "dolo" }],
  ).item.medicineId,
  "dolo",
);
console.log(
  "PASS four different medicines, per-meal instructions, six targeted edits, partial replacement and completion, precautions, and two blood tests",
);

const crocin = {
  id: "crocin",
  name: "Crocin 500",
  salt: "Paracetamol",
  strength: "500 mg",
  qty: 0,
  stockTracked: 1,
};
const calpol = {
  id: "calpol",
  name: "Calpol 500",
  salt: "Paracetamol",
  strength: "500 mg",
  qty: 40,
  stockTracked: 1,
};
const inventory = [...medicines, crocin, calpol];
assert.equal(
  pharmacy("How many Cetzine tablets are in stock?", inventory)?.medicine.id,
  "cetzine",
);
assert.equal(
  pharmacy("How many tablets of Cetzine do we have in stock today?", inventory)
    ?.medicine.id,
  "cetzine",
);
assert.equal(
  pharmacy("Is Dolo 650 tablet available?", inventory)?.medicine.id,
  "dolo",
);
assert.equal(
  pharmacy("Order 10 tablets of Dolo 650.", inventory)?.quantity,
  10,
);
assert.equal(pharmacy("Order 1 unit of Dolo 650.", inventory)?.quantity, 1);
assert.equal(
  pharmacy("Request 0 units of Dolo 650.", inventory)?.message,
  "Enter a whole stock quantity from 1 to 10,000.",
);
assert.equal(
  pharmacy("Order 10,001 units of Dolo 650.", inventory)?.kind,
  "missing",
);
assert.equal(
  pharmacy("Order 1,000 units of Dolo 650.", inventory)?.quantity,
  1000,
);
assert.equal(
  pharmacy("Order 10001 units of Dolo 650.", inventory)?.kind,
  "missing",
);
assert.equal(
  pharmacy("Order 2 units of paracetamol.", inventory)?.kind,
  "missing",
);
assert.equal(
  pharmacy("Order 2 units of Unrecorded Demo.", inventory)?.kind,
  "missing",
);
assert.equal(
  pharmacy("Order 2 units of Dolo 650 600 mg.", inventory)?.kind,
  "missing",
);
assert.equal(
  pharmacy("Dispense Rahul Verma’s prescription.", inventory)?.patient,
  "Rahul Verma",
);
assert.equal(
  pharmacy("Dispense medicines for Rahul Verma.", inventory)?.patient,
  "Rahul Verma",
);
assert.equal(
  pharmacy("Do we have Paracetamol in stock?", inventory)?.kind,
  "ingredient",
);
assert.deepEqual(
  pharmacy("Do we have Paracetamol in stock?", inventory)?.matches.map(
    (m) => m.id,
  ),
  ["dolo", "crocin", "calpol"],
);
assert.equal(
  pharmacy("Check for Unrecorded Demo.", inventory)?.name,
  "Unrecorded Demo",
);
console.log(
  "PASS pharmacy wording: ingredient results, exact zero-stock name with tablet suffix, count question, stock order, errors and named dispensing",
);

assert.equal(
  pharmacy("Check Dolo 650 availability.", inventory)?.medicine.id,
  "dolo",
);
assert.equal(
  pharmacy("Check Cetzine stock now.", inventory)?.medicine.id,
  "cetzine",
);
assert.equal(
  pharmacy("Order 1.5 tablets of Dolo 650.", inventory)?.kind,
  "missing",
);
assert.equal(
  pharmacy("Request -2 units of Dolo 650.", inventory)?.kind,
  "missing",
);
console.log(
  "PASS short availability questions and invalid fractional or negative orders",
);
