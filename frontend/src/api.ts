import { projectId, publicAnonKey } from "../utils/supabase/info";
import type { Store } from "./data";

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

export function getClinicDate(): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((value) => value.type === type)?.value || "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

export async function listPatients(search = ""): Promise<ApiPatient[]> {
  const query = search.trim() ? `?search=${encodeURIComponent(search.trim())}` : "";
  const result = await apiRequest<{ patients: ApiPatient[] }>(`/patients${query}`);
  return result.patients;
}

export function registerPatient(input: PatientInput): Promise<{
  patient: ApiPatient;
  created: boolean;
}> {
  return apiRequest("/patients", { method: "POST", body: JSON.stringify(input) });
}

export async function listDoctors(date = getClinicDate()): Promise<ApiDoctor[]> {
  const result = await apiRequest<{ doctors: ApiDoctor[] }>(
    `/doctors?date=${encodeURIComponent(date)}`,
  );
  return result.doctors;
}

export async function listAppointments(filters: {
  patientId?: string;
  doctorId?: string;
  date?: string;
} = {}): Promise<ApiAppointment[]> {
  const query = new URLSearchParams();
  if (filters.patientId) query.set("patientId", filters.patientId);
  if (filters.doctorId) query.set("doctorId", filters.doctorId);
  if (filters.date) query.set("date", filters.date);
  const suffix = query.size ? `?${query.toString()}` : "";
  const result = await apiRequest<{ appointments: ApiAppointment[] }>(`/appointments${suffix}`);
  return result.appointments;
}

export function createAppointment(input: {
  patientId: string;
  doctorId: string;
  date: string;
  session: string;
}): Promise<{ appointment: ApiAppointment }> {
  return apiRequest("/appointments", { method: "POST", body: JSON.stringify(input) });
}

export function cancelAppointment(id: string): Promise<{ appointment: ApiAppointment }> {
  return apiRequest(`/appointments/${encodeURIComponent(id)}/cancel`, { method: "POST" });
}

let workspace = localStorage.getItem("bolocare-workspace");
if (!workspace) {
  workspace = crypto.randomUUID();
  localStorage.setItem("bolocare-workspace", workspace);
}
const url = `https://${projectId}.supabase.co/functions/v1/make-server-8647abe8/workspace/${workspace}`;
const headers = { "Content-Type": "application/json", Authorization: `Bearer ${publicAnonKey}` };
export async function loadStore(): Promise<Store | null> {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(7000) });
  if (!res.ok) throw new Error("Connection unavailable");
  return (await res.json()).store;
}
export async function saveStore(store: Store) {
  const res = await fetch(url, {
    method: "PUT",
    headers,
    body: JSON.stringify({ store }),
    signal: AbortSignal.timeout(7000),
  });
  if (!res.ok) throw new Error("Could not save changes");
}
