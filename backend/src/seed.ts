import type { SqliteDatabase } from "./db";

export function seedDemoData(db: SqliteDatabase): void {
  const today = new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 10);
  const seed = db.transaction(() => {
    const insertDoctor = db.prepare(
      "INSERT OR IGNORE INTO doctors (id, name, specialty) VALUES (?, ?, ?)",
    );
    [
      ["doctor-sharma", "Dr. Sharma", "General Physician"],
      ["doctor-iyer", "Dr. Iyer", "General Physician"],
      ["doctor-reddy", "Dr. Reddy", "General Physician"],
    ].forEach((doctor) => insertDoctor.run(...doctor));

    const insertPatient = db.prepare(
      "INSERT OR IGNORE INTO patients (id, name, phone, age, sex) VALUES (?, ?, ?, ?, ?)",
    );
    [
      ["patient-rahul-verma", "Rahul Verma", "9000000201", 34, "Male"],
      ["patient-rahul-nair", "Rahul Nair", "9000000202", 29, "Male"],
      ["patient-priya-menon", "Priya Menon", "9000000203", 32, "Female"],
      ["patient-sana-khan", "Sana Khan", "9000000204", 26, "Female"],
    ].forEach((patient) => insertPatient.run(...patient));

    const insertMedicine = db.prepare(
      `INSERT OR IGNORE INTO medicines
        (id, name, active_ingredient, strength, form, quantity_on_hand)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );
    [
      ["medicine-crocin-500", "Crocin 500", "Paracetamol", "500 mg", "Tablet", 0],
      ["medicine-calpol-500", "Calpol 500", "Paracetamol", "500 mg", "Tablet", 40],
      ["medicine-dolo-650", "Dolo 650", "Paracetamol", "650 mg", "Tablet", 0],
      ["medicine-cetzine", "Cetzine", "Cetirizine", "10 mg", "Tablet", 80],
      ["medicine-zosert-50", "Zosert 50", "Sertraline", "50 mg", "Tablet", 30],
    ].forEach((medicine) => insertMedicine.run(...medicine));

    db.prepare(
      `INSERT OR IGNORE INTO appointments
        (id, patient_id, doctor_id, scheduled_at, session, status)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(
      "appointment-priya-menon-demo",
      "patient-priya-menon",
      "doctor-sharma",
      `${today}T13:00:00+05:30`,
      "1 PM–6 PM",
      "confirmed",
    );
  });

  seed();
}
