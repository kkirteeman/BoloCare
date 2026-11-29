const assert = require("node:assert/strict");
const { mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { createApp } = require("../dist/app.js");
const { initializeDatabase, openDatabase } = require("../dist/db.js");
const { seedDemoData } = require("../dist/seed.js");

async function startApi(databasePath) {
  const db = openDatabase(databasePath);
  initializeDatabase(db, path.resolve(process.cwd(), "migrations"));
  seedDemoData(db);
  const server = createApp(db, ["http://localhost:8443"]).listen(0, "127.0.0.1");
  await new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  return {
    db,
    server,
    baseUrl: `http://127.0.0.1:${server.address().port}/api`,
    async close() {
      await new Promise((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
      db.close();
    },
  };
}

async function request(baseUrl, path, options = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers: {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...options.headers,
    },
  });
  return { response, body: await response.json() };
}

test("patient, doctor, and appointment APIs validate, prevent conflicts, cancel, and persist", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "bolocare-api-"));
  const databasePath = path.join(directory, "api.sqlite");
  let api = await startApi(databasePath);

  try {
    const patientPayload = {
      name: "Test Patient",
      phone: "9000000999",
      age: 38,
      sex: "Other",
    };
    const registered = await request(api.baseUrl, "/patients", {
      method: "POST",
      body: JSON.stringify(patientPayload),
    });
    assert.equal(registered.response.status, 201);
    assert.equal(registered.body.created, true);
    const patientId = registered.body.patient.id;

    const duplicate = await request(api.baseUrl, "/patients", {
      method: "POST",
      body: JSON.stringify({ ...patientPayload, name: "Different Name" }),
    });
    assert.equal(duplicate.response.status, 200);
    assert.equal(duplicate.body.created, false);
    assert.equal(duplicate.body.patient.id, patientId);
    assert.equal(duplicate.body.patient.name, "Test Patient");
    const patientDetails = await request(api.baseUrl, `/patients/${patientId}`);
    assert.equal(patientDetails.response.status, 200);
    assert.equal(patientDetails.body.patient.phone, patientPayload.phone);

    const search = await request(api.baseUrl, "/patients?search=9000000999");
    assert.equal(search.response.status, 200);
    assert.equal(search.body.patients.length, 1);
    assert.equal(search.body.patients[0].id, patientId);
    const nameSearch = await request(api.baseUrl, "/patients?search=Test%20Patient");
    assert.equal(nameSearch.body.patients[0].id, patientId);

    const doctorList = await request(api.baseUrl, "/doctors?date=2030-06-15");
    assert.equal(doctorList.body.doctors.length, 3);
    const doctor = await request(api.baseUrl, "/doctors/doctor-sharma?date=2030-06-15");
    assert.equal(doctor.body.doctor.name, "Dr. Sharma");
    assert.deepEqual(
      doctor.body.doctor.availableSessions.map((session) => session.label),
      ["9 AM–1 PM", "1 PM–6 PM"],
    );
    const appointmentPayload = {
      patientId,
      doctorId: "doctor-sharma",
      date: "2030-06-15",
      session: "1 PM–6 PM",
    };
    const newPatient = { ...patientPayload, name: "Walk-in Patient", phone: "9000000987" };
    const newBooking = { ...appointmentPayload, patientId: undefined, patient: newPatient };
    const failedBooking = await request(api.baseUrl, "/appointments", {
      method: "POST",
      body: JSON.stringify({ ...newBooking, doctorId: "missing-doctor" }),
    });
    assert.equal(failedBooking.response.status, 404);
    const rolledBackPatient = await request(api.baseUrl, `/patients?search=${newPatient.phone}`);
    assert.deepEqual(rolledBackPatient.body.patients, []);

    const walkIn = await request(api.baseUrl, "/appointments", {
      method: "POST",
      body: JSON.stringify({ ...newBooking, date: "2030-06-16" }),
    });
    assert.equal(walkIn.response.status, 201);
    assert.equal(walkIn.body.appointment.patient.phone, newPatient.phone);
    const returningPatient = await request(api.baseUrl, "/appointments", {
      method: "POST",
      body: JSON.stringify({ ...newBooking, date: "2030-06-17" }),
    });
    assert.equal(returningPatient.response.status, 201);
    assert.equal(returningPatient.body.appointment.patient.id, walkIn.body.appointment.patient.id);
    const mismatchedPatient = await request(api.baseUrl, "/appointments", {
      method: "POST",
      body: JSON.stringify({ ...newBooking, patientId }),
    });
    assert.equal(mismatchedPatient.response.status, 409);
    assert.match(mismatchedPatient.body.error, /patient details differ/i);

    const booked = await request(api.baseUrl, "/appointments", {
      method: "POST",
      body: JSON.stringify(appointmentPayload),
    });
    assert.equal(booked.response.status, 201);
    assert.equal(booked.body.appointment.patient.id, patientId);
    assert.equal(booked.body.appointment.doctor.name, "Dr. Sharma");
    assert.equal(booked.body.appointment.status, "confirmed");
    const appointmentId = booked.body.appointment.id;

    const occupied = await request(api.baseUrl, "/appointments", {
      method: "POST",
      body: JSON.stringify({ ...appointmentPayload, doctorId: "doctor-iyer" }),
    });
    assert.equal(occupied.response.status, 409);
    assert.match(occupied.body.error, /already has an active appointment/i);

    api.db.prepare("UPDATE doctors SET is_active = 0 WHERE id = ?").run("doctor-iyer");
    const inactiveDoctor = await request(
      api.baseUrl,
      "/doctors/doctor-iyer?date=2030-06-15",
    );
    assert.equal(inactiveDoctor.body.doctor.availableSessions[0].available, false);

    const unavailable = await request(api.baseUrl, "/appointments", {
      method: "POST",
      body: JSON.stringify({ ...appointmentPayload, session: "7 PM–8 PM" }),
    });
    assert.equal(unavailable.response.status, 409);
    assert.match(unavailable.body.error, /session is unavailable/i);
    const unavailableDoctor = await request(api.baseUrl, "/appointments", {
      method: "POST",
      body: JSON.stringify({
        ...appointmentPayload,
        patientId: "patient-rahul-verma",
        doctorId: "doctor-iyer",
      }),
    });
    assert.equal(unavailableDoctor.response.status, 409);
    assert.match(unavailableDoctor.body.error, /not accepting appointments/i);
    api.db.prepare("UPDATE doctors SET is_active = 1 WHERE id = ?").run("doctor-iyer");

    const byPatient = await request(api.baseUrl, `/appointments?patientId=${patientId}`);
    assert.equal(byPatient.body.appointments.length, 1);
    const byDoctorAndDate = await request(
      api.baseUrl,
      "/appointments?doctorId=doctor-sharma&date=2030-06-15",
    );
    assert.equal(byDoctorAndDate.body.appointments.length, 1);

    const cancelled = await request(api.baseUrl, `/appointments/${appointmentId}/cancel`, {
      method: "POST",
    });
    assert.equal(cancelled.response.status, 200);
    assert.equal(cancelled.body.appointment.status, "cancelled");

    const afterCancellation = await request(api.baseUrl, "/appointments", {
      method: "POST",
      body: JSON.stringify({ ...appointmentPayload, doctorId: "doctor-iyer" }),
    });
    assert.equal(afterCancellation.response.status, 201);
    const persistedAppointmentId = afterCancellation.body.appointment.id;

    const editedDetails = { ...patientPayload, name: "Updated Test Patient", age: 39 };
    const putPatient = (changes) => request(api.baseUrl, `/patients/${patientId}`, {
      method: "PUT",
      body: JSON.stringify({ ...editedDetails, expectedUpdatedAt: registered.body.patient.updatedAt, ...changes }),
    });
    const duplicateEdit = await putPatient({ phone: "9000000201" });
    assert.equal(duplicateEdit.response.status, 409);
    assert.match(duplicateEdit.body.error, /another patient/);
    const invalidEdit = await putPatient({ age: 121 });
    assert.equal(invalidEdit.response.status, 400);
    const edited = await putPatient({});
    assert.equal(edited.response.status, 200);
    assert.equal(edited.body.patient.id, patientId);
    assert.equal(edited.body.patient.name, editedDetails.name);
    assert.notEqual(edited.body.patient.updatedAt, registered.body.patient.updatedAt);
    assert.equal((await putPatient({ name: "Stale edit" })).response.status, 409);

    await api.close();
    api = await startApi(databasePath);

    const persistedPatient = await request(api.baseUrl, `/patients/${patientId}`);
    assert.equal(persistedPatient.response.status, 200);
    assert.equal(persistedPatient.body.patient.name, editedDetails.name);
    assert.equal(persistedPatient.body.patient.age, editedDetails.age);
    const persistedAppointment = await request(
      api.baseUrl,
      `/appointments/${persistedAppointmentId}`,
    );
    assert.equal(persistedAppointment.response.status, 200);
    assert.equal(persistedAppointment.body.appointment.status, "confirmed");
    assert.equal(persistedAppointment.body.appointment.doctor.name, "Dr. Iyer");
    assert.equal(persistedAppointment.body.appointment.patient.id, patientId);
    assert.equal(persistedAppointment.body.appointment.patient.name, editedDetails.name);
    const persistedCancellation = await request(api.baseUrl, `/appointments/${appointmentId}`);
    assert.equal(persistedCancellation.body.appointment.status, "cancelled");
  } finally {
    await api.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
