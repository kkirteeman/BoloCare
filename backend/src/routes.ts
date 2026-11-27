import { randomUUID } from "node:crypto";
import { Router, type Request, type Response } from "express";
import type { SqliteDatabase } from "./db";
import { AppError } from "./errors";

const sessions = [
  { code: "morning", label: "9 AM–1 PM", startTime: "09:00", endTime: "13:00" },
  { code: "afternoon", label: "1 PM–6 PM", startTime: "13:00", endTime: "18:00" },
] as const;
const appointmentStatuses = [
  "scheduled",
  "confirmed",
  "waiting",
  "in_consultation",
  "completed",
  "cancelled",
] as const;
type AppointmentStatus = (typeof appointmentStatuses)[number];
const activeAppointmentStatuses = ["scheduled", "confirmed", "waiting", "in_consultation"];
const phonePattern = /^\d{10}$/;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requiredString(value: unknown, label: string, maximumLength = 200): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > maximumLength) {
    throw new AppError(`${label} is required and must be at most ${maximumLength} characters.`, 400);
  }
  return value.trim();
}

function validDate(value: unknown): string {
  if (typeof value !== "string" || !datePattern.test(value)) {
    throw new AppError("date must use YYYY-MM-DD format.", 400);
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new AppError("date must be a valid calendar date.", 400);
  }
  return value;
}

function queryValue(value: unknown, label: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !value.trim()) {
    throw new AppError(`${label} must be a non-empty string.`, 400);
  }
  return value.trim();
}

function routeId(value: string | string[], label: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new AppError(`${label} is invalid.`, 400);
  }
  return value;
}

function todayInClinicTimezone(): string {
  return new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 10);
}

function mapPatientRow(row: Record<string, unknown>) {
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    age: row.age,
    sex: row.sex,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function getPatient(db: SqliteDatabase, id: string) {
  const row = db.prepare("SELECT * FROM patients WHERE id = ?").get(id) as
    | Record<string, unknown>
    | undefined;
  return row ? mapPatientRow(row) : null;
}

function appointmentSelect(): string {
  return `SELECT
    a.id, a.patient_id, a.doctor_id, a.scheduled_at, a.session, a.status, a.notes,
    a.created_at, a.updated_at,
    p.name AS patient_name, p.phone AS patient_phone, p.age AS patient_age,
    p.sex AS patient_sex, p.created_at AS patient_created_at, p.updated_at AS patient_updated_at,
    d.name AS doctor_name, d.specialty AS doctor_specialty, d.is_active AS doctor_is_active
  FROM appointments a
  JOIN patients p ON p.id = a.patient_id
  JOIN doctors d ON d.id = a.doctor_id`;
}

function mapAppointmentRow(row: Record<string, unknown>) {
  return {
    id: row.id,
    patientId: row.patient_id,
    doctorId: row.doctor_id,
    scheduledAt: row.scheduled_at,
    session: row.session,
    status: row.status,
    notes: row.notes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    patient: {
      id: row.patient_id,
      name: row.patient_name,
      phone: row.patient_phone,
      age: row.patient_age,
      sex: row.patient_sex,
      createdAt: row.patient_created_at,
      updatedAt: row.patient_updated_at,
    },
    doctor: {
      id: row.doctor_id,
      name: row.doctor_name,
      specialty: row.doctor_specialty,
    },
  };
}

function doctorSessions(db: SqliteDatabase, doctorId: string, date: string, isActive: boolean) {
  const count = db.prepare(
    `SELECT COUNT(*) AS count FROM appointments
     WHERE doctor_id = ? AND substr(scheduled_at, 1, 10) = ?
       AND session = ? AND status IN (${activeAppointmentStatuses.map(() => "?").join(", ")})`,
  );
  return sessions.map((session) => ({
    ...session,
    available: isActive,
    queueBased: true,
    bookedCount: (
      count.get(doctorId, date, session.label, ...activeAppointmentStatuses) as { count: number }
    ).count,
  }));
}

function findDoctor(db: SqliteDatabase, id: string, date: string) {
  const row = db.prepare("SELECT * FROM doctors WHERE id = ?").get(id) as
    | Record<string, unknown>
    | undefined;
  if (!row) return null;
  const isActive = row.is_active === 1;
  return {
    id: row.id,
    name: row.name,
    specialty: row.specialty,
    isActive,
    availableSessions: doctorSessions(db, id, date, isActive),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function createRoutes(db: SqliteDatabase): Router {
  const router = Router();

  router.get("/patients", (request: Request, response: Response) => {
    const search = queryValue(request.query.search, "search");
    const rows = search
      ? db
          .prepare(
            `SELECT * FROM patients
             WHERE instr(lower(name), lower(?)) > 0 OR instr(phone, ?) > 0
             ORDER BY name COLLATE NOCASE LIMIT 100`,
          )
          .all(search, search)
      : db.prepare("SELECT * FROM patients ORDER BY name COLLATE NOCASE LIMIT 100").all();
    response.json({ patients: rows.map((row) => mapPatientRow(row as Record<string, unknown>)) });
  });

  router.post("/patients", (request: Request, response: Response) => {
    const body: unknown = request.body;
    if (!isRecord(body)) throw new AppError("A patient request body is required.", 400);

    const name = requiredString(body.name, "name", 120);
    const phone = typeof body.phone === "string" ? body.phone.replace(/\D/g, "") : "";
    if (!phonePattern.test(phone)) {
      throw new AppError("phone must contain exactly 10 digits.", 400);
    }
    if (!Number.isInteger(body.age) || (body.age as number) < 1 || (body.age as number) > 120) {
      throw new AppError("age must be a whole number between 1 and 120.", 400);
    }
    if (body.sex !== "Male" && body.sex !== "Female" && body.sex !== "Other") {
      throw new AppError("sex must be Male, Female, or Other.", 400);
    }

    const existing = db.prepare("SELECT * FROM patients WHERE phone = ?").get(phone) as
      | Record<string, unknown>
      | undefined;
    if (existing) {
      response.json({ patient: mapPatientRow(existing), created: false });
      return;
    }

    const id = randomUUID();
    try {
      db.prepare("INSERT INTO patients (id, name, phone, age, sex) VALUES (?, ?, ?, ?, ?)").run(
        id,
        name,
        phone,
        body.age,
        body.sex,
      );
    } catch (error) {
      if (error instanceof Error && error.message.includes("UNIQUE constraint failed: patients.phone")) {
        const duplicate = db.prepare("SELECT * FROM patients WHERE phone = ?").get(phone) as
          | Record<string, unknown>
          | undefined;
        if (duplicate) {
          response.json({ patient: mapPatientRow(duplicate), created: false });
          return;
        }
      }
      throw error;
    }

    response.status(201).json({ patient: getPatient(db, id), created: true });
  });

  router.get("/patients/:id", (request: Request, response: Response) => {
    const patient = getPatient(db, routeId(request.params.id, "Patient ID"));
    if (!patient) throw new AppError("Patient not found.", 404);
    response.json({ patient });
  });

  router.get("/doctors", (request: Request, response: Response) => {
    const date = request.query.date === undefined ? todayInClinicTimezone() : validDate(request.query.date);
    const rows = db.prepare("SELECT id FROM doctors WHERE is_active = 1 ORDER BY name").all() as {
      id: string;
    }[];
    response.json({
      doctors: rows.map(({ id }) => findDoctor(db, id, date)),
      date,
      sessions,
    });
  });

  router.get("/doctors/:id", (request: Request, response: Response) => {
    const date = request.query.date === undefined ? todayInClinicTimezone() : validDate(request.query.date);
    const doctor = findDoctor(db, routeId(request.params.id, "Doctor ID"), date);
    if (!doctor) throw new AppError("Doctor not found.", 404);
    response.json({ doctor, date });
  });

  router.get("/appointments", (request: Request, response: Response) => {
    const patientId = queryValue(request.query.patientId, "patientId");
    const doctorId = queryValue(request.query.doctorId, "doctorId");
    const date = request.query.date === undefined ? undefined : validDate(request.query.date);
    const conditions: string[] = [];
    const parameters: string[] = [];
    if (patientId) {
      conditions.push("a.patient_id = ?");
      parameters.push(patientId);
    }
    if (doctorId) {
      conditions.push("a.doctor_id = ?");
      parameters.push(doctorId);
    }
    if (date) {
      conditions.push("substr(a.scheduled_at, 1, 10) = ?");
      parameters.push(date);
    }
    const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
    const rows = db
      .prepare(`${appointmentSelect()} ${where} ORDER BY a.scheduled_at, a.created_at LIMIT 500`)
      .all(...parameters);
    response.json({ appointments: rows.map((row) => mapAppointmentRow(row as Record<string, unknown>)) });
  });

  router.post("/appointments", (request: Request, response: Response) => {
    const body: unknown = request.body;
    if (!isRecord(body)) throw new AppError("An appointment request body is required.", 400);
    const patientId = requiredString(body.patientId, "patientId");
    const doctorId = requiredString(body.doctorId, "doctorId");
    const date = validDate(body.date);
    const selectedSession = sessions.find(
      (session) => session.code === body.session || session.label === body.session,
    );
    if (!selectedSession) {
      throw new AppError("Requested OPD session is unavailable. Choose 9 AM–1 PM or 1 PM–6 PM.", 409);
    }
    if (!getPatient(db, patientId)) throw new AppError("Patient not found.", 404);

    const doctor = findDoctor(db, doctorId, date);
    if (!doctor) throw new AppError("Doctor not found.", 404);
    if (!doctor.isActive || !doctor.availableSessions.some((session) => session.code === selectedSession.code && session.available)) {
      throw new AppError("This doctor is not accepting appointments for the requested session.", 409);
    }

    const conflict = db
      .prepare(
        `SELECT id FROM appointments
         WHERE patient_id = ? AND substr(scheduled_at, 1, 10) = ? AND session = ?
           AND status IN (${activeAppointmentStatuses.map(() => "?").join(", ")})
         LIMIT 1`,
      )
      .get(patientId, date, selectedSession.label, ...activeAppointmentStatuses);
    if (conflict) {
      throw new AppError(
        "This patient already has an active appointment during that OPD session. Choose another date or session.",
        409,
      );
    }

    const appointmentId = randomUUID();
    const scheduledAt = `${date}T${selectedSession.startTime}:00+05:30`;
    try {
      db.prepare(
        `INSERT INTO appointments
          (id, patient_id, doctor_id, scheduled_at, session, status)
         VALUES (?, ?, ?, ?, ?, 'confirmed')`,
      ).run(appointmentId, patientId, doctorId, scheduledAt, selectedSession.label);
    } catch (error) {
      if (error instanceof Error && error.message.includes("idx_appointments_patient_session_active")) {
        throw new AppError(
          "This patient already has an active appointment during that OPD session. Choose another date or session.",
          409,
        );
      }
      throw error;
    }
    const row = db
      .prepare(`${appointmentSelect()} WHERE a.id = ?`)
      .get(appointmentId) as Record<string, unknown>;
    response.status(201).json({ appointment: mapAppointmentRow(row) });
  });

  router.patch("/appointments/:id", (request: Request, response: Response) => {
    const id = routeId(request.params.id, "Appointment ID");
    const body: unknown = request.body;
    if (!isRecord(body) || typeof body.status !== "string" || !appointmentStatuses.includes(body.status as AppointmentStatus)) {
      throw new AppError(`status must be one of: ${appointmentStatuses.join(", ")}.`, 400);
    }
    const existing = db
      .prepare("SELECT id, status FROM appointments WHERE id = ?")
      .get(id) as { id: string; status: AppointmentStatus } | undefined;
    if (!existing) throw new AppError("Appointment not found.", 404);
    const nextStatus = body.status as AppointmentStatus;
    if (existing.status === "cancelled" || existing.status === "completed") {
      throw new AppError(`A ${existing.status} appointment cannot be changed.`, 409);
    }

    db.prepare(
      `UPDATE appointments SET status = ?,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`,
    ).run(nextStatus, id);
    const row = db
      .prepare(`${appointmentSelect()} WHERE a.id = ?`)
      .get(id) as Record<string, unknown>;
    response.json({ appointment: mapAppointmentRow(row) });
  });

  router.post("/appointments/:id/cancel", (request: Request, response: Response) => {
    const id = routeId(request.params.id, "Appointment ID");
    const existing = db.prepare("SELECT status FROM appointments WHERE id = ?").get(id) as
      | { status: AppointmentStatus }
      | undefined;
    if (!existing) throw new AppError("Appointment not found.", 404);
    if (existing.status === "cancelled" || existing.status === "completed") {
      throw new AppError(`A ${existing.status} appointment cannot be cancelled.`, 409);
    }
    db.prepare(
      `UPDATE appointments SET status = 'cancelled',
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`,
    ).run(id);
    const row = db
      .prepare(`${appointmentSelect()} WHERE a.id = ?`)
      .get(id) as Record<string, unknown>;
    response.json({ appointment: mapAppointmentRow(row) });
  });

  router.get("/appointments/:id", (request: Request, response: Response) => {
    const id = routeId(request.params.id, "Appointment ID");
    const row = db
      .prepare(`${appointmentSelect()} WHERE a.id = ?`)
      .get(id) as Record<string, unknown> | undefined;
    if (!row) throw new AppError("Appointment not found.", 404);
    response.json({ appointment: mapAppointmentRow(row) });
  });

  return router;
}

export { createRoutes };
