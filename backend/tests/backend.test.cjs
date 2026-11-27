const assert = require("node:assert/strict");
const { mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { createApp } = require("../dist/app.js");
const { initializeDatabase, openDatabase } = require("../dist/db.js");
const { seedDemoData } = require("../dist/seed.js");

test("initializes and seeds SQLite, enforces foreign keys, and serves health check", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "bolocare-backend-"));
  const db = openDatabase(path.join(directory, "test.sqlite"));
  let server;

  try {
    const migrationsPath = path.resolve(process.cwd(), "migrations");
    initializeDatabase(db, migrationsPath);
    initializeDatabase(db, migrationsPath);
    seedDemoData(db);
    seedDemoData(db);

    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM doctors").get().count, 3);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM patients").get().count, 4);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM medicines").get().count, 4);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM appointments").get().count, 1);

    const demoAppointment = db
      .prepare(
        `SELECT patients.name AS patient, doctors.name AS doctor
         FROM appointments
         JOIN patients ON patients.id = appointments.patient_id
         JOIN doctors ON doctors.id = appointments.doctor_id
         WHERE appointments.id = ?`,
      )
      .get("appointment-priya-menon-demo");
    assert.deepEqual(demoAppointment, { patient: "Priya Menon", doctor: "Dr. Sharma" });
    assert.throws(() => {
      db.prepare(
        `INSERT INTO appointments
          (id, patient_id, doctor_id, scheduled_at, session)
         VALUES (?, ?, ?, ?, ?)`,
      ).run("appointment-invalid-fk", "missing-patient", "doctor-sharma", "2026-01-01", "test");
    }, /FOREIGN KEY constraint failed/);
    assert.throws(() => {
      db.prepare(
        `INSERT INTO prescription_items
          (id, prescription_id, medicine_id, dosage, frequency, duration, quantity)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        "prescription-item-invalid-fk",
        "missing-prescription",
        "medicine-crocin-500",
        "1 tablet",
        "Once daily",
        "1 day",
        1,
      );
    }, /FOREIGN KEY constraint failed/);

    db.prepare("INSERT INTO prescriptions (id, appointment_id) VALUES (?, ?)").run(
      "prescription-demo-test",
      "appointment-priya-menon-demo",
    );
    db.prepare(
      `INSERT INTO prescription_items
        (id, prescription_id, medicine_id, dosage, frequency, duration, quantity)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      "prescription-item-demo-test",
      "prescription-demo-test",
      "medicine-crocin-500",
      "1 tablet",
      "Once daily",
      "1 day",
      1,
    );
    db.prepare(
      `INSERT INTO inventory_movements
        (id, medicine_id, movement_type, quantity_change, reason)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(
      "inventory-movement-demo-test",
      "medicine-crocin-500",
      "dispense",
      -1,
      "Foreign-key relationship test",
    );
    db.prepare(
      `INSERT INTO dispensing_records
        (id, prescription_id, prescription_item_id, inventory_movement_id, quantity_dispensed)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(
      "dispensing-record-demo-test",
      "prescription-demo-test",
      "prescription-item-demo-test",
      "inventory-movement-demo-test",
      1,
    );
    assert.equal(
      db
        .prepare(
          `SELECT COUNT(*) AS count
           FROM dispensing_records
           JOIN prescriptions ON prescriptions.id = dispensing_records.prescription_id
           JOIN prescription_items ON prescription_items.id = dispensing_records.prescription_item_id
           JOIN inventory_movements ON inventory_movements.id = dispensing_records.inventory_movement_id`,
        )
        .get().count,
      1,
    );

    const app = createApp(db, ["http://localhost:8443"]);
    server = app.listen(0, "127.0.0.1");
    await new Promise((resolve, reject) => {
      server.once("listening", resolve);
      server.once("error", reject);
    });

    const address = server.address();
    const response = await fetch(`http://127.0.0.1:${address.port}/api/health`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("access-control-allow-origin"), null);
    assert.equal((await response.json()).status, "ok");

    const corsResponse = await fetch(`http://127.0.0.1:${address.port}/api/health`, {
      headers: { Origin: "http://localhost:8443" },
    });
    assert.equal(corsResponse.status, 200);
    assert.equal(corsResponse.headers.get("access-control-allow-origin"), "http://localhost:8443");
  } finally {
    if (server) {
      await new Promise((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
