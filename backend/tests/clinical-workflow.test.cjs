const assert = require("node:assert/strict");
const { once } = require("node:events");
const { mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { createApp } = require("../dist/app.js");
const { initializeDatabase, openDatabase } = require("../dist/db.js");
const { seedDemoData } = require("../dist/seed.js");

test("booking, draft, exact doctor approval, dispensing and reset share SQLite", async (t) => {
  const directory = mkdtempSync(path.join(tmpdir(), "bolocare-workflow-"));
  const databasePath = path.join(directory, "demo.sqlite");
  const db = openDatabase(databasePath);
  initializeDatabase(db);
  seedDemoData(db);
  const server = createApp(db, [], true).listen(0, "127.0.0.1");
  t.after(async () => {
    await new Promise((resolve) => {
      server.close(resolve);
      server.closeAllConnections();
    });
    db.close();
    rmSync(directory, { recursive: true, force: true });
  });
  await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port + "/api";
  async function request(route, status, method = "GET", body) {
    const response = await fetch(base + route, {
      method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const payload = await response.json();
    assert.equal(response.status, status, method + " " + route + " " + JSON.stringify(payload));
    return payload;
  }
  const tomorrow = new Date(Date.now() + (24 * 60 + 330) * 60 * 1000).toISOString().slice(0, 10);
  const patient = (await request("/patients", 201, "POST", {
    name: "Rahul Verma", phone: "0000009878", age: 34, sex: "Male",
  })).patient;
  const schedule = { doctorId: "doctor-sharma", date: tomorrow, session: "morning" };
  await request("/appointments", 409, "POST", { ...schedule, patientId: patient.id, date: "2000-01-01" });
  const appointment = (await request("/appointments", 201, "POST", { ...schedule, patientId: patient.id })).appointment;
  const byDoctor = await request("/appointments?doctorId=doctor-sharma&date=" + tomorrow, 200);
  assert.equal(byDoctor.appointments[0].patient.id, patient.id);
  assert.equal(byDoctor.appointments[0].id, appointment.id);

  const crocin = "medicine-crocin-500";
  const calpol = "medicine-calpol-500";
  const cetzine = "medicine-cetzine";
  const otherCandidate = "medicine-demo-alternative";
  db.prepare("INSERT INTO medicines (id, name, active_ingredient, strength, form, quantity_on_hand) " +
    "VALUES (?, 'Fictional alternative', 'Paracetamol', '500 mg', 'Tablet', 20)").run(otherCandidate);
  const line = { medicineId: crocin, dosage: "1 tablet", frequency: "Once daily", duration: "2 days", quantity: 2 };
  const secondLine = { ...line, medicineId: cetzine };
  const draft = { doctorId: schedule.doctorId, revision: 0, advice: "Demo instructions", tests: "", items: [line, secondLine] };
  const draftPath = "/appointments/" + appointment.id + "/prescription";
  await request(draftPath, 400, "PUT", { ...draft, items: [{ ...line, dosage: "12 tablets" }] });
  await request(draftPath, 400, "PUT", { ...draft, items: [{ ...line, quantity: 3 }] });
  await request(draftPath, 403, "PUT", { ...draft, doctorId: "doctor-iyer" });
  const saved = (await request(draftPath, 200, "PUT", draft)).prescription;
  assert.equal((await request("/workflow", 200)).prescriptions.length, 0, "pharmacy does not receive drafts");
  assert.equal((await request("/workflow?role=doctor&doctorId=doctor-iyer", 200)).prescriptions.length, 0);
  assert.equal((await request("/workflow?role=doctor&doctorId=doctor-sharma", 200)).prescriptions[0].id, saved.id);
  const corrected = (await request(draftPath, 200, "PUT", {
    ...draft, revision: saved.revision, items: [{ ...line, duration: "3 days", quantity: 3 }, secondLine],
  })).prescription;
  await request(draftPath, 409, "PUT", { ...draft, revision: saved.revision });
  const pathToPrescription = "/prescriptions/" + saved.id;
  const approval = { doctorId: schedule.doctorId, revision: corrected.revision, confirmed: true };
  await request(pathToPrescription + "/approve", 409, "POST", { ...approval, confirmed: false });
  await request(pathToPrescription + "/approve", 409, "POST", { ...approval, revision: saved.revision });
  await request(pathToPrescription + "/approve", 403, "POST", { ...approval, doctorId: "doctor-iyer" });
  await request(pathToPrescription + "/approve", 200, "POST", approval);
  await request(draftPath, 409, "PUT", { ...draft, revision: corrected.revision });
  await request("/appointments/" + appointment.id + "/cancel", 409, "POST");

  const lines = corrected.items.map((item) => ({ id: item.id, medicineId: item.medicineId }));
  const dispensePath = pathToPrescription + "/dispense";
  const substitutionPath = pathToPrescription + "/items/" + lines[0].id + "/substitutions";
  await request(dispensePath, 409, "POST", { confirmed: true, items: lines });
  await request(substitutionPath, 409, "POST", { medicineId: cetzine });
  const substitution = (await request(substitutionPath, 200, "POST", { medicineId: calpol })).substitution;
  await request(substitutionPath, 409, "POST", { medicineId: otherCandidate });
  const decisionPath = "/substitutions/" + substitution.id + "/decision";
  const decision = { doctorId: schedule.doctorId, confirmed: true, medicineId: calpol, decision: "approved" };
  await request(dispensePath, 409, "POST", { confirmed: true, items: lines });
  await request(decisionPath, 403, "POST", { ...decision, doctorId: "doctor-iyer" });
  await request(decisionPath, 409, "POST", { ...decision, medicineId: otherCandidate });
  await request(decisionPath, 200, "POST", decision);
  const exact = [{ ...lines[0], medicineId: calpol }, lines[1]];
  await request(dispensePath, 409, "POST", {
    confirmed: true, items: [{ ...lines[0], medicineId: otherCandidate }, lines[1]],
  });

  const stock = (id) => db.prepare("SELECT quantity_on_hand AS qty FROM medicines WHERE id = ?").get(id).qty;
  db.prepare("UPDATE medicines SET quantity_on_hand = 1 WHERE id = ?").run(cetzine);
  await request(dispensePath, 409, "POST", { confirmed: true, items: exact });
  assert.equal(stock(calpol), 40, "stock for an earlier item must roll back");
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM inventory_movements").get().count, 0);
  const supply = await request("/stock-requests", 201, "POST", { medicineId: cetzine, quantity: 5 });
  const receipt = "/stock-requests/" + supply.id + "/receive";
  assert.equal(stock(cetzine), 1);
  await request(receipt, 400, "POST", { confirmed: false });
  await request(receipt, 200, "POST", { confirmed: true });
  assert.equal((await request(receipt, 200, "POST", { confirmed: true })).alreadyReceived, true);
  assert.equal(stock(cetzine), 6);
  const attempts = await Promise.all([
    request(dispensePath, 200, "POST", { confirmed: true, items: exact }),
    request(dispensePath, 200, "POST", { confirmed: true, items: exact }),
  ]);
  assert.deepEqual(attempts.map((attempt) => attempt.alreadyDispensed).sort(), [false, true]);
  assert.equal(stock(calpol), 37);
  assert.equal(stock(crocin), 0);
  assert.equal(stock(cetzine), 4);
  assert.equal(stock(otherCandidate), 20);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM dispensing_records").get().count, 2);
  const reopened = openDatabase(databasePath);
  try {
    assert.equal(reopened.prepare("SELECT status FROM prescriptions WHERE id = ?").get(saved.id).status, "dispensed");
    assert.equal(reopened.prepare("SELECT status FROM appointments WHERE id = ?").get(appointment.id).status, "completed");
  } finally {
    reopened.close();
  }

  const rescheduled = (await request("/appointments", 201, "POST", {
    ...schedule, patientId: patient.id, session: "afternoon",
  })).appointment;
  const updated = (await request("/appointments/" + rescheduled.id + "/reschedule", 200, "POST", {
    ...schedule, doctorId: "doctor-iyer", session: "afternoon",
  })).appointment;
  assert.equal(updated.id, rescheduled.id);
  assert.equal(updated.doctorId, "doctor-iyer");
  await request("/appointments/" + updated.id + "/cancel", 200, "POST");
  const history = await request("/appointments?patientId=" + patient.id, 200);
  assert.deepEqual(history.appointments.map((entry) => entry.status).sort(), ["cancelled", "completed"]);
  await request("/demo/reset", 400, "POST", { confirmation: "" });
  await request("/demo/reset", 200, "POST", { confirmation: "RESET DEMO" });
  const workspace = await request("/workflow", 200);
  assert.equal(workspace.prescriptions.length, 0);
  assert.equal(workspace.substitutions.length, 0);
  assert.equal(workspace.supplies.length, 0);
  assert.equal(stock(calpol), 40);
  await request("/patients/" + patient.id, 404);
});
