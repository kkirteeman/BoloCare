import type { Prescription, Role, RxItem, Substitution, Workflow } from "./data";

export type ApiPatient = {
  id: string;
  name: string;
  phone: string;
  age: number;
  sex: string;
  createdAt: string;
  updatedAt: string;
};

export type ApiDoctor = {
  id: string;
  name: string;
  specialty: string;
  isActive: boolean;
  availableSessions: ApiSession[];
};

export type ApiSession = {
  code: string;
  label: string;
  startTime: string;
  endTime: string;
  available: boolean;
  queueBased: boolean;
  bookedCount: number;
};

export type ApiAppointment = {
  id: string;
  patientId: string;
  doctorId: string;
  scheduledAt: string;
  session: string;
  status: string;
  notes: string;
  prescriptionStatus: Prescription["status"] | null;
  createdAt: string;
  updatedAt: string;
  patient: ApiPatient;
  doctor: Pick<ApiDoctor, "id" | "name" | "specialty">;
};

export type PatientInput = Pick<ApiPatient, "name" | "phone" | "age" | "sex">;

const apiBaseUrl = (import.meta.env.VITE_API_BASE_URL || "http://localhost:3001/api").replace(
  /\/$/,
  "",
);

async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${apiBaseUrl}${path}`, {
    ...init,
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
    signal: AbortSignal.timeout(7000),
  });
  if (!response.ok) {
    let message = `Request failed (${response.status}).`;
    try {
      const body: unknown = await response.json();
      if (typeof body === "object" && body !== null && "error" in body) {
        const error = (body as { error?: unknown }).error;
        if (typeof error === "string" && error.trim()) message = error;
      }
    } catch {
      // Preserve the HTTP status message when the server response is not JSON.
    }
    throw new Error(message);
  }
  return (await response.json()) as T;
}

export function getClinicDate(daysFromToday = 0): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(Date.now() + daysFromToday * 86400000));
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((value) => value.type === type)?.value || "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

export async function listPatients(search = ""): Promise<ApiPatient[]> {
  return (await getPatientDirectory(search)).patients;
}

export function getPatientDirectory(search = "") {
  const query = search.trim() ? `?search=${encodeURIComponent(search.trim())}` : "";
  return apiRequest<{ patients: ApiPatient[]; total: number }>(`/patients${query}`);
}

export function getPatient(id: string) {
  return apiRequest<{ patient: ApiPatient }>(`/patients/${encodeURIComponent(id)}`);
}

export function registerPatient(input: PatientInput): Promise<{
  patient: ApiPatient;
  created: boolean;
}> {
  return apiRequest("/patients", { method: "POST", body: JSON.stringify(input) });
}

export function updatePatient(id: string, input: PatientInput, expectedUpdatedAt: string) {
  return apiRequest<{ patient: ApiPatient }>(`/patients/${encodeURIComponent(id)}`, {
    method: "PUT",
    body: JSON.stringify({ ...input, expectedUpdatedAt }),
  });
}

export async function listDoctors(date = getClinicDate()): Promise<ApiDoctor[]> {
  const result = await apiRequest<{ doctors: ApiDoctor[] }>(
    `/doctors?date=${encodeURIComponent(date)}`,
  );
  return result.doctors;
}

export async function listAppointments(
  filters: {
    patientId?: string;
    doctorId?: string;
    date?: string;
  } = {},
): Promise<ApiAppointment[]> {
  const query = new URLSearchParams();
  if (filters.patientId) query.set("patientId", filters.patientId);
  if (filters.doctorId) query.set("doctorId", filters.doctorId);
  if (filters.date) query.set("date", filters.date);
  const suffix = query.size ? `?${query.toString()}` : "";
  const result = await apiRequest<{ appointments: ApiAppointment[] }>(`/appointments${suffix}`);
  return result.appointments;
}

export function createAppointment(input: {
  patientId?: string;
  patient?: PatientInput;
  doctorId: string;
  date: string;
  session: string;
}): Promise<{ appointment: ApiAppointment }> {
  return apiRequest("/appointments", { method: "POST", body: JSON.stringify(input) });
}

export function cancelAppointment(id: string): Promise<{ appointment: ApiAppointment }> {
  return apiRequest(`/appointments/${encodeURIComponent(id)}/cancel`, { method: "POST" });
}

type AppointmentSchedule = { doctorId: string; date: string; session: string };

export function rescheduleAppointment(id: string, input: AppointmentSchedule) {
  return apiRequest<{ appointment: ApiAppointment }>(
    `/appointments/${encodeURIComponent(id)}/reschedule`,
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
}

export function getWorkflow(role: Role, doctorId: string) {
  const query = new URLSearchParams({ role: role.toLowerCase() });
  if (role === "Doctor") query.set("doctorId", doctorId);
  return apiRequest<Workflow>("/workflow?" + query);
}

export function savePrescriptionDraft(
  appointmentId: string,
  input: { doctorId: string; revision: number; items: RxItem[]; advice: string; tests: string },
) {
  return apiRequest<{ prescription: Prescription }>(
    `/appointments/${encodeURIComponent(appointmentId)}/prescription`,
    {
      method: "PUT",
      body: JSON.stringify(input),
    },
  );
}

export function deletePrescriptionDraft(prescription: Prescription, doctorId: string) {
  return apiRequest<{ deleted: boolean }>(
    `/prescriptions/${encodeURIComponent(prescription.id)}/draft`,
    {
      method: "DELETE",
      body: JSON.stringify({ doctorId, revision: prescription.revision }),
    },
  );
}

export function approvePrescription(prescription: Prescription, doctorId: string) {
  return apiRequest<{ prescription: Prescription }>(
    `/prescriptions/${encodeURIComponent(prescription.id)}/approve`,
    {
      method: "POST",
      body: JSON.stringify({ doctorId, revision: prescription.revision, confirmed: true }),
    },
  );
}

export function proposeSubstitution(prescriptionId: string, itemId: string, medicineId: string) {
  return apiRequest<{ substitution: Substitution }>(
    `/prescriptions/${encodeURIComponent(prescriptionId)}/items/${encodeURIComponent(itemId)}/substitutions`,
    { method: "POST", body: JSON.stringify({ medicineId }) },
  );
}

export function submitSubstitutionDecision(
  substitution: Substitution,
  decision: "approved" | "rejected",
  doctorId: string,
) {
  return apiRequest<{ decided: boolean }>(
    `/substitutions/${encodeURIComponent(substitution.id)}/decision`,
    {
      method: "POST",
      body: JSON.stringify({
        decision,
        doctorId,
        medicineId: substitution.proposedMedicineId,
        confirmed: true,
      }),
    },
  );
}

export function dispensePrescription(id: string, items: { id: string; medicineId: string }[]) {
  return apiRequest<{ alreadyDispensed: boolean }>(
    `/prescriptions/${encodeURIComponent(id)}/dispense`,
    {
      method: "POST",
      body: JSON.stringify({ items, confirmed: true }),
    },
  );
}

export function createStockRequest(medicineId: string, quantity: number) {
  return apiRequest<{ id: string }>("/stock-requests", {
    method: "POST",
    body: JSON.stringify({ medicineId, quantity }),
  });
}

export function confirmStockReceipt(id: string) {
  return apiRequest<{ alreadyReceived: boolean }>(
    `/stock-requests/${encodeURIComponent(id)}/receive`,
    {
      method: "POST",
      body: JSON.stringify({ confirmed: true }),
    },
  );
}

export function resetDemo(confirmation: string) {
  return apiRequest<{ reset: boolean }>("/demo/reset", {
    method: "POST",
    body: JSON.stringify({ confirmation }),
  });
}
