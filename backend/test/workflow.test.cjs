const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { openDatabase, initializeDatabase } = require("../src/db.ts");
const { seedDemoData } = require("../src/seed.ts");
const { createApp } = require("../src/app.ts");
const migrations = path.resolve(__dirname, "../migrations");
const db = openDatabase(":memory:");
const migrationCopy = fs.mkdtempSync(
  path.join(require("os").tmpdir(), "bolocare-migrations-"),
);
for (const name of fs
  .readdirSync(migrations)
  .filter((name) => !name.startsWith("004")))
  fs.copyFileSync(path.join(migrations, name), path.join(migrationCopy, name));
Date.now = () => Date.parse("2026-12-01T17:00:00Z");
initializeDatabase(db, migrationCopy);
seedDemoData(db);
initializeDatabase(db, migrations);
seedDemoData(db);
assert.equal(
  db.prepare("select count(*) as n from schema_migrations").get().n,
  4,
);
const server = createApp(db, [], true, true).listen(0, "127.0.0.1", run);
const sharma = "doctor-sharma",
  iyer = "doctor-iyer",
  rahul = "patient-rahul-verma",
  priya = "appointment-priya-menon-demo";
const cetzine = "medicine-cetzine",
  crocin = "medicine-crocin-500",
  calpol = "medicine-calpol-500",
  dolo = "medicine-dolo-650";
const today = "2026-12-01",
  tomorrow = "2026-12-02";
const line = (medicineId, fields = {}) => ({
  medicineId,
  dosage: "1 tablet",
  frequency: "Once daily",
  food: "After food",
  duration: "3 days",
  quantity: 3,
  ...fields,
});
async function api(
  method,
  url,
  expected = 200,
  body,
  headers = {},
  port = server.address().port,
) {
  const response = await fetch("http://127.0.0.1:" + port + "/api" + url, {
    method,
    headers: { "Content-Type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json();
  assert.equal(
    response.status,
    expected,
    method + " " + url + " " + JSON.stringify(data),
  );
  return data;
}
const get = (url, status) => api("GET", url, status);
const post = (url, body, status) => api("POST", url, status, body);
const workspace = (role = "pharmacy", doctor = sharma) =>
  get(
    "/workflow?role=" + role + (role === "doctor" ? "&doctorId=" + doctor : ""),
  );
const qty = async (id) =>
  (await workspace()).medicines.find((m) => m.id === id).qty;
const rx = (appt, items, revision = 0, status = 200, doctorId = sharma) =>
  api("PUT", "/appointments/" + appt + "/prescription", status, {
    doctorId,
    items,
    revision,
    advice: "Rest",
    tests: "Blood test",
  });
const approve = (p, status, doctorId = sharma, confirmed = true) =>
  post(
    "/prescriptions/" + p.id + "/approve",
    { doctorId, confirmed, revision: p.revision },
    status,
  );
const dispense = (
  p,
  status,
  medicineId = p.items[0].medicineId,
  confirmed = true,
) =>
  post(
    "/prescriptions/" + p.id + "/dispense",
    { confirmed, items: p.items.map((item) => ({ id: item.id, medicineId })) },
    status,
  );
const book = (
  patientId,
  session,
  date = today,
  doctorId = sharma,
  status = 201,
) => post("/appointments", { patientId, doctorId, date, session }, status);
async function run() {
  try {
    assert.equal((await get("/health")).database, "ok");
    assert.equal(
      (
        await api("GET", "/health", 403, undefined, {
          Origin: "http://localhost:9999",
        })
      ).error !== undefined,
      true,
    );
    assert.equal((await get("/patients")).total, 4);
    assert.equal(
      (await get("/patients?search=9000000201")).patients[0].id,
      rahul,
    );
    const profile = {
      name: "Asha Demo",
      phone: "9000000911",
      age: 30,
      sex: "Female",
    };
    const created = await post("/patients", profile, 201);
    assert.equal(created.created, true);
    const patient = created.patient;
    assert.equal(
      (await post("/patients", { ...profile, name: "Duplicate" })).patient.id,
      patient.id,
    );
    await post("/patients", { ...profile, phone: "555" }, 400);
    await api("PUT", "/patients/" + patient.id, 409, {
      ...profile,
      phone: "9000000201",
      expectedUpdatedAt: patient.updatedAt,
    });
    const edited = await api("PUT", "/patients/" + patient.id, 200, {
      ...profile,
      age: 31,
      expectedUpdatedAt: patient.updatedAt,
    });
    assert.equal(edited.patient.age, 31);
    await api("PUT", "/patients/" + patient.id, 409, {
      ...profile,
      expectedUpdatedAt: patient.updatedAt,
    });
    assert.equal(
      (await get("/patients/" + patient.id)).patient.name,
      "Asha Demo",
    );
    console.log(
      "PASS health, migration from existing database, registration, duplicate phone, search, edit and stale edit",
    );
    const { doctor } = await get("/doctors/" + sharma + "?date=" + today);
    assert.equal(doctor.availableSessions.length, 2);
    assert.ok(doctor.availableSessions.every((s) => s.available));
    const morning = (await book(rahul, "morning")).appointment;
    const afternoon = (await book(rahul, "afternoon")).appointment;
    await book(rahul, "morning", today, iyer, 409);
    await book(rahul, "morning", "2026-11-30", sharma, 409);
    const moved = (
      await post("/appointments/" + afternoon.id + "/reschedule", {
        doctorId: iyer,
        date: tomorrow,
        session: "afternoon",
      })
    ).appointment;
    assert.equal(moved.id, afternoon.id);
    assert.equal(
      (await get("/appointments?doctorId=" + iyer + "&date=" + tomorrow))
        .appointments.length,
      1,
    );
    assert.equal(
      (
        await api("PATCH", "/appointments/" + morning.id, 200, {
          status: "waiting",
        })
      ).appointment.status,
      "waiting",
    );
    assert.equal(
      (await post("/appointments/" + afternoon.id + "/cancel", {})).appointment
        .status,
      "cancelled",
    );
    await post("/appointments/" + afternoon.id + "/cancel", {}, 409);
    const strictServer = createApp(db, [], false, false).listen(0, "127.0.0.1");
    if (!strictServer.listening)
      await new Promise((resolve) => strictServer.once("listening", resolve));
    try {
      const port = strictServer.address().port;
      const closed = await api(
        "GET",
        "/doctors/" + sharma + "?date=" + today,
        200,
        undefined,
        {},
        port,
      );
      assert.ok(closed.doctor.availableSessions.every((s) => !s.available));
      const open = await api(
        "GET",
        "/doctors/" + sharma + "?date=" + tomorrow,
        200,
        undefined,
        {},
        port,
      );
      assert.ok(open.doctor.availableSessions.every((s) => s.available));
      await api(
        "POST",
        "/demo/reset",
        403,
        { confirmation: "RESET DEMO" },
        {},
        port,
      );
    } finally {
      strictServer.close();
    }
    console.log(
      "PASS both after-hours slots, strict-mode times, duplicate appointment, past date, reschedule, wait, cancel and filtered queue",
    );
    const before = await qty(cetzine);
    const p = (await rx(morning.id, [line(cetzine)])).prescription;
    assert.equal(p.advice, "Rest");
    assert.equal(p.tests, "Blood test");
    assert.equal((await workspace("pharmacy")).prescriptions.length, 0);
    assert.equal((await workspace("doctor", iyer)).prescriptions.length, 0);
    assert.ok(
      (await workspace("doctor")).prescriptions.some(
        (entry) => entry.id === p.id,
      ),
    );
    await rx(morning.id, [line(cetzine)], 0, 409);
    await approve(p, 403, iyer);
    await approve(p, 409, sharma, false);
    await dispense(p, 409);
    const editedRx = (await rx(morning.id, [line(cetzine)], p.revision))
      .prescription;
    assert.equal(editedRx.revision, p.revision + 1);
    const approved = (await approve(editedRx)).prescription;
    await rx(morning.id, [line(cetzine)], approved.revision, 409);
    await post("/appointments/" + morning.id + "/cancel", {}, 409);
    assert.ok(
      (await workspace()).prescriptions.some((entry) => entry.id === p.id),
    );
    assert.equal((await dispense(approved)).alreadyDispensed, false);
    assert.equal((await dispense(approved)).alreadyDispensed, true);
    assert.equal(await qty(cetzine), before - 3);
    assert.equal(
      (await get("/appointments/" + morning.id)).appointment.status,
      "completed",
    );
    const temporaryDraft = (await rx(priya, [line(cetzine)])).prescription;
    await api("DELETE", "/prescriptions/" + temporaryDraft.id + "/draft", 409, {
      doctorId: sharma,
      revision: 0,
    });
    assert.equal(
      (
        await api(
          "DELETE",
          "/prescriptions/" + temporaryDraft.id + "/draft",
          200,
          { doctorId: sharma, revision: temporaryDraft.revision },
        )
      ).deleted,
      true,
    );
    console.log(
      "PASS doctor-only drafts, revision handling, delete draft, explicit approvals, medication stock deduction and idempotent dispense",
    );
    const subRx = (
      await approve((await rx(priya, [line(crocin)])).prescription)
    ).prescription;
    const subPath =
      "/prescriptions/" +
      subRx.id +
      "/items/" +
      subRx.items[0].id +
      "/substitutions";
    await dispense(subRx, 409);
    await post(subPath, { medicineId: dolo }, 409);
    const sub1 = (await post(subPath, { medicineId: calpol })).substitution;
    assert.equal(
      (await post(subPath, { medicineId: calpol })).substitution.id,
      sub1.id,
    );
    await dispense(subRx, 409, calpol);
    const decide = (id, decision, doctorId = sharma, status = 200) =>
      post(
        "/substitutions/" + id + "/decision",
        { doctorId, decision, confirmed: true, medicineId: calpol },
        status,
      );
    await decide(sub1.id, "approved", iyer, 403);
    await decide(sub1.id, "rejected");
    const sub2 = (await post(subPath, { medicineId: calpol })).substitution;
    await decide(sub2.id, "approved");
    await dispense(subRx, 409);
    assert.equal((await dispense(subRx, 200, calpol)).alreadyDispensed, false);
    assert.equal(await qty(calpol), 37);
    console.log(
      "PASS substitution eligibility, rejection, approval, explicit selection and correct stock deduction",
    );
    const next = (await book(patient.id, "afternoon")).appointment;
    const unlisted = line("", {
      unlistedMedicine: { name: "Paracetamol", strength: "" },
    });
    const listedZero = line(dolo);
    const untracked = (
      await approve((await rx(next.id, [unlisted, listedZero])).prescription)
    ).prescription;
    const invent = await workspace();
    const unlistedStock = invent.medicines.find(
      (m) =>
        m.id ===
        untracked.items.find((item) => item.medicineId.startsWith("unlisted-"))
          .medicineId,
    );
    assert.equal(unlistedStock.stockTracked, 0);
    assert.equal(unlistedStock.strength, "");
    await post(
      "/stock-requests",
      { medicineId: unlistedStock.id, quantity: 2 },
      409,
    );
    await api("POST", "/prescriptions/" + untracked.id + "/dispense", 409, {
      confirmed: true,
      items: untracked.items.map((item) => ({
        id: item.id,
        medicineId: item.medicineId,
      })),
    });
    const third = (await book(patient.id, "morning")).appointment;
    await rx(
      third.id,
      [
        line("", {
          unlistedMedicine: { name: "Demo Invalid", strength: "650 bananas" },
        }),
      ],
      0,
      400,
    );
    await rx(third.id, [line(cetzine, { quantity: 4 })], 0, 400);
    await rx(
      third.id,
      [line("", { unlistedMedicine: { name: "Dolo 650", strength: "" } })],
      0,
      409,
    );
    assert.equal(
      (
        await rx(third.id, [
          line("", {
            unlistedMedicine: { name: "Demo Extra", strength: "50 mg" },
          }),
        ])
      ).prescription.status,
      "draft",
    );
    const request = await post(
      "/stock-requests",
      { medicineId: dolo, quantity: 12 },
      201,
    );
    assert.equal((await workspace()).supplies[0].quantity, 12);
    await post(
      "/stock-requests/" + request.id + "/receive",
      { confirmed: false },
      400,
    );
    assert.equal(
      (
        await post("/stock-requests/" + request.id + "/receive", {
          confirmed: true,
        })
      ).alreadyReceived,
      false,
    );
    assert.equal(
      (
        await post("/stock-requests/" + request.id + "/receive", {
          confirmed: true,
        })
      ).alreadyReceived,
      true,
    );
    assert.equal(await qty(dolo), 12);
    await post("/demo/reset", { confirmation: "wrong" }, 400);
    await post("/demo/reset", { confirmation: "RESET DEMO" });
    assert.equal((await get("/patients")).total, 4);
    assert.equal((await get("/appointments")).appointments.length, 1);
    assert.equal(await qty(dolo), 0);
    assert.equal((await workspace()).supplies.length, 0);
    console.log(
      "PASS unlisted and zero-stock prescribing, optional strength, validation, stock request/receipt and demo reset",
    );

    const mixedAppointment = (await book(rahul, "morning")).appointment;
    const mixed = (
      await approve(
        (
          await rx(mixedAppointment.id, [
            line(cetzine, {
              food: "Before breakfast and after dinner",
              dosage: "2 tablets",
              frequency: "Twice daily",
              duration: "2 days",
              quantity: 8,
            }),
            line(dolo, {
              food: "After lunch",
              duration: "5 days",
              quantity: 5,
            }),
          ])
        ).prescription,
      )
    ).prescription;
    const mixedBody = {
      confirmed: true,
      items: mixed.items.map(({ id, medicineId }) => ({ id, medicineId })),
    };
    const dispensePath = "/prescriptions/" + mixed.id + "/dispense";
    await post(dispensePath, mixedBody, 409);
    assert.equal(await qty(cetzine), 80);
    assert.equal(await qty(dolo), 0);
    assert.equal(
      (await get("/appointments/" + mixedAppointment.id)).appointment.status,
      "confirmed",
    );
    const replenish = await post(
      "/stock-requests",
      { medicineId: dolo, quantity: 11 },
      201,
    );
    await post("/stock-requests/" + replenish.id + "/receive", {
      confirmed: true,
    });
    assert.equal((await post(dispensePath, mixedBody)).alreadyDispensed, false);
    assert.equal(await qty(cetzine), 72);
    assert.equal(await qty(dolo), 6);
    assert.equal(
      (await get("/appointments/" + mixedAppointment.id)).appointment.status,
      "completed",
    );
    assert.deepEqual(
      (await workspace()).prescriptions
        .find((p) => p.id === mixed.id)
        .items.map((x) => x.food),
      ["Before breakfast and after dinner", "After lunch"],
    );
    assert.equal((await post(dispensePath, mixedBody)).alreadyDispensed, true);
    assert.equal(await qty(cetzine), 72);
    assert.equal(await qty(dolo), 6);
    console.log(
      "PASS mixed-stock prescription: exact meal instructions persisted, failed dispense had no side effects, confirmed receipt and dispense updated both stocks once",
    );

    const bookingIdentity = {
      name: "Booking Fixture",
      phone: "9000000998",
      age: 42,
      sex: "Female",
    };
    const bookingInput = {
      doctorId: sharma,
      date: today,
      session: "morning",
      patient: bookingIdentity,
    };
    await post("/appointments", { ...bookingInput, patientId: rahul }, 409);
    const { appointment: registeredVisit } = await post(
      "/appointments",
      bookingInput,
      201,
    );
    const patientId = registeredVisit.patientId;
    assert.equal(registeredVisit.patient.name, bookingIdentity.name);
    await post("/appointments", { ...bookingInput, patientId: rahul }, 409);
    await post(
      "/appointments",
      { ...bookingInput, patient: { ...bookingIdentity, name: "Other Name" } },
      409,
    );
    await post(
      "/appointments",
      { ...bookingInput, patient: { ...bookingIdentity, age: 43 } },
      409,
    );
    await post(
      "/appointments",
      { ...bookingInput, patient: { ...bookingIdentity, sex: "Male" } },
      409,
    );
    const { appointment: existingVisit } = await post(
      "/appointments",
      { ...bookingInput, patientId, session: "afternoon" },
      201,
    );
    assert.equal(existingVisit.patientId, patientId);
    const rejectedPhone = "9000000999";
    await post(
      "/appointments",
      {
        ...bookingInput,
        date: "2026-11-30",
        patient: { ...bookingIdentity, phone: rejectedPhone },
      },
      409,
    );
    assert.equal(
      (await get("/patients?search=" + rejectedPhone)).patients.length,
      0,
    );
    console.log(
      "PASS atomic registration and booking, identity conflicts, and rollback",
    );
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    server.close();
    db.close();
    fs.rmSync(migrationCopy, { recursive: true, force: true });
  }
}
