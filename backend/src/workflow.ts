import { createHash, randomUUID } from "node:crypto";
import { Router } from "express";
import type { SqliteDatabase } from "./db";
import { AppError } from "./errors";
import { seedDemoData } from "./seed";

type Medicine = {
  id: string;
  name: string;
  salt: string;
  strength: string;
  form: string;
  qty: number;
  reorderLevel: number;
  stockTracked: 0 | 1;
};

type Item = {
  id: string;
  medicineId: string;
  dosage: string;
  frequency: string;
  duration: string;
  food: string;
  quantity: number;
};

type Prescription = {
  id: string;
  appointmentId: string;
  doctorId: string;
  status: string;
  appointmentStatus: string;
  approvedByDoctorId: string | null;
  revision: number;
  advice: string;
  tests: string;
};

type Substitution = {
  id: string;
  prescriptionId: string;
  itemId: string;
  originalMedicineId: string;
  proposedMedicineId: string;
  status: string;
  doctorId: string;
  decidedByDoctorId: string | null;
};

type Supply = { id: string; medicineId: string; quantity: number; status: string };

const frequencies: Record<string, number> = {
  "once daily": 1,
  "twice daily": 2,
  "three times daily": 3,
  "four times daily": 4,
};

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new AppError("A valid request is required.", 400);
  }
  return value as Record<string, unknown>;
}

function field(value: unknown, name: string, max = 120, optional = false): string {
  if (typeof value !== "string" || (!optional && !value.trim()) || value.trim().length > max) {
    throw new AppError(name + " is missing or invalid.", 400);
  }
  return value.trim();
}

function integer(value: unknown, name: string, min = 1, max = 10000): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new AppError(name + " must be a whole number between " + min + " and " + max + ".", 400);
  }
  return value;
}

function matchingMedicine(original: Medicine, proposed: Medicine) {
  return original.stockTracked === 1 && proposed.stockTracked === 1 &&
    original.id !== proposed.id && original.salt === proposed.salt &&
    original.strength === proposed.strength && original.form === proposed.form;
}

function validateItem(item: Omit<Item, "id">, medicine: Medicine) {
  const dose = /^([1-9]) tablets?$/i.exec(item.dosage);
  const days = /^([1-9]\d?) days?$/i.exec(item.duration);
  const times = frequencies[item.frequency.toLowerCase()];
  if (medicine.form.toLowerCase() !== "tablet" || !dose || !days || !times || Number(days[1]) > 90) {
    throw new AppError(
      "Review dose, frequency and duration. For this demo enter 1–9 whole tablets per dose, a supported daily frequency and 1–90 days.",
      400,
    );
  }
  if (item.quantity !== Number(dose[1]) * Number(days[1]) * times) {
    throw new AppError("The total quantity must equal the dose × daily frequency × days.", 400);
  }
}

export function createWorkflowRoutes(db: SqliteDatabase, resetEnabled: boolean): Router {
  const router = Router();
  const changedAt = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";
  const medicineSelect =
    "SELECT id, name, active_ingredient AS salt, strength, form, quantity_on_hand AS qty, reorder_level AS reorderLevel, stock_tracked AS stockTracked FROM medicines";
  const prescriptionSelect = [
    "SELECT p.id, p.appointment_id AS appointmentId, a.doctor_id AS doctorId,",
    "p.status, a.status AS appointmentStatus, p.approved_by_doctor_id AS approvedByDoctorId,",
    "p.revision, p.advice, p.recommended_tests AS tests FROM prescriptions p",
    "JOIN appointments a ON a.id = p.appointment_id",
  ].join(" ");
  const itemSelect = [
    "SELECT id, medicine_id AS medicineId, dosage, frequency, duration, food_instructions AS food, quantity",
    "FROM prescription_items WHERE prescription_id = ? ORDER BY rowid",
  ].join(" ");
  const substitutionSelect = [
    "SELECT s.id, s.prescription_id AS prescriptionId, s.prescription_item_id AS itemId,",
    "s.requested_medicine_id AS originalMedicineId, s.proposed_medicine_id AS proposedMedicineId,",
    "s.status, a.doctor_id AS doctorId, s.decided_by_doctor_id AS decidedByDoctorId",
    "FROM substitution_requests s JOIN prescriptions p ON p.id = s.prescription_id",
    "JOIN appointments a ON a.id = p.appointment_id",
  ].join(" ");
  const supplySelect = "SELECT id, medicine_id AS medicineId, quantity_requested AS quantity, status FROM stock_requests";

  function getMedicine(id: string) {
    const medicine = db.prepare(medicineSelect + " WHERE id = ?").get(id) as Medicine | undefined;
    if (!medicine) throw new AppError("This medicine record could not be found.", 404);
    return medicine;
  }

  function getPrescription(id: string) {
    const prescription = db.prepare(prescriptionSelect + " WHERE p.id = ?").get(id) as Prescription | undefined;
    if (!prescription) throw new AppError("Prescription was not found.", 404);
    return prescription;
  }

  function itemsFor(id: string) {
    return db.prepare(itemSelect).all(id) as Item[];
  }

  function requireDoctor(assignedDoctorId: string, suppliedDoctorId: unknown) {
    if (suppliedDoctorId !== assignedDoctorId) {
      throw new AppError("Only the doctor assigned to this appointment can make this decision.", 403);
    }
    if (!db.prepare("SELECT 1 FROM doctors WHERE id = ? AND is_active = 1").get(assignedDoctorId)) {
      throw new AppError("The assigned doctor is inactive.", 409);
    }
  }

  function requireActiveAppointment(status: string) {
    if (status === "cancelled" || status === "completed") {
      throw new AppError("This appointment is closed.", 409);
    }
  }

  function requireApproved(prescription: Prescription) {
    requireActiveAppointment(prescription.appointmentStatus);
    if (prescription.status !== "approved" || prescription.approvedByDoctorId !== prescription.doctorId) {
      throw new AppError("The assigned doctor must approve the prescription first.", 409);
    }
  }

  const readWorkspace = db.transaction((role: string, doctorId: string) => {
    const filter = role === "doctor"
      ? { condition: "a.doctor_id = ? AND p.status <> 'cancelled'", params: [doctorId] }
      : { condition: role === "pharmacy" ? "p.status IN ('approved', 'partially_dispensed', 'dispensed')" : "0", params: [] };
    const prescriptions = db.prepare(prescriptionSelect + " WHERE " + filter.condition + " ORDER BY p.created_at DESC")
      .all(...filter.params) as Prescription[];
    return {
      medicines: db.prepare(medicineSelect + " ORDER BY name").all() as Medicine[],
      prescriptions: prescriptions.map((prescription) => ({ ...prescription, items: itemsFor(prescription.id) })),
      substitutions: db.prepare(substitutionSelect + " WHERE " + filter.condition + " ORDER BY s.rowid DESC")
        .all(...filter.params) as Substitution[],
      supplies: role === "pharmacy"
        ? db.prepare(supplySelect + " ORDER BY created_at DESC").all() as Supply[] : [],
      resetEnabled,
    };
  });
  router.get("/workflow", (request, response) => {
    const role = request.query.role ?? "pharmacy";
    if (role !== "reception" && role !== "doctor" && role !== "pharmacy") {
      throw new AppError("Choose a valid demo workspace.", 400);
    }
    const doctorId = role === "doctor" ? field(request.query.doctorId, "Doctor") : "";
    response.json(readWorkspace(role, doctorId));
  });

  function requireDraftAppointment(appointmentId: string, doctorId: unknown) {
    const appointment = db.prepare("SELECT doctor_id AS doctorId, status FROM appointments WHERE id = ?")
      .get(appointmentId) as { doctorId: string; status: string } | undefined;
    if (!appointment) throw new AppError("Appointment was not found.", 404);
    requireDoctor(appointment.doctorId, doctorId);
    requireActiveAppointment(appointment.status);
  }

  function editableDraft(appointmentId: string, revision: unknown) {
    const current = db.prepare(prescriptionSelect + " WHERE p.appointment_id = ?")
      .get(appointmentId) as Prescription | undefined;
    if (current && current.status !== "draft") {
      throw new AppError("Only an unapproved draft can be edited.", 409);
    }
    if (revision !== (current?.revision ?? 0)) {
      throw new AppError("The draft changed. Reopen the consultation before editing again.", 409);
    }
    return current;
  }

  function catalogMedicineName(value: string) {
    return value.replace(/[-‐‑–]/g, " ").trim().replace(/\s+/g, " ").toLowerCase();
  }

  function recordUnlistedTablet(input: unknown) {
    const raw = object(input);
    const name = field(raw.name, "Tablet name", 100).replace(/\s+/g, " ");
    const strength = field(raw.strength ?? "", "Tablet strength", 32, true).replace(/\s+/g, " ");
    if (!/[\p{L}]/u.test(name)) {
      throw new AppError("Enter the tablet name.", 400);
    }
    const strengthPattern = /^(?:[1-9]\d*(?:\.\d+)?|0\.\d*[1-9]\d*)\s*(?:mcg|mg|g|iu)$/i;
    if (strength && !strengthPattern.test(strength)) {
      throw new AppError("Check the optional tablet strength. Include its unit if entered.", 400);
    }

    const catalogName = catalogMedicineName(name);
    const trackedMedicines = db.prepare("SELECT name FROM medicines WHERE stock_tracked = 1").all() as { name: string }[];
    if (trackedMedicines.some((medicine) => catalogMedicineName(medicine.name) === catalogName)) {
      throw new AppError("This tablet already has a catalogue entry. Select it and verify its strength.", 409);
    }

    const label = [catalogName, strength.replace(/\s+/g, "")].join("\0").toLowerCase();
    const id = "unlisted-" + createHash("sha256").update(label).digest("hex");
    const displayName = name + " (" + (strength || "strength not recorded") + ")";
    const existingName = db.prepare("SELECT id FROM medicines WHERE name = ?").get(displayName) as { id: string } | undefined;
    if (existingName && existingName.id !== id) {
      throw new AppError("A medicine with that name and strength is already recorded. Select it in the draft.", 409);
    }
    db.prepare(
      "INSERT INTO medicines (id, name, active_ingredient, strength, form, stock_tracked) " +
      "VALUES (?, ?, '', ?, 'Tablet', 0) ON CONFLICT(id) DO NOTHING",
    ).run(id, displayName, strength);
    return id;
  }

  function draftMedicineId(raw: Record<string, unknown>) {
    if (raw.unlistedMedicine === undefined) return field(raw.medicineId, "Medicine");
    if (raw.medicineId) throw new AppError("Choose a listed medicine or enter an unlisted tablet.", 400);
    return recordUnlistedTablet(raw.unlistedMedicine);
  }

  function draftItems(values: unknown): Omit<Item, "id">[] {
    if (!Array.isArray(values) || values.length === 0 || values.length > 20) {
      throw new AppError("Enter between 1 and 20 medicine lines.", 400);
    }
    return values.map((value: unknown) => {
      const raw = object(value);
      const item = {
        medicineId: draftMedicineId(raw),
        dosage: field(raw.dosage, "Dosage"),
        frequency: field(raw.frequency, "Frequency"),
        duration: field(raw.duration, "Duration"),
        food: field(raw.food ?? "", "Food instructions", 200, true),
        quantity: integer(raw.quantity, "Quantity"),
      };
      validateItem(item, getMedicine(item.medicineId));
      return item;
    });
  }

  function insertDraftItems(id: string, items: Omit<Item, "id">[]) {
    const insert = db.prepare(
      "INSERT INTO prescription_items (id, prescription_id, medicine_id, dosage, frequency, food_instructions, duration, quantity) " +
      "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    );
    for (const item of items) {
      insert.run(randomUUID(), id, item.medicineId, item.dosage, item.frequency, item.food, item.duration, item.quantity);
    }
  }

  const saveDraft = db.transaction((appointmentId: string, body: Record<string, unknown>) => {
    requireDraftAppointment(appointmentId, body.doctorId);
    const current = editableDraft(appointmentId, body.revision);
    const items = draftItems(body.items);
    const advice = field(body.advice ?? "", "Precautions and advice", 2000, true);
    const tests = field(body.tests ?? "", "Recommended tests", 2000, true);
    const id = current?.id ?? randomUUID();
    if (current) {
      db.prepare("UPDATE prescriptions SET advice = ?, recommended_tests = ?, revision = revision + 1, updated_at = " +
        changedAt + " WHERE id = ?").run(advice, tests, id);
      db.prepare("DELETE FROM prescription_items WHERE prescription_id = ?").run(id);
    } else {
      db.prepare("INSERT INTO prescriptions (id, appointment_id, advice, recommended_tests) VALUES (?, ?, ?, ?)")
        .run(id, appointmentId, advice, tests);
    }
    insertDraftItems(id, items);
    return { ...getPrescription(id), items: itemsFor(id) };
  });
  router.put("/appointments/:id/prescription", (request, response) => {
    response.json({ prescription: saveDraft.immediate(request.params.id, object(request.body)) });
  });

  const removeDraft = db.transaction((id: string, body: Record<string, unknown>) => {
    const prescription = getPrescription(id);
    requireDoctor(prescription.doctorId, body.doctorId);
    if (prescription.status !== "draft" || body.revision !== prescription.revision) {
      throw new AppError("Only the current unapproved draft can be deleted.", 409);
    }
    db.prepare("DELETE FROM prescriptions WHERE id = ?").run(id);
  });
  router.delete("/prescriptions/:id/draft", (request, response) => {
    removeDraft.immediate(request.params.id, object(request.body));
    response.json({ deleted: true });
  });

  const approve = db.transaction((id: string, body: Record<string, unknown>) => {
    const prescription = getPrescription(id);
    requireDoctor(prescription.doctorId, body.doctorId);
    requireActiveAppointment(prescription.appointmentStatus);
    if (body.confirmed !== true || prescription.status !== "draft" || body.revision !== prescription.revision) {
      throw new AppError("Review and explicitly approve the current draft.", 409);
    }
    const items = itemsFor(id);
    if (!items.length) throw new AppError("The draft has no medicine lines.", 409);
    for (const item of items) validateItem(item, getMedicine(item.medicineId));
    db.prepare("UPDATE prescriptions SET status = 'approved', approved_by_doctor_id = ?, approved_at = " +
      changedAt + ", updated_at = " + changedAt + " WHERE id = ?").run(prescription.doctorId, id);
    return { ...getPrescription(id), items };
  });
  router.post("/prescriptions/:id/approve", (request, response) => {
    response.json({ prescription: approve.immediate(request.params.id, object(request.body)) });
  });

  const requestSubstitution = db.transaction((id: string, itemId: string, body: Record<string, unknown>) => {
    const prescription = getPrescription(id);
    requireApproved(prescription);
    const items = itemsFor(id);
    const item = items.find((candidate) => candidate.id === itemId);
    if (!item) throw new AppError("Prescription item was not found.", 404);
    const original = getMedicine(item.medicineId);
    const proposed = getMedicine(field(body.medicineId, "Proposed medicine"));
    if (!matchingMedicine(original, proposed) || proposed.qty < item.quantity) {
      throw new AppError("Choose an in-stock candidate with matching composition, strength and form.", 409);
    }
    const active = db.prepare(substitutionSelect +
      " WHERE s.prescription_item_id = ? AND s.status IN ('pending', 'approved')").get(itemId) as Substitution | undefined;
    if (active?.status === "pending" && active.proposedMedicineId === proposed.id) return active;
    if (active) throw new AppError("This item already has a pending or approved candidate.", 409);
    const alreadySubstituted = new Set((db.prepare(substitutionSelect +
      " WHERE s.prescription_id = ? AND s.status = 'approved' AND s.decided_by_doctor_id = a.doctor_id")
      .all(id) as Substitution[]).map((request) => request.itemId));
    const required = items.filter((line) => line.medicineId === original.id && !alreadySubstituted.has(line.id))
      .reduce((total, line) => total + line.quantity, 0);
    if (original.qty >= required) throw new AppError("The original medicine is in stock.", 409);
    const requestId = randomUUID();
    db.prepare(
      "INSERT INTO substitution_requests (id, prescription_id, prescription_item_id, requested_medicine_id, proposed_medicine_id) " +
      "VALUES (?, ?, ?, ?, ?)",
    ).run(requestId, id, item.id, original.id, proposed.id);
    return db.prepare(substitutionSelect + " WHERE s.id = ?").get(requestId) as Substitution;
  });
  router.post("/prescriptions/:id/items/:itemId/substitutions", (request, response) => {
    response.json({ substitution: requestSubstitution.immediate(request.params.id, request.params.itemId, object(request.body)) });
  });

  function pendingSubstitution(id: string, body: Record<string, unknown>) {
    const request = db.prepare(substitutionSelect + " WHERE s.id = ?").get(id) as Substitution | undefined;
    if (!request) throw new AppError("Substitution request was not found.", 404);
    requireDoctor(request.doctorId, body.doctorId);
    if (body.confirmed !== true || (body.decision !== "approved" && body.decision !== "rejected")) {
      throw new AppError("Explicitly confirm the requested substitution decision.", 400);
    }
    if (request.status !== "pending" || body.medicineId !== request.proposedMedicineId) {
      throw new AppError("Review the pending request and its exact proposed medicine.", 409);
    }
    return { request, decision: body.decision };
  }

  function requireEligibleSubstitution(request: Substitution) {
    const item = itemsFor(request.prescriptionId).find((line) => line.id === request.itemId);
    const proposed = getMedicine(request.proposedMedicineId);
    if (!item || item.medicineId !== request.originalMedicineId ||
        !matchingMedicine(getMedicine(item.medicineId), proposed) || proposed.qty < item.quantity) {
      throw new AppError("The proposed medicine is no longer eligible.", 409);
    }
  }

  const decideSubstitution = db.transaction((id: string, body: Record<string, unknown>) => {
    const { request, decision } = pendingSubstitution(id, body);
    requireApproved(getPrescription(request.prescriptionId));
    if (decision === "approved") requireEligibleSubstitution(request);
    db.prepare("UPDATE substitution_requests SET status = ?, decided_by_doctor_id = ?, decided_at = " +
      changedAt + ", updated_at = " + changedAt + " WHERE id = ?").run(decision, request.doctorId, id);
  });
  router.post("/substitutions/:id/decision", (request, response) => {
    decideSubstitution.immediate(request.params.id, object(request.body));
    response.json({ decided: true });
  });

  function confirmedDispenseItems(body: Record<string, unknown>) {
    if (body.confirmed !== true || !Array.isArray(body.items)) {
      throw new AppError("Explicitly confirm the medicines to dispense.", 400);
    }
    const presented = new Map(body.items.map((raw: unknown) => {
      const item = object(raw);
      return [field(item.id, "Item ID"), field(item.medicineId, "Medicine ID")];
    }));
    return { presented, count: body.items.length };
  }

  function dispensingItems(id: string, confirmation: ReturnType<typeof confirmedDispenseItems>) {
    const items = itemsFor(id);
    if (!items.length || confirmation.presented.size !== items.length || confirmation.count !== items.length ||
        db.prepare("SELECT 1 FROM dispensing_records WHERE prescription_id = ?").get(id)) {
      throw new AppError("This prescription cannot be dispensed as presented.", 409);
    }
    return items;
  }

  function dispensingMedicine(item: Item, doctorId: string, request: Substitution | undefined) {
    const original = getMedicine(item.medicineId);
    if (original.stockTracked === 0) {
      throw new AppError("No pharmacy stock record for " + original.name + ".", 409);
    }
    if (!request) return original;

    const proposed = getMedicine(request.proposedMedicineId);
    if (request.decidedByDoctorId !== doctorId || request.originalMedicineId !== original.id ||
        !matchingMedicine(original, proposed)) {
      throw new AppError("The substitution does not have a valid approval for this item.", 409);
    }
    return proposed;
  }

  function dispensingLines(prescription: Prescription, confirmation: ReturnType<typeof confirmedDispenseItems>) {
    const items = dispensingItems(prescription.id, confirmation);
    const substitutions = db.prepare(substitutionSelect +
      " WHERE s.prescription_id = ? AND s.status IN ('pending', 'approved')").all(prescription.id) as Substitution[];
    if (substitutions.some((request) => request.status === "pending")) {
      throw new AppError("A substitution is awaiting the doctor's decision.", 409);
    }
    return items.map((item) => {
      const request = substitutions.find((candidate) => candidate.itemId === item.id);
      const medicine = dispensingMedicine(item, prescription.doctorId, request);
      if (confirmation.presented.get(item.id) !== medicine.id) {
        throw new AppError("The medicine has changed. Review the current prescription and confirm again.", 409);
      }
      return { item, medicine };
    });
  }

  function deductDispensedStock(lines: ReturnType<typeof dispensingLines>) {
    const quantities = new Map<string, number>();
    for (const { item, medicine } of lines) {
      quantities.set(medicine.id, (quantities.get(medicine.id) ?? 0) + item.quantity);
    }
    const decrement = db.prepare("UPDATE medicines SET quantity_on_hand = quantity_on_hand - ?, updated_at = " +
      changedAt + " WHERE id = ? AND quantity_on_hand >= ?");
    for (const [medicineId, quantity] of quantities) {
      if (!decrement.run(quantity, medicineId, quantity).changes) {
        throw new AppError("Insufficient stock. Receive stock or request an eligible substitution before dispensing.", 409);
      }
    }
  }

  const dispense = db.transaction((id: string, body: Record<string, unknown>) => {
    const confirmation = confirmedDispenseItems(body);
    const prescription = getPrescription(id);
    if (prescription.status === "dispensed") return { alreadyDispensed: true };
    requireApproved(prescription);
    const lines = dispensingLines(prescription, confirmation);
    deductDispensedStock(lines);
    const movement = db.prepare("INSERT INTO inventory_movements (id, medicine_id, movement_type, quantity_change, reason) " +
      "VALUES (?, ?, 'dispense', ?, 'Confirmed demo dispensing')");
    const record = db.prepare("INSERT INTO dispensing_records (id, prescription_id, prescription_item_id, " +
      "inventory_movement_id, quantity_dispensed) VALUES (?, ?, ?, ?, ?)");
    for (const { item, medicine } of lines) {
      const movementId = randomUUID();
      movement.run(movementId, medicine.id, -item.quantity);
      record.run(randomUUID(), id, item.id, movementId, item.quantity);
    }
    db.prepare("UPDATE prescriptions SET status = 'dispensed', updated_at = " + changedAt + " WHERE id = ?").run(id);
    db.prepare("UPDATE appointments SET status = 'completed', updated_at = " + changedAt + " WHERE id = ?")
      .run(prescription.appointmentId);
    return { alreadyDispensed: false };
  });
  router.post("/prescriptions/:id/dispense", (request, response) => {
    response.json(dispense.immediate(request.params.id, object(request.body)));
  });

  router.post("/stock-requests", (request, response) => {
    const body = object(request.body);
    const medicine = getMedicine(field(body.medicineId, "Medicine"));
    if (medicine.stockTracked === 0) throw new AppError("This medicine has no pharmacy stock record.", 409);
    const quantity = integer(body.quantity, "Quantity");
    const id = randomUUID();
    db.prepare("INSERT INTO stock_requests (id, medicine_id, quantity_requested) VALUES (?, ?, ?)")
      .run(id, medicine.id, quantity);
    response.status(201).json({ id });
  });

  const receiveStock = db.transaction((id: string, confirmed: unknown) => {
    if (confirmed !== true) throw new AppError("Confirm receipt of the stock first.", 400);
    const supply = db.prepare(supplySelect + " WHERE id = ?").get(id) as Supply | undefined;
    if (!supply) throw new AppError("Stock request was not found.", 404);
    if (supply.status === "received") return { alreadyReceived: true };
    if (!["pending", "approved", "ordered"].includes(supply.status)) {
      throw new AppError("This stock request cannot be received.", 409);
    }
    db.prepare("UPDATE medicines SET quantity_on_hand = quantity_on_hand + ?, updated_at = " + changedAt + " WHERE id = ?")
      .run(supply.quantity, supply.medicineId);
    db.prepare("INSERT INTO inventory_movements (id, medicine_id, stock_request_id, movement_type, quantity_change, reason) " +
      "VALUES (?, ?, ?, 'receipt', ?, 'Confirmed demo stock receipt')").run(randomUUID(), supply.medicineId, id, supply.quantity);
    db.prepare("UPDATE stock_requests SET status = 'received', quantity_received = quantity_requested, updated_at = " +
      changedAt + " WHERE id = ?").run(id);
    return { alreadyReceived: false };
  });
  router.post("/stock-requests/:id/receive", (request, response) => {
    response.json(receiveStock.immediate(request.params.id, object(request.body).confirmed));
  });

  const reset = db.transaction(() => {
    db.exec("DELETE FROM dispensing_records; DELETE FROM substitution_requests; DELETE FROM inventory_movements; " +
      "DELETE FROM stock_requests; DELETE FROM prescriptions; DELETE FROM appointments; " +
      "DELETE FROM patients; DELETE FROM doctors; DELETE FROM medicines;");
    seedDemoData(db);
  });
  router.post("/demo/reset", (request, response) => {
    if (!resetEnabled) throw new AppError("Demo reset is disabled for this database.", 403);
    if (object(request.body).confirmation !== "RESET DEMO") {
      throw new AppError("Enter RESET DEMO to restore the fictional records.", 400);
    }
    reset.immediate();
    response.json({ reset: true });
  });
  return router;
}
