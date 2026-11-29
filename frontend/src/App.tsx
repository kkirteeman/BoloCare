import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { Icon } from "./icons";
import {
  normalizeDoctorName,
  parseBookingCommand,
  parsePharmacyCommand,
  parsePrescriptionCommand,
  prescriptionQuantity,
} from "./commands";
import {
  blankItem,
  blankPatient,
  emptyWorkflow,
  frequencies,
  type Patient,
  type Role,
  type RxItem,
  type Prescription,
  type Substitution,
} from "./data";
import {
  approvePrescription,
  cancelAppointment,
  confirmStockReceipt,
  createAppointment,
  createStockRequest,
  deletePrescriptionDraft,
  dispensePrescription,
  getClinicDate,
  getPatientDirectory,
  getWorkflow,
  listAppointments,
  listDoctors,
  listPatients,
  proposeSubstitution,
  registerPatient,
  rescheduleAppointment,
  resetDemo,
  savePrescriptionDraft,
  submitSubstitutionDecision,
  updatePatient,
  type ApiAppointment,
  type ApiDoctor,
  type ApiPatient,
  type ApiSession,
  type PatientInput,
} from "./api";

type VoiceState =
  | "Ready"
  | "Processing"
  | "Needs clarification"
  | "Confirmation required"
  | "Successful action"
  | "Error";
type Modal =
  | "register"
  | "edit-patient"
  | "booking"
  | "invoice"
  | "help"
  | "notifications"
  | "stock"
  | "reset"
  | null;
type DispenseLine = { id: string; medicineId: string; name: string; quantity: number };
type VoiceBookingReview = {
  kind: "review";
  patient: PatientInput;
  existing?: ApiPatient;
  doctor: ApiDoctor;
  date: string;
  session: ApiSession;
  note: string;
};
type VoiceBooking = VoiceBookingReview | { kind: "booked"; appointment: ApiAppointment };
type Confirmation =
  | { kind: "approve"; prescription: Prescription }
  | { kind: "dispense"; prescriptionId: string; items: DispenseLine[] };
const roles: Role[] = ["Reception", "Doctor", "Pharmacy"];
type ReceptionRow = Patient & {
  patientId: string;
  displayId: string;
  updatedAt: string;
  appointmentDate?: string;
  prescriptionStatus?: Prescription["status"] | null;
};

function missingPatientDetails(patient: PatientInput): string[] {
  const nameLength = patient.name.trim().length;
  return [
    (!nameLength || nameLength > 120) && "full name",
    !/^\d{10}$/.test(patient.phone) && "10-digit phone number",
    (!Number.isInteger(patient.age) || patient.age < 1 || patient.age > 120) && "age (1–120)",
    !["Male", "Female", "Other"].includes(patient.sex) && "sex",
  ].filter((field): field is string => Boolean(field));
}

function isBookingConfirmation(transcript: string): boolean {
  return /^confirm\s+booking[.!?]*$/i.test(transcript.trim());
}

function samePatientDetails(record: ApiPatient, input: PatientInput): boolean {
  return (
    record.phone === input.phone &&
    record.name.toLowerCase() === input.name.trim().toLowerCase() &&
    record.age === input.age &&
    record.sex === input.sex
  );
}

function appointmentDay(date: string): string {
  const when = new Date(`${date}T12:00:00Z`).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  });
  if (date === getClinicDate()) return `Today · ${when}`;
  if (date === getClinicDate(1)) return `Tomorrow · ${when}`;
  return when;
}
function statusLabel(status: string) {
  return status.charAt(0).toUpperCase() + status.slice(1).replace(/_/g, " ");
}
function patientDisplayId(id: string): string {
  const suffix = id
    .replace(/[^a-z\d]/gi, "")
    .slice(-6)
    .toUpperCase();
  return `BC-${suffix}`;
}
function preferredSession(doctor?: ApiDoctor) {
  return (
    doctor?.availableSessions.find(
      (session) => session.code === "afternoon" && session.available,
    ) || doctor?.availableSessions.find((session) => session.available)
  );
}
function receptionPatient(patient: ApiPatient): ReceptionRow {
  return {
    ...patient,
    doctor: "",
    session: "—",
    status: "Registered",
    patientId: patient.id,
    displayId: patientDisplayId(patient.id),
  };
}
function receptionAppointment(appointment: ApiAppointment): ReceptionRow {
  const statuses: Record<string, string> = {
    scheduled: "Confirmed",
    confirmed: "Confirmed",
    waiting: "Waiting",
    in_consultation: "In consultation",
    completed: "Completed",
    cancelled: "Cancelled",
  };
  return {
    ...appointment.patient,
    doctor: appointment.doctor.name,
    session: appointment.session,
    status: statuses[appointment.status] || appointment.status,
    id: appointment.id,
    patientId: appointment.patientId,
    displayId: patientDisplayId(appointment.patientId),
    appointmentDate: appointment.scheduledAt.slice(0, 10),
    prescriptionStatus: appointment.prescriptionStatus,
  };
}
function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "The request failed. Please try again.";
}
function Badge({ children, tone = "green" }: { children: React.ReactNode; tone?: string }) {
  return (
    <span className={`badge ${tone}`}>
      <span />
      {children}
    </span>
  );
}
function Avatar({ name, small = false }: { name: string; small?: boolean }) {
  return (
    <span className={`avatar ${small ? "small" : ""} avatar-${name.length % 4}`}>
      {name
        .split(" ")
        .filter(Boolean)
        .slice(0, 2)
        .map((n) => n[0])
        .join("")}
    </span>
  );
}
function SectionTitle({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="section-heading">
      <div>
        <h3>{title}</h3>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {children}
    </div>
  );
}
function Button({
  children,
  onClick,
  secondary = false,
  disabled = false,
  icon,
  className = "",
  type = "button",
}: {
  children: React.ReactNode;
  onClick?: () => void;
  secondary?: boolean;
  disabled?: boolean;
  icon?: string;
  className?: string;
  type?: "button" | "submit";
}) {
  return (
    <button
      type={type}
      className={`btn ${secondary ? "secondary" : "primary"} ${className}`}
      onClick={onClick}
      disabled={disabled}
    >
      {icon && <Icon name={icon} size={16} />}
      {children}
    </button>
  );
}

export default function App() {
  const [role, setRole] = useState<Role>("Reception");
  const [tab, setTab] = useState("Overview");
  const [store, setStore] = useState(emptyWorkflow);
  const [modal, setModal] = useState<Modal>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("All appointments");
  const [text, setText] = useState("");
  const [voice, setVoice] = useState<VoiceState>("Ready");
  const [reply, setReply] = useState("");
  const [toast, setToast] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [consultingDoctorId, setConsultingDoctorId] = useState("doctor-sharma");
  const [queueDate, setQueueDate] = useState(getClinicDate);
  const [booking, setBooking] = useState<Patient>(blankPatient);
  const [editingPatient, setEditingPatient] = useState<Pick<ApiPatient, "id" | "updatedAt"> | null>(
    null,
  );
  const [bookingDate, setBookingDate] = useState(getClinicDate);
  const [datedDoctors, setDatedDoctors] = useState<{ date: string; doctors: ApiDoctor[] } | null>(
    null,
  );
  const [bookingAppointmentId, setBookingAppointmentId] = useState<string | null>(null);
  const [lastBooked, setLastBooked] = useState<ApiAppointment | null>(null);
  const [voiceBooking, setVoiceBooking] = useState<VoiceBooking | null>(null);
  const voiceBookingBusy = useRef(false);
  const [bookingStep, setBookingStep] = useState(0);
  const [formError, setFormError] = useState("");
  const [receptionPatients, setReceptionPatients] = useState<ApiPatient[]>([]);
  const [patientCount, setPatientCount] = useState(0);
  const [historyPatient, setHistoryPatient] = useState<Patient | null>(null);
  const [receptionAppointments, setReceptionAppointments] = useState<ApiAppointment[]>([]);
  const [receptionDoctors, setReceptionDoctors] = useState<ApiDoctor[]>([]);
  const [receptionReady, setReceptionReady] = useState(false);
  const [receptionLoading, setReceptionLoading] = useState(true);
  const [patientSearchLoading, setPatientSearchLoading] = useState(false);
  const [receptionError, setReceptionError] = useState("");
  const [bookingPatientId, setBookingPatientId] = useState("");
  const [bookingDoctorId, setBookingDoctorId] = useState("doctor-sharma");
  const [bookingSaving, setBookingSaving] = useState(false);
  const [rx, setRx] = useState<RxItem[]>([{ ...blankItem }]);
  const [draftDirty, setDraftDirty] = useState(false);
  const [draftRevision, setDraftRevision] = useState(0);
  const [advice, setAdvice] = useState("");
  const [tests, setTests] = useState("");
  const [stockMedicineId, setStockMedicineId] = useState("");
  const [stockQty, setStockQty] = useState(0);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [resetText, setResetText] = useState("");
  const [actionBusy, setActionBusy] = useState(false);
  const [approvalFilter, setApprovalFilter] = useState(false);
  const commandField = useRef<HTMLTextAreaElement>(null);
  const loadVersion = useRef(0);
  const searchVersion = useRef(0);
  const commandVersion = useRef(0);
  const incompleteVisit = useRef<Extract<
    NonNullable<ReturnType<typeof parseBookingCommand>>,
    { kind: "register" }
  > | null>(null);
  const [pendingTranscript, setPendingTranscript] = useState<{
    value: string;
    version: number;
  } | null>(null);
  const busy = useRef(false);
  const workspace = useRef<{ role: Role; doctorId: string }>({
    role: "Reception",
    doctorId: "doctor-sharma",
  });
  const reloadReceptionData = useCallback(async () => {
    const version = ++loadVersion.current;
    const directoryVersion = ++searchVersion.current;
    setReceptionLoading(true);
    try {
      const current = workspace.current;
      const [directory, doctors, appointments] = await Promise.all([
        getPatientDirectory(),
        listDoctors(),
        listAppointments(),
      ]);
      if (version !== loadVersion.current) return;
      const assigned = doctors.find((doctor) => doctor.id === current.doctorId) ?? doctors[0];
      const workflow = await getWorkflow(current.role, assigned?.id ?? current.doctorId);
      if (version !== loadVersion.current) return;
      if (directoryVersion === searchVersion.current) {
        setReceptionPatients(directory.patients);
        setPatientSearchLoading(false);
      }
      setPatientCount(directory.total);
      setReceptionDoctors(doctors);
      setReceptionAppointments(appointments);
      setStore(workflow);
      setReceptionError("");
      setReceptionReady(true);
    } catch (error) {
      if (version === loadVersion.current) setReceptionError(errorMessage(error));
    } finally {
      if (version === loadVersion.current) setReceptionLoading(false);
    }
  }, []);
  useEffect(() => {
    void reloadReceptionData();
    return () => {
      loadVersion.current++;
      searchVersion.current++;
    };
  }, [reloadReceptionData]);
  useEffect(() => {
    if (role !== "Doctor" || !["Overview", "Patient queue"].includes(tab)) return;
    let active = true;
    let fetching = false;
    async function refreshQueue() {
      if (fetching) return;
      fetching = true;
      try {
        const appointments = await listAppointments();
        if (active) setReceptionAppointments(appointments);
      } catch {
        // The next poll retries a temporary connection failure.
      } finally {
        fetching = false;
      }
    }
    const timer = window.setInterval(refreshQueue, 2000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [role, tab]);
  useEffect(() => {
    if (modal !== "booking" || !bookingDate) return;
    let active = true;
    listDoctors(bookingDate)
      .then((doctors) => {
        if (active) setDatedDoctors({ date: bookingDate, doctors });
      })
      .catch((error: unknown) => {
        if (active) setFormError(errorMessage(error));
      });
    return () => {
      active = false;
    };
  }, [modal, bookingDate, receptionAppointments]);
  useEffect(() => {
    if (toast) {
      const t = setTimeout(() => setToast(""), 4500);
      return () => clearTimeout(t);
    }
  }, [toast]);
  useEffect(() => {
    if (!receptionReady || role !== "Reception" || tab !== "Patients") {
      setPatientSearchLoading(false);
      return;
    }
    const version = ++searchVersion.current;
    const timeout = setTimeout(() => {
      setPatientSearchLoading(true);
      listPatients(search)
        .then((patients) => {
          if (version === searchVersion.current) {
            setReceptionPatients(patients);
          }
        })
        .catch((error: unknown) => {
          if (version === searchVersion.current) setReceptionError(errorMessage(error));
        })
        .finally(() => {
          if (version === searchVersion.current) setPatientSearchLoading(false);
        });
    }, 250);
    return () => {
      searchVersion.current++;
      clearTimeout(timeout);
    };
  }, [search, tab, role, receptionReady, patientCount]);
  useEffect(() => {
    if (!modal && !confirmation) return;
    const previous = document.activeElement as HTMLElement | null;
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
    const focusable = () =>
      Array.from(
        dialog?.querySelectorAll<HTMLElement>(
          "button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href]",
        ) || [],
      );
    (dialog?.querySelector<HTMLElement>("input, select, textarea") || focusable()[0])?.focus();
    function handleKey(event: KeyboardEvent) {
      if (event.key === "Escape" && !busy.current && !bookingSaving) {
        setModal(null);
        setConfirmation(null);
      }
      if (event.key !== "Tab") return;
      const elements = focusable();
      const first = elements[0],
        last = elements[elements.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    }
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("keydown", handleKey);
      previous?.focus();
    };
  }, [modal, confirmation, bookingSaving]);
  useEffect(() => {
    commandField.current?.focus({ preventScroll: true });
  }, [role]);

  function switchRole(next: Role) {
    incompleteVisit.current = null;
    commandVersion.current++;
    setVoiceBooking(null);
    workspace.current = { ...workspace.current, role: next };
    setStore((current) => ({ ...emptyWorkflow, resetEnabled: current.resetEnabled }));
    setRole(next);
    setTab("Overview");
    setSearch("");
    setFilter("All appointments");
    setSelectedId(null);
    setHistoryPatient(null);
    setReply("");
    setText("");
    setVoice("Ready");
    setApprovalFilter(false);
    setConfirmation(null);
    setFormError("");
    void reloadReceptionData();
  }
  function navigate(next: string) {
    incompleteVisit.current = null;
    setTab(next);
    setSearch("");
    commandVersion.current++;
    setVoiceBooking(null);
    if (voice === "Processing") setVoice("Ready");
    setSelectedId(null);
    setHistoryPatient(null);
    setFormError("");
    setApprovalFilter(false);
    if (next === "Patients" || next === "Appointments") setFilter("All appointments");
  }
  const isReception = role === "Reception";
  const isDoctor = role === "Doctor";
  const isPharmacy = role === "Pharmacy";
  const selectedAppointment = receptionAppointments.find((a) => a.id === selectedId);
  const selected = selectedAppointment && receptionAppointment(selectedAppointment);
  const doctorId = receptionDoctors.some((doctor) => doctor.id === consultingDoctorId)
    ? consultingDoctorId
    : (receptionDoctors[0]?.id ?? consultingDoctorId);
  const doctorQueue = receptionAppointments
    .filter(
      (appointment) =>
        appointment.doctorId === doctorId &&
        appointment.scheduledAt.slice(0, 10) === queueDate &&
        !["cancelled", "completed"].includes(appointment.status),
    )
    .sort(
      (left, right) =>
        left.scheduledAt.localeCompare(right.scheduledAt) ||
        left.createdAt.localeCompare(right.createdAt),
    )
    .map(receptionAppointment);
  const pendingRx = store.prescriptions.filter((p) => p.status === "approved");
  const doctorSubstitutions = store.substitutions.filter(
    (request) => request.doctorId === doctorId,
  );
  const substitutions = doctorSubstitutions.filter((request) => request.status === "pending");
  const activeRx = store.prescriptions.find((p) => p.appointmentId === selectedId);
  const editingLocked = !!activeRx && activeRx.status !== "draft";
  const visiblePrescriptions = store.prescriptions.filter((p) =>
    isDoctor
      ? p.doctorId === doctorId && p.status !== "cancelled"
      : ["approved", "partially_dispensed", "dispensed"].includes(p.status),
  );
  const navItems = isReception
    ? [
        ["Overview", "grid"],
        ["Appointments", "calendar"],
        ["Patients", "users"],
      ]
    : isDoctor
      ? [
          ["Overview", "grid"],
          ["Patient queue", "users"],
          ["Prescriptions", "file"],
          ["Approval inbox", "shield"],
        ]
      : [
          ["Overview", "grid"],
          ["Inventory", "box"],
          ["Prescriptions", "file"],
          ["Supply requests", "pill"],
        ];
  const bookingDoctors =
    datedDoctors?.date === bookingDate
      ? datedDoctors.doctors
      : bookingDate === getClinicDate()
        ? receptionDoctors
        : [];
  const selectedBookingDoctor = bookingDoctors.find((doctor) => doctor.id === bookingDoctorId);
  const chosenSession = selectedBookingDoctor?.availableSessions.find(
    (session) => session.label === booking.session,
  );
  const defaultBookingDoctor =
    receptionDoctors.find((doctor) => doctor.id === "doctor-sharma") || receptionDoctors[0];

  function openDoctorQueue(appointment: ApiAppointment) {
    setModal(null);
    setConsultingDoctorId(appointment.doctorId);
    workspace.current = { ...workspace.current, doctorId: appointment.doctorId };
    setQueueDate(appointment.scheduledAt.slice(0, 10));
    switchRole("Doctor");
    setTab("Patient queue");
  }

  const confirmVoiceBooking = useCallback(
    async (review: VoiceBookingReview) => {
      if (voiceBookingBusy.current) return;
      voiceBookingBusy.current = true;
      commandVersion.current++;
      setBookingSaving(true);
      setText("");
      setVoice("Processing");
      setReply("");
      try {
        const { appointment } = await createAppointment({
          patientId: review.existing?.id,
          patient: review.patient,
          doctorId: review.doctor.id,
          date: review.date,
          session: review.session.code,
        });
        setReceptionAppointments((current) => [
          appointment,
          ...current.filter((entry) => entry.id !== appointment.id),
        ]);
        setVoiceBooking({ kind: "booked", appointment });
        setVoice("Successful action");
        await reloadReceptionData();
      } catch (error) {
        setVoice("Error");
        setReply(errorMessage(error));
      } finally {
        voiceBookingBusy.current = false;
        setBookingSaving(false);
        commandField.current?.focus({ preventScroll: true });
      }
    },
    [reloadReceptionData],
  );

  function startBooking(
    patient?: Patient,
    patientId?: string,
    appointment?: ApiAppointment,
    schedule?: { doctor: ApiDoctor; date: string; session?: string },
  ) {
    setVoiceBooking(null);
    const selectedDoctor =
      schedule?.doctor ||
      receptionDoctors.find((doctor) => doctor.id === appointment?.doctorId) ||
      defaultBookingDoctor;
    setBookingDate(
      schedule?.date ??
        (appointment
          ? [appointment.scheduledAt.slice(0, 10), getClinicDate()].sort().at(-1)!
          : getClinicDate()),
    );
    setBooking({
      ...(patient ?? blankPatient),
      id: patientId || patient?.id || "",
      doctor: selectedDoctor?.name ?? "",
      session:
        schedule?.session ?? appointment?.session ?? preferredSession(selectedDoctor)?.label ?? "",
    });
    setBookingAppointmentId(appointment?.id ?? null);
    setBookingPatientId(patientId || patient?.id || "");
    setBookingDoctorId(selectedDoctor?.id ?? "");
    setBookingStep(0);
    setFormError("");
    setModal("booking");
  }

  function validBookingPatient() {
    if (missingPatientDetails(booking).length === 0) return true;
    setFormError(
      "Enter a full name, a 10-digit phone number, a whole-number age from 1 to 120, and sex.",
    );
    return false;
  }

  function openPatientEditor(patient: ReceptionRow) {
    setEditingPatient({ id: patient.patientId, updatedAt: patient.updatedAt });
    setBooking({ ...patient, id: patient.patientId });
    setBookingAppointmentId(null);
    setBookingStep(0);
    setFormError("");
    setModal("edit-patient");
  }

  async function savePatientEdit() {
    if (!editingPatient || bookingSaving || !validBookingPatient()) return;
    setBookingSaving(true);
    setFormError("");
    try {
      const { patient } = await updatePatient(
        editingPatient.id,
        {
          name: booking.name,
          phone: booking.phone,
          age: booking.age,
          sex: booking.sex,
        },
        editingPatient.updatedAt,
      );
      setReceptionPatients((records) =>
        records.map((record) => (record.id === patient.id ? patient : record)),
      );
      setReceptionAppointments((records) =>
        records.map((record) =>
          record.patientId === patient.id ? { ...record, patient } : record,
        ),
      );
      setSearch("");
      setModal(null);
      setToast("Patient details updated.");
      setVoiceBooking((current) =>
        current?.kind === "booked" && current.appointment.patientId === patient.id
          ? { kind: "booked", appointment: { ...current.appointment, patient } }
          : current,
      );
      await reloadReceptionData();
    } catch (error) {
      setFormError(errorMessage(error));
      await reloadReceptionData();
    } finally {
      setBookingSaving(false);
    }
  }
  async function registerPatientAndContinue() {
    if (!validBookingPatient()) return;

    setBookingSaving(true);
    setFormError("");
    try {
      const result = await registerPatient({
        name: booking.name.trim(),
        phone: booking.phone,
        age: booking.age,
        sex: booking.sex,
      });
      const patient = result.patient;
      setReceptionPatients((current) => [
        patient,
        ...current.filter((item) => item.id !== patient.id && item.phone !== patient.phone),
      ]);
      setReceptionError("");
      if (
        !result.created &&
        (patient.name.toLowerCase() !== booking.name.trim().toLowerCase() ||
          patient.age !== booking.age ||
          patient.sex !== booking.sex)
      ) {
        setBooking((current) => ({
          ...current,
          id: patient.id,
          name: patient.name,
          phone: patient.phone,
          age: patient.age,
          sex: patient.sex,
        }));
        setBookingPatientId(patient.id);
        setFormError(
          "This phone is already registered. Verify the retrieved patient details, then continue.",
        );
        return;
      }

      startBooking(receptionPatient(patient), patient.id);
      setToast(
        result.created ? "Patient registered successfully" : "Existing patient record verified",
      );
      await reloadReceptionData();
    } catch (error) {
      setFormError(errorMessage(error));
    } finally {
      setBookingSaving(false);
    }
  }
  function openConsultation(patient: ReceptionRow) {
    commandVersion.current++;
    setSelectedId(patient.id);
    setTab("Consultation");
    setConfirmation(null);
    setVoice("Ready");
    setText("");
    setReply("");
    setFormError("");
    const existing = store.prescriptions.find((p) => p.appointmentId === patient.id);
    setRx(existing?.items.map((item) => ({ ...item })) || [{ ...blankItem }]);
    setDraftDirty(false);
    setDraftRevision(existing?.revision ?? 0);
    setAdvice(existing?.advice || "");
    setTests(existing?.tests || "");
    commandField.current?.focus();
  }

  async function processInput(value = text) {
    if (
      !value.trim() ||
      confirmation ||
      modal ||
      actionBusy ||
      bookingSaving ||
      voice === "Processing"
    )
      return;
    setPendingTranscript(null);
    const version = ++commandVersion.current;
    if (
      isReception &&
      (isBookingConfirmation(value) ||
        (voiceBooking?.kind === "review" &&
          /^yes(?:,? book (?:it|that))?[.!]?$/i.test(value.trim())))
    ) {
      if (voiceBooking?.kind === "review") void confirmVoiceBooking(voiceBooking);
      else {
        setVoice("Needs clarification");
        setReply("Say the appointment request first so there’s a booking to confirm.");
      }
      return;
    }
    setVoiceBooking(null);
    const respond = (next: VoiceState, message: string) => {
      if (version === commandVersion.current) {
        setVoice(next);
        setReply(message);
      }
    };
    setText(value);
    setVoice("Processing");
    setReply("");
    if (isReception) {
      let command = parseBookingCommand(value);
      const pending = incompleteVisit.current;
      if (!command && pending) {
        const details = { ...pending.details };
        const answer = value.trim().replace(/[.!?]+$/, "");
        if (!/^\d{10}$/.test(details.phone)) {
          details.phone = answer
            .replace(/^(?:(?:his|her|their) )?(?:phone|mobile)(?: number)?(?: is)?\s+/i, "")
            .replace(/[\s-]/g, "")
            .replace(/^\+91(?=\d{10}$)/, "");
        } else if (!details.age || details.age > 120) {
          details.age = Number(
            answer.replace(/^(?:age|aged|he is|she is)\s+/i, "").replace(/ years? old$/i, ""),
          );
        } else if (!details.sex) {
          details.sex =
            ["Male", "Female", "Other"].find(
              (option) => option.toLowerCase() === answer.toLowerCase(),
            ) ?? "";
        }
        command = { ...pending, details };
      }
      incompleteVisit.current = null;
      if (!command) {
        respond(
          "Needs clarification",
          "Say “Book” followed by the full name or 10-digit phone number, or “Register” followed by the name, phone number, age and sex.",
        );
        return;
      }
      if (command.kind === "register" && !command.doctor) {
        const missing = missingPatientDetails(command.details);
        if (missing.length) {
          respond(
            "Needs clarification",
            `Add ${missing.join(", ")} to the command and process it again.`,
          );
          commandField.current?.focus({ preventScroll: true });
          return;
        }
        try {
          const { patient, created } = await registerPatient(command.details);
          if (version === commandVersion.current) {
            setTab("Patients");
            setSearch("");
            setFilter("All appointments");
            setReceptionPatients((current) => [
              patient,
              ...current.filter((entry) => entry.id !== patient.id),
            ]);
            respond(
              created ? "Successful action" : "Needs clarification",
              created
                ? `${patient.name} has been registered. Use Edit in the patient list to update the record.`
                : "That phone number is already registered. Open the existing patient record to review its details.",
            );
            if (created) setText("");
            commandField.current?.focus({ preventScroll: true });
          }
          await reloadReceptionData();
        } catch (error) {
          respond("Error", "Could not register the patient. " + errorMessage(error));
        }
        return;
      }
      try {
        const today = getClinicDate();
        const tomorrow = getClinicDate(1);
        let date =
          command.date === "tomorrow"
            ? tomorrow
            : !command.date || command.date === "today"
              ? today
              : command.date;
        if (date < today) {
          respond("Needs clarification", "Choose today or a future date for the OPD appointment.");
          return;
        }
        const lookup = command.kind === "book" ? command.patient : command.details.phone;
        const [hits, doctors] = await Promise.all([
          lookup ? listPatients(lookup) : Promise.resolve([]),
          listDoctors(date),
        ]);
        if (version !== commandVersion.current) return;
        const matches = hits.filter(
          (patient) =>
            patient.phone === lookup ||
            (command.kind === "book" && patient.name.toLowerCase() === lookup.toLowerCase()),
        );
        if (command.kind === "book" && matches.length !== 1) {
          respond(
            "Needs clarification",
            matches.length > 1
              ? "More than one patient has that name. Enter the registered 10-digit phone number."
              : "No exact patient match. Check the name or enter the registered 10-digit phone number.",
          );
          return;
        }
        const existing = matches[0];
        const patient = command.kind === "register" ? command.details : existing;
        const missing = missingPatientDetails(patient);
        if (missing.length) {
          if (command.kind === "register") {
            incompleteVisit.current = command;
            setText("");
            respond(
              "Needs clarification",
              "For " + patient.name + ", please say the " + missing[0] + ".",
            );
            return;
          }
          respond(
            "Needs clarification",
            `Add ${missing.join(", ")} and say the booking request again.`,
          );
          return;
        }
        if (existing && command.kind === "register" && !samePatientDetails(existing, patient)) {
          respond(
            "Needs clarification",
            "That phone belongs to an existing patient. Check the patient in the directory, then ask to book by their registered name or phone.",
          );
          return;
        }
        let doctor = command.doctor
          ? doctors.find((item) => normalizeDoctorName(item.name) === command.doctor)
          : (doctors.find((item) => item.id === defaultBookingDoctor?.id) ?? doctors[0]);
        if (!doctor) {
          respond(
            "Needs clarification",
            "I couldn’t match the doctor. Check the name and try the booking request again.",
          );
          return;
        }
        const findSession = (entry: ApiDoctor) =>
          command.session
            ? entry.availableSessions.find(
                (session) => session.code === command.session && session.available,
              )
            : preferredSession(entry);
        let session = findSession(doctor);
        let dateNote = "";
        if (!session) {
          const followingDate = new Date(`${date}T00:00:00Z`);
          followingDate.setUTCDate(followingDate.getUTCDate() + 1);
          const nextDate = followingDate.toISOString().slice(0, 10);
          const nextDoctors = await listDoctors(nextDate);
          if (version !== commandVersion.current) return;
          const nextDoctor = nextDoctors.find((entry) => entry.id === doctor?.id);
          const nextSession = nextDoctor && findSession(nextDoctor);
          if (nextDoctor && nextSession) {
            dateNote = `The requested OPD window is closed. Review the suggested session on ${nextDate}.`;
            date = nextDate;
            doctor = nextDoctor;
            session = nextSession;
          } else {
            dateNote =
              "The requested OPD window is unavailable. Choose an open session or a different date.";
          }
        }
        if (!session) {
          respond("Needs clarification", dateNote);
          return;
        }
        const review: VoiceBookingReview = {
          kind: "review",
          patient,
          existing,
          doctor,
          date,
          session,
          note: dateNote,
        };
        if (!dateNote && command.doctor && command.date && command.session) {
          await confirmVoiceBooking(review);
          return;
        }
        setVoiceBooking(review);
        setText("");
        setVoice("Confirmation required");
        commandField.current?.focus({ preventScroll: true });
      } catch (error) {
        respond("Error", "Could not search clinic records. " + errorMessage(error));
      }
    } else if (isDoctor) {
      if (!selected || tab !== "Consultation" || editingLocked) {
        respond(
          "Needs clarification",
          "Open an editable patient consultation before dictating a draft.",
        );
        return;
      }
      const result = parsePrescriptionCommand(value, store.medicines);
      if (!result.item) {
        respond(
          "Needs clarification",
          result.message || "Review the transcript and enter the required fields.",
        );
        return;
      }
      const item = result.item;
      setText("");
      setRx((current) =>
        current.length === 1 &&
        !current[0].medicineId &&
        !current[0].dosage &&
        !current[0].frequency &&
        !current[0].duration &&
        !current[0].food &&
        !current[0].quantity
          ? [item]
          : [...current, item],
      );
      setDraftDirty(true);
      if (result.advice)
        setAdvice((current) => [current, result.advice].filter(Boolean).join("\n"));
      if (result.tests) setTests((current) => [current, result.tests].filter(Boolean).join("\n"));
      respond(
        "Confirmation required",
        "Review the medicine and any notes, then save the draft before approving.",
      );
    } else {
      const command = parsePharmacyCommand(value, store.medicines);
      if (!command) {
        respond(
          "Needs clarification",
          "Say “Check availability of” and the exact medicine name, “Request 20 units of” and the medicine name, or “Dispense prescription for” and the patient’s full name.",
        );
        return;
      }
      if (command.kind === "search") {
        setText("");
        setSearch(command.medicine.name);
        setTab("Inventory");
        respond("Ready", command.medicine.name + ": " + command.medicine.qty + " units available.");
      } else if (command.kind === "stock") {
        setText("");
        openStock(command.medicine.id, command.quantity);
        respond(
          "Confirmation required",
          "Review the medicine and quantity before creating the supply request.",
        );
      } else {
        const patientName = command.patient?.toLowerCase();
        const matches = pendingRx.filter((prescription) =>
          patientName
            ? receptionAppointments.some(
                (appointment) =>
                  appointment.id === prescription.appointmentId &&
                  appointment.patient.name.toLowerCase() === patientName,
              )
            : prescription.appointmentId === selectedId,
        );
        setTab("Prescriptions");
        if (matches.length !== 1) {
          respond(
            "Needs clarification",
            "Select the exact approved prescription before dispensing.",
          );
          return;
        }
        const prescription = matches[0];
        setSelectedId(prescription.appointmentId);
        const plan = dispensePlan(prescription);
        if (!plan.available) {
          respond(
            "Needs clarification",
            "Review stock or pending substitution approvals before dispensing.",
          );
          return;
        }
        setText("");
        openDispense(prescription, plan.lines);
        respond(
          "Confirmation required",
          "Verify the patient, medicines and quantities before dispensing.",
        );
      }
    }
  }

  const processTranscript = useEffectEvent((transcript: NonNullable<typeof pendingTranscript>) => {
    setPendingTranscript(null);
    if (
      transcript.version === commandVersion.current &&
      commandField.current?.value === transcript.value
    ) {
      void processInput(transcript.value);
    }
  });

  useEffect(() => {
    if (!pendingTranscript) return;
    const timer = window.setTimeout(() => processTranscript(pendingTranscript), 450);
    return () => window.clearTimeout(timer);
  }, [pendingTranscript]);

  function updateCommand(value: string, insertedTranscript = false) {
    const version = ++commandVersion.current;
    setPendingTranscript(insertedTranscript && value.trim() ? { value, version } : null);
    setText(value);
    setReply("");
    setVoice("Ready");
  }

  async function confirmBooking() {
    if (bookingSaving || !validBookingPatient()) return;
    if (!chosenSession?.available) {
      setFormError("Choose an available doctor and OPD session.");
      return;
    }
    setBookingSaving(true);
    setFormError("");
    try {
      if (bookingStep === 0) {
        if (!bookingAppointmentId) {
          const existing = (await listPatients(booking.phone)).find(
            (patient) => patient.phone === booking.phone,
          );
          if (
            existing &&
            (existing.name.toLowerCase() !== booking.name.trim().toLowerCase() ||
              existing.age !== booking.age ||
              existing.sex !== booking.sex)
          ) {
            setBooking((current) => ({ ...current, ...existing }));
            setBookingPatientId(existing.id);
            setFormError(
              "This phone belongs to an existing patient. Verify the retrieved details before continuing.",
            );
            return;
          }
          setBookingPatientId(existing?.id ?? "");
        }
        setBookingStep(1);
        return;
      }

      const schedule = {
        doctorId: bookingDoctorId,
        date: bookingDate,
        session: chosenSession.code,
      };
      let result;
      if (bookingAppointmentId) {
        result = await rescheduleAppointment(bookingAppointmentId, schedule);
      } else {
        const { patient, created } = await registerPatient({
          name: booking.name.trim(),
          phone: booking.phone,
          age: booking.age,
          sex: booking.sex,
        });
        if (
          !created &&
          (patient.name.toLowerCase() !== booking.name.trim().toLowerCase() ||
            patient.age !== booking.age ||
            patient.sex !== booking.sex)
        ) {
          setBooking((current) => ({ ...current, ...patient }));
          setBookingPatientId(patient.id);
          setBookingStep(0);
          setFormError(
            "The phone belongs to a different patient record. Verify those details before booking.",
          );
          return;
        }
        result = await createAppointment({ ...schedule, patientId: patient.id });
      }
      const { appointment } = result;
      setReceptionAppointments((current) => [
        appointment,
        ...current.filter((item) => item.id !== appointment.id),
      ]);
      setLastBooked(appointment);
      setBooking({ ...receptionAppointment(appointment), id: appointment.patientId });
      setVoice("Successful action");
      setReply(bookingAppointmentId ? "Appointment updated." : "Appointment confirmed.");
      setModal("invoice");
      setToast(
        bookingAppointmentId ? "Appointment rescheduled" : "Appointment booked successfully",
      );
      await reloadReceptionData();
    } catch (error) {
      setFormError(errorMessage(error));
      setBookingStep(0);
      await reloadReceptionData();
    } finally {
      setBookingSaving(false);
    }
  }

  async function runAction(
    action: () => Promise<unknown>,
    success: string,
    onSuccess?: () => void,
  ) {
    if (busy.current) return;
    busy.current = true;
    setActionBusy(true);
    setFormError("");
    try {
      await action();
      onSuccess?.();
      setToast(success);
      await reloadReceptionData();
    } catch (error) {
      setFormError(errorMessage(error));
      await reloadReceptionData();
    } finally {
      busy.current = false;
      setActionBusy(false);
    }
  }

  function saveDraft() {
    if (!selectedAppointment || editingLocked) return;
    void runAction(async () => {
      const { prescription } = await savePrescriptionDraft(selectedAppointment.id, {
        doctorId,
        revision: draftRevision,
        items: rx,
        advice,
        tests,
      });
      setDraftRevision(prescription.revision);
      setDraftDirty(false);
      setStore((current) => ({
        ...current,
        prescriptions: [
          prescription,
          ...current.prescriptions.filter((entry) => entry.id !== prescription.id),
        ],
      }));
    }, "Prescription draft saved");
  }

  function removeDraft(prescription: Prescription) {
    if (!window.confirm("Delete this unapproved prescription draft?")) return;
    void runAction(
      () => deletePrescriptionDraft(prescription, doctorId),
      "Draft deleted",
      () => {
        setRx([{ ...blankItem }]);
        setAdvice("");
        setTests("");
        setDraftDirty(false);
        setDraftRevision(0);
      },
    );
  }

  function editRxItem(index: number, patch: Partial<RxItem>) {
    setRx((current) =>
      current.map((item, row) => {
        if (row !== index) return item;
        const updated = { ...item, ...patch };
        return { ...updated, quantity: prescriptionQuantity(updated) };
      }),
    );
    setDraftDirty(true);
  }

  function confirmWorkflow() {
    if (!confirmation) return;
    const onSuccess = () => {
      setConfirmation(null);
      setVoice("Successful action");
    };
    if (confirmation.kind === "approve") {
      const { prescription } = confirmation;
      void runAction(
        () => approvePrescription(prescription, doctorId),
        "Prescription approved and sent to pharmacy",
        onSuccess,
      );
    } else {
      const { prescriptionId, items } = confirmation;
      void runAction(
        () => dispensePrescription(prescriptionId, items),
        "Dispensing confirmed. Inventory updated.",
        onSuccess,
      );
    }
  }

  function openStock(medicineId = "", quantity = 0) {
    setStockMedicineId(medicineId);
    setStockQty(quantity);
    setFormError("");
    setModal("stock");
  }

  function changeDoctor(next: string) {
    if (busy.current) return;
    setConsultingDoctorId(next);
    workspace.current = { ...workspace.current, doctorId: next };
    setStore((current) => ({ ...emptyWorkflow, resetEnabled: current.resetEnabled }));
    navigate(tab === "Consultation" ? "Patient queue" : tab);
    setFormError("");
    setConfirmation(null);
    void reloadReceptionData();
  }

  function decide(request: Substitution, decision: "approved" | "rejected", medicine: string) {
    const verb = decision === "approved" ? "Approve" : "Reject";
    if (!window.confirm(verb + " " + medicine + " for this prescription item?")) return;
    void runAction(
      () => submitSubstitutionDecision(request, decision, doctorId),
      "Substitution " + decision,
    );
  }

  function dispensePlan(prescription?: Prescription) {
    const substitutions = store.substitutions.filter(
      (request) => request.prescriptionId === prescription?.id,
    );
    const lines =
      prescription?.items.map((item) => {
        const approved = substitutions.find(
          (request) => request.itemId === item.id && request.status === "approved",
        );
        const medicineId = approved?.proposedMedicineId ?? item.medicineId;
        return {
          id: item.id,
          medicineId,
          quantity: item.quantity,
          name:
            store.medicines.find((medicine) => medicine.id === medicineId)?.name ?? "Unavailable",
        };
      }) ?? [];
    const requiredStock = lines.reduce(
      (requirements, line) =>
        requirements.set(line.medicineId, (requirements.get(line.medicineId) ?? 0) + line.quantity),
      new Map<string, number>(),
    );
    const available =
      prescription?.status === "approved" &&
      lines.length > 0 &&
      !substitutions.some((request) => request.status === "pending") &&
      [...requiredStock].every(
        ([id, quantity]) =>
          (store.medicines.find((medicine) => medicine.id === id)?.qty ?? 0) >= quantity,
      );
    return { substitutions, lines, requiredStock, available };
  }
  const {
    substitutions: selectedSubstitutions,
    lines: dispenseLines,
    requiredStock,
    available: canDispense,
  } = dispensePlan(activeRx);

  function openDispense(prescription: Prescription, items: DispenseLine[]) {
    setFormError("");
    setConfirmation({ kind: "dispense", prescriptionId: prescription.id, items });
  }

  const statCards: {
    label: string;
    value: number;
    icon: string;
    color: string;
    note: string;
    trend?: boolean;
  }[] = isReception
    ? [
        {
          label: "Today’s appointments",
          value: receptionAppointments.filter(
            (appointment) =>
              appointment.scheduledAt.slice(0, 10) === getClinicDate() &&
              appointment.status !== "cancelled",
          ).length,
          icon: "calendar",
          color: "teal",
          note: "From clinic appointments",
        },
        {
          label: "Patients registered",
          value: patientCount,
          icon: "users",
          color: "blue",
          note: "Clinic patient records",
        },
        {
          label: "Upcoming appointments",
          value: receptionAppointments.filter(
            (appointment) =>
              appointment.scheduledAt.slice(0, 10) >= getClinicDate() &&
              (appointment.status === "confirmed" || appointment.status === "scheduled"),
          ).length,
          icon: "clock",
          color: "purple",
          note: "Scheduled OPD queues",
        },
        {
          label: "Patients waiting",
          value: receptionAppointments.filter((appointment) => appointment.status === "waiting")
            .length,
          icon: "heart",
          color: "orange",
          note: "From clinic appointments",
        },
      ]
    : isDoctor
      ? [
          {
            label: "Patient queue",
            value: doctorQueue.length,
            icon: "users",
            color: "teal",
            note: queueDate,
          },
          {
            label: "Upcoming consultations",
            value: doctorQueue.filter((p) => p.status === "Confirmed").length,
            icon: "calendar",
            color: "blue",
            note: "Confirmed visits",
          },
          {
            label: "Prescriptions approved",
            value: visiblePrescriptions.filter((p) => p.status === "approved").length,
            icon: "file",
            color: "purple",
            note: "Ready for pharmacy",
          },
          {
            label: "Substitution approvals",
            value: substitutions.length,
            icon: "shield",
            color: "orange",
            note: "Require your review",
          },
        ]
      : [
          {
            label: "Medicines in inventory",
            value: store.medicines.length,
            icon: "pill",
            color: "teal",
            note: `${store.medicines.reduce((n, m) => n + m.qty, 0)} tablets available`,
          },
          {
            label: "Low-stock medicines",
            value: store.medicines.filter((m) => m.qty > 0 && m.qty <= m.reorderLevel).length,
            icon: "box",
            color: "orange",
            note: "At or below the reorder level",
          },
          {
            label: "Out of stock",
            value: store.medicines.filter((m) => m.qty === 0).length,
            icon: "activity",
            color: "purple",
            note: "Check supply requests",
          },
          {
            label: "Pending prescriptions",
            value: pendingRx.length,
            icon: "file",
            color: "blue",
            note: `${store.supplies.filter((s) => s.status === "pending").length} pending supply requests`,
          },
        ];
  const receptionRows =
    tab === "Patients"
      ? receptionPatients.map(receptionPatient)
      : receptionAppointments
          .filter((appointment) =>
            tab === "Patient history"
              ? appointment.patientId === historyPatient?.id
              : tab !== "Overview" || appointment.scheduledAt.slice(0, 10) === getClinicDate(),
          )
          .map(receptionAppointment);
  const filteredPatients = (isReception ? receptionRows : doctorQueue).filter(
    (patient) =>
      (patient.name + " " + patient.phone + " " + patient.doctor)
        .toLowerCase()
        .includes(search.trim().toLowerCase()) &&
      (filter === "All appointments" || patient.status === filter),
  );
  const filteredMeds = store.medicines.filter((medicine) =>
    (medicine.name + " " + medicine.salt + " " + medicine.strength)
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  );
  const pageTitle =
    tab === "Overview"
      ? isReception
        ? "A little less admin. A lot more care."
        : isDoctor
          ? "More presence. Better patient care."
          : "Every medicine. In good hands."
      : tab === "Consultation"
        ? "Patient consultation"
        : tab;
  const demoPrompt = isReception
    ? "Rohan Mehra is here for the first time. He’s 30, male, and his phone number is 00000 09852. He’d like to see Dr. Sharma this afternoon."
    : isDoctor
      ? "Prescribe Cetzine, one tablet once daily after food for three days"
      : tab === "Prescriptions" && activeRx?.status === "approved"
        ? "Dispense this prescription"
        : "Check availability of Cetzine";
  const showInventory = isPharmacy && (tab === "Overview" || tab === "Inventory");
  const showPatients =
    (isReception && ["Overview", "Appointments", "Patients", "Patient history"].includes(tab)) ||
    (isDoctor && (tab === "Overview" || tab === "Patient queue"));
  const showPrescriptions =
    (isPharmacy && tab === "Prescriptions") || (isDoctor && tab === "Prescriptions");
  const duplicate = receptionPatients.find((patient) => patient.phone === booking.phone);
  const duplicateNeedsReview =
    !bookingAppointmentId &&
    !!duplicate &&
    (bookingPatientId !== duplicate.id ||
      duplicate.name.toLowerCase() !== booking.name.trim().toLowerCase() ||
      duplicate.age !== booking.age ||
      duplicate.sex !== booking.sex);

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a
          className="brand"
          href="#"
          aria-label="BoloCare overview"
          onClick={(e) => {
            e.preventDefault();
            navigate("Overview");
          }}
        >
          <img
            className="brand-mark"
            src={import.meta.env.BASE_URL + "brand/bolocare-symbol-dark.svg"}
            alt=""
            width={40}
            height={40}
          />
          <span>
            Bolo<span className="brand-care">Care</span>
            <small>CONNECTED BY VOICE</small>
          </span>
        </a>
        <div className="workspace-label">WORKSPACE</div>
        <div className="clinic-switch">
          <span className="clinic-icon">
            <Icon name="plus" size={19} />
          </span>
          <div>
            Sunrise Family Clinic<small>Pune, Maharashtra</small>
          </div>
          <Icon name="down" size={14} />
        </div>
        <nav>
          {navItems.map(([label, icon]) => (
            <button
              key={label}
              disabled={actionBusy || bookingSaving}
              onClick={() => navigate(label)}
              className={`nav-item ${tab === label || (tab === "Consultation" && label === "Patient queue") ? "active" : ""}`}
            >
              <Icon name={icon} size={19} />
              <span>{label}</span>
              {label === "Appointments" && <em>{receptionAppointments.length}</em>}
              {label === "Approval inbox" && substitutions.length > 0 && (
                <em>{substitutions.length}</em>
              )}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="voice-tip">
            <span className="tip-icon">
              <Icon name="spark" size={19} />
            </span>
            <h4>Your voice. Your superpower.</h4>
            <p>Less typing, more time for the people who need you.</p>
            <button onClick={() => setModal("help")}>
              Explore voice commands <Icon name="arrow" size={15} />
            </button>
          </div>
          <button className="help-link" onClick={() => setModal("help")}>
            <Icon name="help" size={19} />
            Help & getting started
            <Icon name="chevron" size={14} />
          </button>
          <div className="sidebar-user">
            <Avatar
              name={isDoctor ? "Amit Sharma" : isPharmacy ? "Rohan Desai" : "Neha Kulkarni"}
              small
            />
            <div>
              {isDoctor
                ? (receptionDoctors.find((doctor) => doctor.id === doctorId)?.name ?? "Doctor")
                : isPharmacy
                  ? "Rohan Desai"
                  : "Neha Kulkarni"}
              <small>
                {isDoctor
                  ? "General Physician"
                  : isPharmacy
                    ? "Pharmacist"
                    : "Front desk executive"}
              </small>
            </div>
            <span className="online-dot" />
          </div>
        </div>
      </aside>
      <div className="main-shell">
        <header className="topbar">
          <div className="breadcrumb">
            Workspace <Icon name="chevron" size={13} />
            <strong>{role}</strong>
          </div>
          <div className="topbar-actions">
            <div className="workspace-roles" role="group" aria-label="Workspace roles">
              {roles.map((workspaceRole) => (
                <button
                  key={workspaceRole}
                  type="button"
                  aria-pressed={workspaceRole === role}
                  disabled={actionBusy || bookingSaving}
                  onClick={() => {
                    if (workspaceRole !== role) switchRole(workspaceRole);
                  }}
                >
                  {workspaceRole}
                </button>
              ))}
            </div>
            {isDoctor && (
              <div className="role-selector">
                <select
                  aria-label="Consulting doctor"
                  value={doctorId}
                  disabled={actionBusy}
                  onChange={(event) => changeDoctor(event.target.value)}
                >
                  {receptionDoctors.map((doctor) => (
                    <option key={doctor.id} value={doctor.id}>
                      {doctor.name}
                    </option>
                  ))}
                </select>
                <Icon name="down" size={13} />
              </div>
            )}
            <div className="header-divider" />
            <button
              className="notification-button"
              aria-label="Notifications"
              onClick={() => setModal("notifications")}
            >
              <Icon name="bell" size={19} />
              <i />
            </button>
            <Avatar
              small
              name={isDoctor ? "Amit Sharma" : isPharmacy ? "Rohan Desai" : "Neha Kulkarni"}
            />
          </div>
        </header>
        <main>
          <div className="page-heading">
            <div>
              <div className="eyebrow">
                YOUR {isReception ? "FRONT DESK" : isDoctor ? "CONSULTATION" : "PHARMACY"},
                CONNECTED
              </div>
              <h1>{pageTitle}</h1>
              <p>
                {isReception
                  ? "Good afternoon, Neha. Let’s make today a little smoother."
                  : isDoctor
                    ? `Welcome, ${receptionDoctors.find((doctor) => doctor.id === doctorId)?.name ?? "doctor"}. View your queue and prescriptions.`
                    : "A clear picture of your stock, prescriptions, and what comes next."}
              </p>
            </div>
            <div className="date-chip">
              <Icon name="calendar" size={16} />
              <span>
                {new Date().toLocaleDateString("en-IN", {
                  weekday: "short",
                  day: "numeric",
                  month: "short",
                  year: "numeric",
                  timeZone: "Asia/Kolkata",
                })}
              </span>
            </div>
          </div>
          {receptionError && (
            <div className="inline-message error" role="alert">
              <Icon name="help" size={16} />
              <span>Clinic API unavailable. {receptionError}</span>
              <button className="text-button" onClick={() => void reloadReceptionData()}>
                Retry
              </button>
            </div>
          )}
          {receptionLoading && (
            <div className="inline-message" role="status">
              Loading clinic records…
            </div>
          )}
          {formError && !modal && !confirmation && (
            <div className="inline-message error" role="alert">
              {formError}
            </div>
          )}
          <div className="stats-grid">
            {statCards.map((card) => (
              <div className="stat-card" key={card.label}>
                <div className="stat-top">
                  <span>{card.label}</span>
                  <span className={`stat-icon ${card.color}`}>
                    <Icon name={card.icon} size={19} />
                  </span>
                </div>
                <strong>{card.value.toString().padStart(2, "0")}</strong>
                <small className={card.trend ? "positive" : ""}>
                  {card.trend && <span>↗ </span>}
                  {card.note}
                </small>
              </div>
            ))}
          </div>
          <div className="workspace-grid">
            <section className="voice-card" aria-labelledby="voice-command-title">
              <div className="voice-top">
                <div className="assistant-title">
                  <span className="assistant-symbol">
                    <Icon name="spark" size={18} />
                  </span>
                  <h2 id="voice-command-title">Voice command</h2>
                </div>
                {voice !== "Ready" && (
                  <Badge tone={voice === "Error" ? "red" : "neutral"}>{voice}</Badge>
                )}
              </div>
              <p className="dictation-instructions" id="wispr-dictation-instructions">
                With Wispr Flow running, hold your Flow shortcut while you speak (<kbd>Ctrl</kbd> +{" "}
                <kbd>Win</kbd> by default on Windows). Release it to run the dictated command. If
                you type a command, press <kbd>Enter</kbd>.
              </p>
              {voiceBooking?.kind === "review" && (
                <section className="voice-booking" aria-labelledby="voice-booking-heading">
                  <h3 id="voice-booking-heading">Review appointment</h3>
                  <p className="voice-booking-details">
                    <strong>{voiceBooking.patient.name}</strong> · {voiceBooking.doctor.name} ·{" "}
                    {appointmentDay(voiceBooking.date)} · {voiceBooking.session.label} OPD
                  </p>
                  <p>
                    {voiceBooking.patient.age} years · {voiceBooking.patient.sex} · Phone ending{" "}
                    {voiceBooking.patient.phone.slice(-4)}
                  </p>
                  {voiceBooking.note && <p>{voiceBooking.note}</p>}
                  <p>
                    Say <strong>“Confirm booking”</strong> to save, or dictate a corrected booking
                    request.
                  </p>
                  <div className="voice-booking-actions">
                    <Button
                      icon="check"
                      disabled={bookingSaving}
                      onClick={() => void confirmVoiceBooking(voiceBooking)}
                    >
                      {bookingSaving ? "Booking…" : "Confirm booking"}
                    </Button>
                    <Button
                      secondary
                      disabled={bookingSaving}
                      onClick={() => {
                        startBooking(
                          { ...blankPatient, ...voiceBooking.patient },
                          voiceBooking.existing?.id,
                          undefined,
                          {
                            doctor: voiceBooking.doctor,
                            date: voiceBooking.date,
                            session: voiceBooking.session.label,
                          },
                        );
                        setText("");
                        setVoice("Ready");
                      }}
                    >
                      Edit details
                    </Button>
                    <button
                      type="button"
                      className="text-button"
                      disabled={bookingSaving}
                      onClick={() => {
                        setVoiceBooking(null);
                        updateCommand("");
                        commandField.current?.focus({ preventScroll: true });
                      }}
                    >
                      Cancel review
                    </button>
                  </div>
                </section>
              )}
              {voiceBooking?.kind === "booked" && (
                <section className="voice-booking" aria-labelledby="voice-booked-heading">
                  <h3 id="voice-booked-heading">Appointment booked</h3>
                  <p>
                    <strong>{voiceBooking.appointment.patient.name}</strong> ·{" "}
                    {voiceBooking.appointment.doctor.name} ·{" "}
                    {appointmentDay(voiceBooking.appointment.scheduledAt.slice(0, 10))} ·{" "}
                    {voiceBooking.appointment.session} OPD
                  </p>
                  <p>
                    {voiceBooking.appointment.patient.age} years ·{" "}
                    {voiceBooking.appointment.patient.sex} ·{" "}
                    {voiceBooking.appointment.patient.phone}
                  </p>
                  <div className="voice-booking-actions">
                    <Button
                      secondary
                      onClick={() =>
                        openPatientEditor(receptionPatient(voiceBooking.appointment.patient))
                      }
                    >
                      Edit patient
                    </Button>
                    <Button
                      secondary
                      onClick={() =>
                        startBooking(
                          receptionAppointment(voiceBooking.appointment),
                          voiceBooking.appointment.patientId,
                          voiceBooking.appointment,
                        )
                      }
                    >
                      Reschedule visit
                    </Button>
                    <Button icon="arrow" onClick={() => openDoctorQueue(voiceBooking.appointment)}>
                      Open {voiceBooking.appointment.doctor.name}’s queue
                    </Button>
                  </div>
                </section>
              )}
              <form
                className="voice-input"
                onSubmit={(event) => {
                  event.preventDefault();
                  void processInput();
                }}
              >
                <textarea
                  ref={commandField}
                  aria-label="Voice transcript or typed request"
                  aria-describedby="wispr-dictation-instructions"
                  value={text}
                  readOnly={bookingSaving && voiceBooking?.kind === "review"}
                  onChange={(event) => {
                    const { value } = event.currentTarget;
                    const input = event.nativeEvent as InputEvent;
                    // Dictation can insert the entire transcript in one input event.
                    const insertedTranscript =
                      !input.isComposing &&
                      input.inputType !== "insertCompositionText" &&
                      value.trim().length > 1 &&
                      (!text || input.data === value);
                    updateCommand(value, insertedTranscript);
                  }}
                  onKeyDown={(event) => {
                    if (
                      event.key === "Enter" &&
                      !event.shiftKey &&
                      !event.nativeEvent.isComposing
                    ) {
                      event.preventDefault();
                      if (!event.repeat) void processInput();
                    }
                  }}
                  onPaste={(event) => {
                    const input = event.currentTarget;
                    const transcript = event.clipboardData.getData("text/plain");
                    if (
                      !transcript.trim() ||
                      input.readOnly ||
                      input.selectionStart !== 0 ||
                      input.selectionEnd !== input.value.length
                    )
                      return;
                    event.preventDefault();
                    updateCommand(transcript, true);
                  }}
                  placeholder={
                    voiceBooking?.kind === "review"
                      ? "Say “Confirm booking” or enter a corrected request…"
                      : "Dictate with Wispr Flow or type a command…"
                  }
                  rows={3}
                />
                <div className="input-actions">
                  <button
                    type="submit"
                    disabled={!text.trim() || voice === "Processing" || bookingSaving}
                  >
                    Process request <Icon name="arrow" size={16} />
                  </button>
                </div>
              </form>
              {reply && (
                <div
                  className={`assistant-reply ${voice === "Error" ? "error" : ""}`}
                  role="status"
                >
                  <Icon name={voice === "Error" ? "help" : "spark"} size={17} />
                  <div>{reply}</div>
                </div>
              )}
              <div className="suggestion-label">Try saying</div>
              <button
                className="prompt-chip"
                onClick={() => {
                  updateCommand(demoPrompt);
                  commandField.current?.focus({ preventScroll: true });
                }}
              >
                <Icon name="spark" size={14} />
                <span>“{demoPrompt}”</span>
              </button>
            </section>
            <div className="right-column">
              <section className="quick-actions card">
                <SectionTitle
                  title="A good place to start"
                  subtitle="Everyday tasks, a little easier."
                />
                <div className="action-list">
                  {(isReception
                    ? [
                        {
                          icon: "users",
                          title: "Register a patient",
                          desc: "Welcome someone new",
                          action: () => {
                            setBooking(blankPatient);
                            setBookingAppointmentId(null);
                            setBookingPatientId("");
                            setBookingStep(0);
                            setFormError("");
                            setModal("register");
                          },
                        },
                        {
                          icon: "calendar",
                          title: "Book an appointment",
                          desc: "Find the right doctor & OPD",
                          action: () => startBooking(),
                        },
                        {
                          icon: "search",
                          title: "Find a patient",
                          desc: "Pick up where you left off",
                          action: () => navigate("Patients"),
                        },
                      ]
                    : isDoctor
                      ? [
                          {
                            icon: "users",
                            title: "Open patient queue",
                            desc: "Your next consultation awaits",
                            action: () => navigate("Patient queue"),
                          },
                          {
                            icon: "file",
                            title: "Review prescriptions",
                            desc: "Your approved care plans",
                            action: () => navigate("Prescriptions"),
                          },
                          {
                            icon: "shield",
                            title: "Substitution approvals",
                            desc: `${substitutions.length} requests to review`,
                            action: () => navigate("Approval inbox"),
                          },
                        ]
                      : [
                          {
                            icon: "box",
                            title: "Search inventory",
                            desc: "Find a medicine and stock",
                            action: () => navigate("Inventory"),
                          },
                          {
                            icon: "file",
                            title: "Fulfil a prescription",
                            desc: "Doctor-approved care plans",
                            action: () => navigate("Prescriptions"),
                          },
                          {
                            icon: "pill",
                            title: "Request more stock",
                            desc: "Keep essential medicines ready",
                            action: () => openStock(),
                          },
                        ]
                  ).map((action) => (
                    <button key={action.title} onClick={action.action}>
                      <span className="action-icon">
                        <Icon name={action.icon} size={19} />
                      </span>
                      <span>
                        <strong>{action.title}</strong>
                        <small>{action.desc}</small>
                      </span>
                      <Icon name="chevron" size={16} />
                    </button>
                  ))}
                </div>
              </section>
            </div>
          </div>

          {tab === "Consultation" && selected && (
            <section className="card detail-card">
              <SectionTitle
                title={"Consultation · " + selected.name}
                subtitle={
                  selected.displayId +
                  " · " +
                  selected.age +
                  " years / " +
                  selected.sex +
                  " · " +
                  selected.doctor +
                  " · " +
                  selected.appointmentDate +
                  " · " +
                  selected.session
                }
              >
                <Badge>{activeRx ? statusLabel(activeRx.status) : "In consultation"}</Badge>
              </SectionTitle>
              <div className="editor-header">
                <h4>Prescription editor</h4>
                <span>Enter the dose in whole tablets and the duration in days.</span>
              </div>
              {rx.map((item, index) => (
                <div className="rx-editor" key={index}>
                  <label>
                    Medicine
                    <select
                      value={item.medicineId}
                      disabled={editingLocked || actionBusy}
                      onChange={(event) => editRxItem(index, { medicineId: event.target.value })}
                    >
                      <option value="">Choose medicine</option>
                      {store.medicines.map((medicine) => (
                        <option key={medicine.id} value={medicine.id}>
                          {medicine.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Dosage
                    <input
                      value={item.dosage}
                      placeholder="e.g. 1 tablet"
                      disabled={editingLocked || actionBusy}
                      onChange={(event) => editRxItem(index, { dosage: event.target.value })}
                    />
                  </label>
                  <label>
                    Frequency
                    <select
                      value={item.frequency}
                      disabled={editingLocked || actionBusy}
                      onChange={(event) => editRxItem(index, { frequency: event.target.value })}
                    >
                      <option value="">Choose frequency</option>
                      {frequencies.map((frequency) => (
                        <option key={frequency}>{frequency}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Food instructions
                    <input
                      value={item.food}
                      disabled={editingLocked || actionBusy}
                      onChange={(event) => editRxItem(index, { food: event.target.value })}
                    />
                  </label>
                  <label>
                    Duration
                    <input
                      value={item.duration}
                      placeholder="e.g. 3 days"
                      disabled={editingLocked || actionBusy}
                      onChange={(event) => editRxItem(index, { duration: event.target.value })}
                    />
                  </label>
                  <label>
                    Qty
                    <input value={item.quantity || ""} readOnly />
                  </label>
                  {!editingLocked && (
                    <button
                      className="icon-btn danger"
                      aria-label="Remove medicine"
                      disabled={actionBusy}
                      onClick={() => {
                        setRx((current) => current.filter((_, row) => row !== index));
                        setDraftDirty(true);
                      }}
                    >
                      <Icon name="close" size={16} />
                    </button>
                  )}
                </div>
              ))}
              {!editingLocked && (
                <button
                  className="text-button"
                  disabled={actionBusy || rx.length >= 20}
                  onClick={() => {
                    setRx((current) => [...current, { ...blankItem }]);
                    setDraftDirty(true);
                  }}
                >
                  <Icon name="plus" size={16} /> Add medicine
                </button>
              )}
              <div className="form-grid advice-fields">
                <label>
                  Precautions & advice
                  <textarea
                    value={advice}
                    disabled={editingLocked || actionBusy}
                    onChange={(event) => {
                      setAdvice(event.target.value);
                      setDraftDirty(true);
                    }}
                  />
                </label>
                <label>
                  Recommended tests
                  <textarea
                    value={tests}
                    disabled={editingLocked || actionBusy}
                    onChange={(event) => {
                      setTests(event.target.value);
                      setDraftDirty(true);
                    }}
                  />
                </label>
              </div>
              <div className="card-actions">
                <span>
                  <Icon name="shield" size={15} />
                  {editingLocked
                    ? "Approved prescription is visible to pharmacy."
                    : draftDirty
                      ? "Save these changes before approving."
                      : "Pharmacy receives the prescription after you approve."}
                </span>
                {!editingLocked && (
                  <div className="button-row">
                    {activeRx && (
                      <Button secondary disabled={actionBusy} onClick={() => removeDraft(activeRx)}>
                        Delete draft
                      </Button>
                    )}
                    <Button secondary disabled={actionBusy} onClick={saveDraft}>
                      Save draft
                    </Button>
                    <Button
                      icon="check"
                      disabled={
                        actionBusy || draftDirty || !activeRx || activeRx.revision !== draftRevision
                      }
                      onClick={() => {
                        if (activeRx) {
                          setFormError("");
                          setConfirmation({ kind: "approve", prescription: activeRx });
                        }
                      }}
                    >
                      Approve prescription
                    </Button>
                  </div>
                )}
              </div>
            </section>
          )}

          {showPatients && (
            <section className="card records-card">
              <SectionTitle
                title={
                  tab === "Patient history"
                    ? "Appointment history · " + historyPatient?.name
                    : tab === "Patients"
                      ? "Patient directory"
                      : isDoctor
                        ? "Patient queue"
                        : tab === "Overview"
                          ? "Today’s appointments"
                          : "Appointments"
                }
                subtitle={
                  tab === "Patients"
                    ? "Patient records from the connected clinic database."
                    : isDoctor
                      ? "A clear view of who needs your care next."
                      : "The day ahead, all in one place."
                }
              >
                <div className="table-heading-actions">
                  {isDoctor && (
                    <label>
                      Queue date{" "}
                      <input
                        type="date"
                        value={queueDate}
                        onChange={(event) => {
                          if (event.target.value) setQueueDate(event.target.value);
                        }}
                      />
                    </label>
                  )}
                  <button
                    className="text-button"
                    onClick={() => {
                      if (isDoctor) navigate("Patient queue");
                      else {
                        navigate(tab === "Patient history" ? "Patients" : "Appointments");
                        setFilter("All appointments");
                      }
                    }}
                  >
                    {tab === "Patient history" ? "Back to patients" : "View all"}{" "}
                    <Icon name="arrow" size={14} />
                  </button>
                  <Button
                    secondary
                    icon="plus"
                    onClick={() =>
                      isDoctor
                        ? setToast("Select a patient below to start their consultation.")
                        : startBooking(historyPatient ?? undefined)
                    }
                  >
                    {isDoctor ? "Start consultation" : "Book appointment"}
                  </Button>
                </div>
              </SectionTitle>
              <div className="table-toolbar">
                <div className="table-tabs">
                  {(isDoctor
                    ? ["All appointments", "Waiting", "Confirmed"]
                    : ["All appointments", "Waiting", "Confirmed", "Completed"]
                  ).map((t) => (
                    <button
                      key={t}
                      className={filter === t ? "selected" : ""}
                      onClick={() => setFilter(t)}
                    >
                      {t === "All appointments"
                        ? tab === "Patients"
                          ? "All patients"
                          : isDoctor
                            ? "All patients"
                            : "All appointments"
                        : t}
                      {t === "All appointments" && (
                        <span>{isReception ? receptionRows.length : doctorQueue.length}</span>
                      )}
                    </button>
                  ))}
                </div>
                <div className="search-field">
                  <Icon name="search" size={16} />
                  <input
                    aria-label="Search patients"
                    placeholder="Search patient or doctor..."
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </div>
              </div>
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>PATIENT</th>
                      <th>{tab === "Patients" ? "PHONE NUMBER" : "DOCTOR"}</th>
                      <th>OPD SESSION</th>
                      <th>STATUS</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {filteredPatients.map((p) => (
                      <tr key={p.id}>
                        <td>
                          <div className="patient-cell">
                            <Avatar name={p.name} small />
                            <span>
                              <strong>{p.name}</strong>
                              <small>
                                {p.displayId} <b>·</b> {p.age} yrs, {p.sex}
                              </small>
                            </span>
                          </div>
                        </td>
                        <td>
                          {tab === "Patients" ? (
                            p.phone
                          ) : (
                            <div className="doctor-cell">
                              <span
                                className={`doctor-dot ${p.doctor.includes("Iyer") || p.doctor.includes("Meera") ? "purple-dot" : ""}`}
                              />
                              {p.doctor}
                            </div>
                          )}
                        </td>
                        <td>
                          <span className="session-text">
                            <Icon name="clock" size={14} />
                            {p.session}
                          </span>
                          <small className="table-subtext">
                            {tab === "Patients"
                              ? "Patient record"
                              : p.appointmentDate === getClinicDate()
                                ? "Today"
                                : (p.appointmentDate ?? "—")}
                          </small>
                        </td>
                        <td>
                          <Badge
                            tone={
                              p.status === "Waiting"
                                ? "amber"
                                : p.status === "In consultation"
                                  ? "blue"
                                  : p.status === "Completed"
                                    ? "neutral"
                                    : "green"
                            }
                          >
                            {p.status}
                          </Badge>
                        </td>
                        <td>
                          {isDoctor ? (
                            <button
                              className="row-button"
                              disabled={actionBusy || receptionLoading}
                              aria-label={"Consult " + p.name}
                              onClick={() => openConsultation(p)}
                            >
                              <Icon name="chevron" size={16} />
                            </button>
                          ) : tab === "Patients" ? (
                            <div className="button-row">
                              <button
                                className="text-button"
                                aria-label={"Edit " + p.name}
                                disabled={actionBusy || receptionLoading}
                                onClick={() => openPatientEditor(p)}
                              >
                                Edit
                              </button>
                              <button
                                className="text-button"
                                onClick={() => {
                                  navigate("Patient history");
                                  setFilter("All appointments");
                                  setHistoryPatient(p);
                                }}
                              >
                                History
                              </button>
                              <button
                                className="row-button"
                                aria-label={"Book " + p.name}
                                onClick={() => startBooking(p, p.patientId)}
                              >
                                <Icon name="chevron" size={16} />
                              </button>
                            </div>
                          ) : (
                            !["Cancelled", "Completed"].includes(p.status) && (
                              <div className="button-row">
                                <button
                                  className="text-button"
                                  disabled={
                                    actionBusy ||
                                    p.status === "In consultation" ||
                                    (!!p.prescriptionStatus && p.prescriptionStatus !== "cancelled")
                                  }
                                  onClick={() => {
                                    const appointment = receptionAppointments.find(
                                      (entry) => entry.id === p.id,
                                    );
                                    if (appointment) startBooking(p, p.patientId, appointment);
                                  }}
                                >
                                  Reschedule
                                </button>
                                <button
                                  className="text-button"
                                  disabled={
                                    actionBusy ||
                                    ["approved", "partially_dispensed"].includes(
                                      p.prescriptionStatus ?? "",
                                    )
                                  }
                                  onClick={() => {
                                    if (
                                      window.confirm(
                                        "Cancel this OPD appointment for " + p.name + "?",
                                      )
                                    ) {
                                      void runAction(
                                        () => cancelAppointment(p.id),
                                        "Appointment cancelled",
                                      );
                                    }
                                  }}
                                >
                                  Cancel
                                </button>
                              </div>
                            )
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!filteredPatients.length && (
                  <div className="empty-state">
                    <Icon name="search" />
                    <h4>
                      {patientSearchLoading
                        ? "Searching clinic records…"
                        : isReception && receptionError
                          ? "Clinic records unavailable"
                          : "No patients found"}
                    </h4>
                    <p>
                      {patientSearchLoading
                        ? "Searching the connected clinic database."
                        : isReception && receptionError
                          ? "Start the backend or retry the clinic connection."
                          : "Try a different name or status filter."}
                    </p>
                  </div>
                )}
              </div>
              <div className="table-footer">
                <span>
                  Showing {filteredPatients.length}{" "}
                  {tab === "Patients" ? "patients" : "appointments"}
                  <span className="footer-dot">·</span>All times in IST
                </span>
                <span>
                  <span className="online-dot" />
                  Updated just now
                </span>
              </div>
            </section>
          )}

          {showInventory && (
            <section className="card records-card">
              <SectionTitle
                title="Medicine inventory"
                subtitle="The right medicine, at the right time."
              >
                <Button secondary icon="plus" onClick={() => openStock()}>
                  Request stock
                </Button>
              </SectionTitle>
              <div className="table-toolbar">
                <div className="table-tabs">
                  <button className="selected">
                    All medicines <span>{store.medicines.length}</span>
                  </button>
                </div>
                <div className="search-field">
                  <Icon name="search" size={16} />
                  <input
                    aria-label="Search medicines"
                    placeholder="Search medicine or salt..."
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </div>
              </div>
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>MEDICINE</th>
                      <th>ACTIVE INGREDIENT</th>
                      <th>STRENGTH / FORM</th>
                      <th>AVAILABLE STOCK</th>
                      <th>STATUS</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {filteredMeds.map((m) => (
                      <tr key={m.name}>
                        <td>
                          <div className="patient-cell">
                            <span className="medicine-symbol">
                              <Icon name="pill" size={19} />
                            </span>
                            <strong>{m.name}</strong>
                          </div>
                        </td>
                        <td>{m.salt}</td>
                        <td>
                          {m.strength}
                          <small className="table-subtext">{m.form}</small>
                        </td>
                        <td>
                          <strong>{m.qty}</strong> <span className="muted-text">tablets</span>
                        </td>
                        <td>
                          <Badge tone={!m.qty ? "red" : m.qty <= 30 ? "amber" : "green"}>
                            {!m.qty ? "Out of stock" : m.qty <= 30 ? "Low stock" : "In stock"}
                          </Badge>
                        </td>
                        <td>
                          <button className="text-button" onClick={() => openStock(m.id)}>
                            Manage
                            <Icon name="chevron" size={14} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!filteredMeds.length && (
                  <div className="empty-state">
                    No matching medicines. Try a different name or salt.
                  </div>
                )}
              </div>
              <div className="table-footer">
                <span>
                  {store.medicines.length} medicines <span className="footer-dot">·</span>Stock
                  updates after confirmed dispensing
                </span>
                <span>
                  <Icon name="shield" size={13} />
                  Verified inventory
                </span>
              </div>
            </section>
          )}

          {showPrescriptions && (
            <section className="card records-card">
              <SectionTitle
                title={isDoctor ? "Prescriptions" : "Prescription fulfilment"}
                subtitle={
                  isDoctor
                    ? "Drafts and approved prescriptions for the selected doctor."
                    : "Only approved prescriptions appear here."
                }
              />
              <div className="prescription-layout">
                <div className="prescription-list">
                  {visiblePrescriptions.map((prescription) => {
                    const appointment = receptionAppointments.find(
                      (item) => item.id === prescription.appointmentId,
                    );
                    if (!appointment) return null;
                    const patient = appointment.patient;
                    return (
                      <button
                        className={selectedId === appointment.id ? "selected-rx" : ""}
                        key={prescription.id}
                        disabled={actionBusy}
                        onClick={() => {
                          if (isDoctor && prescription.status === "draft")
                            openConsultation(receptionAppointment(appointment));
                          else setSelectedId(appointment.id);
                          setFormError("");
                        }}
                      >
                        <Avatar name={patient.name} small />
                        <span>
                          <strong>{patient.name}</strong>
                          <small>
                            {patientDisplayId(patient.id)} · {appointment.scheduledAt.slice(0, 10)}{" "}
                            · {appointment.session}
                          </small>
                        </span>
                        <Badge tone={prescription.status === "approved" ? "green" : "neutral"}>
                          {statusLabel(prescription.status)}
                        </Badge>
                        <Icon name="chevron" size={15} />
                      </button>
                    );
                  })}
                  {!visiblePrescriptions.length && (
                    <div className="empty-state">
                      <Icon name="file" size={28} />
                      <h4>
                        {isDoctor
                          ? "No prescriptions for this doctor"
                          : "No approved prescriptions yet"}
                      </h4>
                    </div>
                  )}
                </div>
                {activeRx && selected && (
                  <div className="prescription-details">
                    <div className="rx-patient-heading">
                      <div>
                        <h3>{selected.name}</h3>
                        <p>
                          {selected.age} years · {selected.sex} · {selected.displayId}
                        </p>
                        <p>
                          {selected.doctor} · {selected.appointmentDate} · {selected.session}
                        </p>
                      </div>
                      <Badge tone={activeRx.status === "approved" ? "green" : "neutral"}>
                        {statusLabel(activeRx.status)}
                      </Badge>
                    </div>
                    {activeRx.items.map((item) => {
                      const original = store.medicines.find(
                        (medicine) => medicine.id === item.medicineId,
                      );
                      if (!original) return null;
                      const line = dispenseLines.find((entry) => entry.id === item.id)!;
                      const actual = store.medicines.find(
                        (medicine) => medicine.id === line.medicineId,
                      );
                      const enough =
                        (actual?.qty ?? 0) >= (requiredStock.get(line.medicineId) ?? item.quantity);
                      const decision = selectedSubstitutions.find(
                        (request) => request.itemId === item.id,
                      );
                      const alternatives = store.medicines.filter(
                        (medicine) =>
                          medicine.id !== original.id &&
                          medicine.salt === original.salt &&
                          medicine.strength === original.strength &&
                          medicine.form === original.form &&
                          medicine.qty >= (requiredStock.get(medicine.id) ?? 0) + item.quantity,
                      );
                      return (
                        <div className="medicine-detail" key={item.id}>
                          <div>
                            <strong>{original.name}</strong>
                            <Badge
                              tone={enough || activeRx.status === "dispensed" ? "green" : "red"}
                            >
                              {activeRx.status === "dispensed"
                                ? "Dispensed"
                                : enough
                                  ? "Available"
                                  : "Insufficient stock"}
                            </Badge>
                          </div>
                          <p>
                            {[item.dosage, item.frequency, item.food, item.duration]
                              .filter(Boolean)
                              .join(" · ")}
                          </p>
                          <small>
                            Quantity to dispense: {item.quantity} {original.form.toLowerCase()}
                            {item.quantity === 1 ? "" : "s"}
                          </small>
                          {decision?.status === "approved" && (
                            <div className="inline-message success">
                              <Icon name="check" size={16} /> Doctor approved {actual?.name} for
                              this item
                            </div>
                          )}
                          {decision?.status === "pending" && (
                            <Badge tone="amber">Awaiting doctor approval</Badge>
                          )}
                          {decision?.status === "rejected" && (
                            <Badge tone="red">Previous candidate rejected</Badge>
                          )}
                          {isPharmacy &&
                            !enough &&
                            activeRx.status === "approved" &&
                            decision?.status !== "pending" && (
                              <div className="substitution-box">
                                {decision?.status === "approved" || !alternatives.length ? (
                                  <p>Wait for stock of the authorized medicine.</p>
                                ) : (
                                  alternatives.map((medicine) => (
                                    <div key={medicine.id}>
                                      <h4>Matching alternative: {medicine.name}</h4>
                                      <p>
                                        {medicine.salt} · {medicine.strength} · {medicine.form} ·{" "}
                                        {medicine.qty} in stock
                                      </p>
                                      <Button
                                        secondary
                                        icon="shield"
                                        disabled={actionBusy}
                                        onClick={() =>
                                          void runAction(
                                            () =>
                                              proposeSubstitution(
                                                activeRx.id,
                                                item.id,
                                                medicine.id,
                                              ),
                                            "Substitution request sent to the assigned doctor",
                                          )
                                        }
                                      >
                                        Request approval for {medicine.name}
                                      </Button>
                                    </div>
                                  ))
                                )}
                              </div>
                            )}
                        </div>
                      );
                    })}
                    {activeRx.advice && (
                      <div className="rx-notes">
                        <strong>Advice</strong>
                        <p>{activeRx.advice}</p>
                      </div>
                    )}
                    {activeRx.tests && (
                      <div className="rx-notes">
                        <strong>Recommended tests</strong>
                        <p>{activeRx.tests}</p>
                      </div>
                    )}
                    {isPharmacy && activeRx.status === "approved" && (
                      <div className="card-actions">
                        <span>
                          {canDispense
                            ? "Stock changes only after confirmation."
                            : "Resolve pending approvals or insufficient stock first."}
                        </span>
                        <Button
                          icon="check"
                          disabled={actionBusy || !canDispense}
                          onClick={() => openDispense(activeRx, dispenseLines)}
                        >
                          Confirm dispensing
                        </Button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </section>
          )}

          {isDoctor && tab === "Approval inbox" && (
            <section className="card detail-card">
              <SectionTitle
                title="Medicine-substitution approvals"
                subtitle="Review the proposed medicine and the original prescription item."
              />
              <div className="table-tabs inbox-tabs">
                <button
                  className={!approvalFilter ? "selected" : ""}
                  onClick={() => setApprovalFilter(false)}
                >
                  Pending
                </button>
                <button
                  className={approvalFilter ? "selected" : ""}
                  onClick={() => setApprovalFilter(true)}
                >
                  Decision history
                </button>
              </div>
              {doctorSubstitutions
                .filter((request) => (request.status !== "pending") === approvalFilter)
                .map((request) => {
                  const prescription = store.prescriptions.find(
                    (item) => item.id === request.prescriptionId,
                  );
                  const appointment = receptionAppointments.find(
                    (item) => item.id === prescription?.appointmentId,
                  );
                  const original = store.medicines.find(
                    (item) => item.id === request.originalMedicineId,
                  );
                  const proposed = store.medicines.find(
                    (item) => item.id === request.proposedMedicineId,
                  );
                  const line = prescription?.items.find((item) => item.id === request.itemId);
                  if (!appointment || !original || !proposed || !line) return null;
                  return (
                    <div className="approval-card" key={request.id}>
                      <div className="rx-patient-heading">
                        <div>
                          <h3>{appointment.patient.name}</h3>
                          <p>
                            {patientDisplayId(appointment.patientId)} ·{" "}
                            {appointment.scheduledAt.slice(0, 10)} · {appointment.session}
                          </p>
                        </div>
                        <Badge
                          tone={
                            request.status === "approved"
                              ? "green"
                              : request.status === "pending"
                                ? "amber"
                                : "red"
                          }
                        >
                          {statusLabel(request.status)}
                        </Badge>
                      </div>
                      <div className="medicine-detail">
                        <strong>Original: {original.name}</strong>
                        <p>
                          Proposed: {proposed.name} · {proposed.salt} · {proposed.strength} ·{" "}
                          {proposed.form}
                        </p>
                        <small>
                          Quantity requested: {line.quantity} · Stock available: {proposed.qty}
                        </small>
                      </div>
                      {request.status === "pending" && (
                        <div className="card-actions">
                          <div className="button-row">
                            <Button
                              secondary
                              disabled={actionBusy}
                              onClick={() => decide(request, "rejected", proposed.name)}
                            >
                              Reject
                            </Button>
                            <Button
                              icon="check"
                              disabled={actionBusy || proposed.qty < line.quantity}
                              onClick={() => decide(request, "approved", proposed.name)}
                            >
                              Approve {proposed.name}
                            </Button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              {!doctorSubstitutions.some(
                (request) => (request.status !== "pending") === approvalFilter,
              ) && (
                <div className="empty-state">
                  <Icon name="shield" />
                  <h4>{approvalFilter ? "No decisions yet" : "No pending requests"}</h4>
                </div>
              )}
            </section>
          )}

          {isPharmacy && tab === "Supply requests" && (
            <section className="card detail-card">
              <SectionTitle
                title="Supply requests"
                subtitle="Requests stay pending until you confirm the stock has arrived."
              >
                <Button icon="plus" onClick={() => openStock()}>
                  Request stock
                </Button>
              </SectionTitle>
              {store.supplies.length ? (
                <div className="table-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>REQUEST ID</th>
                        <th>MEDICINE</th>
                        <th>QUANTITY</th>
                        <th>STATUS</th>
                        <th>ACTION</th>
                      </tr>
                    </thead>
                    <tbody>
                      {store.supplies.map((s) => (
                        <tr key={s.id}>
                          <td title={s.id}>{s.id.slice(0, 8).toUpperCase()}</td>
                          <td>
                            <strong>
                              {
                                store.medicines.find((medicine) => medicine.id === s.medicineId)
                                  ?.name
                              }
                            </strong>
                          </td>
                          <td>{s.quantity} tablets</td>
                          <td>
                            <Badge tone={s.status === "pending" ? "amber" : "green"}>
                              {statusLabel(s.status)}
                            </Badge>
                          </td>
                          <td>
                            {["pending", "approved", "ordered"].includes(s.status) && (
                              <Button
                                secondary
                                disabled={actionBusy}
                                onClick={() => {
                                  const medicine = store.medicines.find(
                                    (entry) => entry.id === s.medicineId,
                                  );
                                  if (
                                    window.confirm(
                                      "Confirm receipt of " +
                                        s.quantity +
                                        " units of " +
                                        medicine?.name +
                                        "?",
                                    )
                                  ) {
                                    void runAction(
                                      () => confirmStockReceipt(s.id),
                                      "Stock received. Inventory updated.",
                                    );
                                  }
                                }}
                              >
                                Confirm receipt
                              </Button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="empty-state">
                  <Icon name="box" size={30} />
                  <h4>No supply requests yet</h4>
                  <p>Request stock to keep your pharmacy ready.</p>
                </div>
              )}
            </section>
          )}

          <footer className="app-footer">
            <span className="footer-brand">BoloCare</span>
            <span>Demo data, Not for clinical use.</span>
            <span className="sync-indicator">
              <span className={"online-dot" + (receptionError ? " offline" : "")} />
              {receptionError
                ? "Clinic API unavailable"
                : receptionLoading
                  ? "Connecting to clinic API…"
                  : "Connected to clinic API"}
            </span>
            {store.resetEnabled && (
              <Button
                secondary
                disabled={actionBusy}
                onClick={() => {
                  setResetText("");
                  setFormError("");
                  setModal("reset");
                }}
              >
                Reset demo
              </Button>
            )}
          </footer>
        </main>
      </div>

      {toast && (
        <div className="toast" role="status">
          <span>
            <Icon name="check" size={17} />
          </span>
          {toast}
          <button aria-label="Dismiss notification" onClick={() => setToast("")}>
            <Icon name="close" size={16} />
          </button>
        </div>
      )}
      {modal && (
        <div
          className="modal-backdrop"
          onClick={() => {
            if (!actionBusy && !bookingSaving) setModal(null);
          }}
        >
          <section
            className={`modal ${modal === "help" ? "wide-modal" : ""}`}
            role="dialog"
            aria-modal="true"
            aria-labelledby="modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              className="modal-close icon-btn"
              aria-label="Close dialog"
              disabled={actionBusy || bookingSaving}
              onClick={() => setModal(null)}
            >
              <Icon name="close" />
            </button>
            {(modal === "register" || modal === "edit-patient" || modal === "booking") && (
              <>
                <div className="modal-symbol">
                  <Icon name={modal === "booking" ? "calendar" : "users"} size={25} />
                </div>
                <div className="eyebrow">RECEPTION WORKSPACE</div>
                <h2 id="modal-title">
                  {modal === "register"
                    ? "A warm welcome starts here."
                    : modal === "edit-patient"
                      ? "Edit patient details"
                      : bookingStep === 0
                        ? "Let’s find the right OPD."
                        : "Ready when you are."}
                </h2>
                <p className="modal-intro">
                  {modal === "register"
                    ? "Enter fictional patient details. You can dictate the name into the focused text field."
                    : modal === "edit-patient"
                      ? `Update the record for ${editingPatient ? patientDisplayId(editingPatient.id) : "this patient"}.`
                      : bookingStep === 0
                        ? "Verify patient details and choose an available session."
                        : "Review the complete appointment before confirming."}
                </p>
                {bookingStep === 0 || modal !== "booking" ? (
                  <>
                    <div className="form-grid">
                      <label className="full-width">
                        Full name
                        <input
                          autoFocus
                          disabled={!!bookingAppointmentId || bookingSaving}
                          value={booking.name}
                          onChange={(e) => setBooking({ ...booking, name: e.target.value })}
                          placeholder="Patient’s full name"
                          maxLength={120}
                        />
                      </label>
                      <label className="full-width">
                        Phone number
                        <div className="phone-input">
                          <span>+91</span>
                          <input
                            disabled={!!bookingAppointmentId || bookingSaving}
                            inputMode="numeric"
                            maxLength={10}
                            value={booking.phone}
                            onChange={(e) =>
                              setBooking({ ...booking, phone: e.target.value.replace(/\D/g, "") })
                            }
                            placeholder="10-digit mobile number"
                          />
                        </div>
                      </label>
                      <label>
                        Age
                        <input
                          type="number"
                          disabled={!!bookingAppointmentId || bookingSaving}
                          min={1}
                          max={120}
                          value={booking.age || ""}
                          onChange={(e) => setBooking({ ...booking, age: Number(e.target.value) })}
                          placeholder="Age in years"
                        />
                      </label>
                      <label>
                        Sex
                        <select
                          value={booking.sex}
                          disabled={!!bookingAppointmentId || bookingSaving}
                          onChange={(e) => setBooking({ ...booking, sex: e.target.value })}
                        >
                          <option value="">Choose sex</option>
                          <option>Male</option>
                          <option>Female</option>
                          <option>Other</option>
                        </select>
                      </label>
                    </div>
                    {modal !== "edit-patient" && duplicateNeedsReview && duplicate && (
                      <div className="duplicate-warning">
                        <Icon name="users" size={20} />
                        <div>
                          <strong>This phone number is already registered.</strong>
                          <p>
                            {duplicate.name} · {duplicate.age} years · {duplicate.sex}
                          </p>
                          <button
                            className="text-button"
                            onClick={() => {
                              setBooking((current) => ({
                                ...current,
                                id: duplicate.id,
                                name: duplicate.name,
                                phone: duplicate.phone,
                                age: duplicate.age,
                                sex: duplicate.sex,
                              }));
                              setBookingPatientId(duplicate.id);
                              setToast(
                                "Existing patient record retrieved. Please verify the details.",
                              );
                            }}
                          >
                            Retrieve existing patient <Icon name="arrow" size={14} />
                          </button>
                        </div>
                      </div>
                    )}
                    {modal === "booking" && (
                      <>
                        <label className="standalone-label">
                          Appointment date
                          <input
                            type="date"
                            min={getClinicDate()}
                            value={bookingDate}
                            disabled={bookingSaving}
                            onChange={(event) => {
                              setBookingDate(event.target.value);
                              setBooking((current) => ({ ...current, session: "" }));
                              setFormError("");
                            }}
                          />
                        </label>
                        <label className="standalone-label">
                          Doctor
                          <select
                            value={bookingDoctorId}
                            disabled={bookingSaving}
                            onChange={(e) => {
                              const doctor = bookingDoctors.find(
                                (item) => item.id === e.target.value,
                              );
                              setBookingDoctorId(e.target.value);
                              if (doctor) {
                                const nextSession = preferredSession(doctor);
                                setBooking((current) => ({
                                  ...current,
                                  doctor: doctor.name,
                                  session: nextSession?.label || "",
                                }));
                              }
                            }}
                          >
                            <option value="">Choose doctor</option>
                            {bookingDoctors.map((doctor) => (
                              <option key={doctor.id} value={doctor.id}>
                                {doctor.name}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="standalone-label">OPD sessions</label>
                        {bookingDate && !bookingDoctors.length && (
                          <div className="inline-message">
                            No active doctors loaded for this date.
                          </div>
                        )}
                        <div className="session-options">
                          {(selectedBookingDoctor?.availableSessions || []).map((session) => (
                            <button
                              key={session.code}
                              type="button"
                              disabled={!session.available || bookingSaving}
                              className={booking.session === session.label ? "chosen" : ""}
                              onClick={() =>
                                setBooking((current) => ({ ...current, session: session.label }))
                              }
                              title={
                                session.available
                                  ? "Queue-based OPD session"
                                  : "This session is unavailable for the selected doctor"
                              }
                            >
                              <Icon name="clock" size={17} />
                              <strong>{session.label}</strong>
                              <small>
                                {session.code === "morning" ? "Morning" : "Afternoon"} ·{" "}
                                {session.available
                                  ? `Available · ${session.bookedCount} booked`
                                  : "Unavailable"}
                              </small>
                              {booking.session === session.label && <Icon name="check" size={16} />}
                            </button>
                          ))}
                        </div>
                        <div className="inline-message">
                          <Icon name="help" size={15} />
                          OPD is session-based. Patients are seen in queue order.
                        </div>
                      </>
                    )}
                  </>
                ) : (
                  <div className="confirmation-summary">
                    <div>
                      <span>Patient name</span>
                      <strong>{booking.name}</strong>
                    </div>
                    <div>
                      <span>Age / Sex</span>
                      <strong>
                        {booking.age} years / {booking.sex}
                      </strong>
                    </div>
                    <div>
                      <span>Phone number</span>
                      <strong>+91 {booking.phone}</strong>
                    </div>
                    <div>
                      <span>Doctor</span>
                      <strong>{booking.doctor}</strong>
                    </div>
                    <div>
                      <span>Appointment</span>
                      <strong>
                        {bookingDate} · {booking.session}
                      </strong>
                    </div>
                    <div>
                      <span>Clinic</span>
                      <strong>Sunrise Family Clinic, Pune</strong>
                    </div>
                  </div>
                )}
                {formError && (
                  <div className="inline-message error" role="alert">
                    {formError}
                  </div>
                )}
                <div className="modal-actions">
                  <Button
                    secondary
                    disabled={bookingSaving}
                    onClick={() => (bookingStep ? setBookingStep(0) : setModal(null))}
                  >
                    {bookingStep ? "Back to edit" : "Cancel"}
                  </Button>
                  <Button
                    icon={bookingStep ? "check" : "arrow"}
                    disabled={
                      !receptionReady ||
                      receptionLoading ||
                      bookingSaving ||
                      (modal === "booking" && !bookingDate)
                    }
                    onClick={() => {
                      if (modal === "booking") void confirmBooking();
                      else if (modal === "edit-patient") void savePatientEdit();
                      else void registerPatientAndContinue();
                    }}
                  >
                    {bookingSaving
                      ? "Saving…"
                      : modal === "register"
                        ? "Register & continue"
                        : modal === "edit-patient"
                          ? "Save changes"
                          : bookingStep
                            ? bookingAppointmentId
                              ? "Confirm reschedule"
                              : "Confirm appointment"
                            : "Review appointment"}
                  </Button>
                </div>
                <p className="demo-note">
                  Fictional demo records only. Do not enter real patient data.
                </p>
              </>
            )}
            {modal === "invoice" && (
              <>
                <div className="success-circle">
                  <Icon name="check" size={30} />
                </div>
                <h2 id="modal-title">You’re all booked.</h2>
                <p className="modal-intro">
                  The appointment is confirmed for {lastBooked?.scheduledAt.slice(0, 10)}.
                </p>
                <div className="invoice-preview">
                  <div className="invoice-brand">
                    BoloCare <span>APPOINTMENT SLIP</span>
                  </div>
                  <div className="confirmation-summary">
                    <div>
                      <span>Patient name</span>
                      <strong>{booking.name}</strong>
                    </div>
                    <div>
                      <span>Age</span>
                      <strong>{booking.age} years</strong>
                    </div>
                    <div>
                      <span>Sex</span>
                      <strong>{booking.sex}</strong>
                    </div>
                    <div>
                      <span>Doctor name</span>
                      <strong>{booking.doctor}</strong>
                    </div>
                    <div>
                      <span>Appointment session</span>
                      <strong>
                        {lastBooked?.scheduledAt.slice(0, 10)} · {booking.session}
                      </strong>
                    </div>
                  </div>
                </div>
                <div className="inline-message success">
                  <Icon name="check" size={17} />
                  SMS confirmation simulated · No real SMS was sent
                </div>
                <div className="modal-actions">
                  <Button
                    secondary
                    icon="download"
                    onClick={() => {
                      const blob = new Blob(
                        [
                          `BOLOCARE — APPOINTMENT SLIP\nPatient name: ${booking.name}\nAge: ${booking.age}\nSex: ${booking.sex}\nDoctor name: ${booking.doctor}\nAppointment: ${lastBooked?.scheduledAt.slice(0, 10)} · ${booking.session}`,
                        ],
                        { type: "text/plain" },
                      );
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement("a");
                      a.href = url;
                      a.download = "BoloCare-appointment.txt";
                      a.click();
                      URL.revokeObjectURL(url);
                    }}
                  >
                    Download slip
                  </Button>
                  <Button
                    icon="arrow"
                    onClick={() => {
                      if (lastBooked) openDoctorQueue(lastBooked);
                    }}
                  >
                    Go to doctor’s queue
                  </Button>
                </div>
              </>
            )}
            {modal === "stock" && (
              <>
                <h2 id="modal-title">Request stock</h2>
                <p className="modal-intro">Inventory increases when you confirm receipt.</p>
                <label className="standalone-label">
                  Medicine
                  <select
                    value={stockMedicineId}
                    onChange={(event) => setStockMedicineId(event.target.value)}
                  >
                    <option value="">Choose medicine</option>
                    {store.medicines.map((medicine) => (
                      <option key={medicine.id} value={medicine.id}>
                        {medicine.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="standalone-label">
                  Quantity
                  <input
                    type="number"
                    min={1}
                    max={10000}
                    value={stockQty || ""}
                    onChange={(event) => setStockQty(Number(event.target.value))}
                  />
                </label>
                {formError && (
                  <div className="inline-message error" role="alert">
                    {formError}
                  </div>
                )}
                <div className="modal-actions">
                  <Button secondary disabled={actionBusy} onClick={() => setModal(null)}>
                    Cancel
                  </Button>
                  <Button
                    disabled={actionBusy || !stockMedicineId || stockQty < 1}
                    onClick={() =>
                      void runAction(
                        () => createStockRequest(stockMedicineId, stockQty),
                        "Supply request created",
                        () => {
                          setModal(null);
                          navigate("Supply requests");
                        },
                      )
                    }
                  >
                    Create supply request
                  </Button>
                </div>
              </>
            )}
            {modal === "reset" && (
              <>
                <h2 id="modal-title">Reset demo data?</h2>
                <p className="modal-intro">
                  This clears registrations, bookings, prescriptions and stock changes in this demo
                  database and restores the fictional fixtures.
                </p>
                <label className="standalone-label">
                  Enter RESET DEMO to confirm
                  <input
                    value={resetText}
                    autoComplete="off"
                    onChange={(event) => setResetText(event.target.value)}
                  />
                </label>
                {formError && (
                  <div className="inline-message error" role="alert">
                    {formError}
                  </div>
                )}
                <div className="modal-actions">
                  <Button secondary disabled={actionBusy} onClick={() => setModal(null)}>
                    Cancel
                  </Button>
                  <Button
                    disabled={actionBusy || resetText !== "RESET DEMO"}
                    onClick={() =>
                      void runAction(
                        () => resetDemo(resetText),
                        "Fictional demo data restored",
                        () => {
                          setModal(null);
                          setLastBooked(null);
                          switchRole("Reception");
                        },
                      )
                    }
                  >
                    Restore demo data
                  </Button>
                </div>
              </>
            )}
            {modal === "notifications" && (
              <>
                <h2 id="modal-title">Your clinic, in the loop.</h2>
                <p className="modal-intro">Updates from your connected workspace.</p>
                <div className="notification-item">
                  <Icon name="calendar" />
                  <div>
                    <strong>{patientCount} registered patients</strong>
                    <p>Check the appointment list for the latest queue.</p>
                  </div>
                </div>
                <div className="notification-item">
                  <Icon name="shield" />
                  <div>
                    <strong>{substitutions.length} pending substitution requests</strong>
                    <p>Switch to Doctor → Approval inbox to review.</p>
                  </div>
                </div>
                <div className="notification-item">
                  <Icon name="file" />
                  <div>
                    <strong>{pendingRx.length} prescriptions ready for pharmacy</strong>
                    <p>Doctor-approved and waiting to be dispensed.</p>
                  </div>
                </div>
              </>
            )}
            {modal === "help" && (
              <>
                <div className="modal-symbol">
                  <Icon name="spark" size={25} />
                </div>
                <h2 id="modal-title">Less typing. More caring.</h2>
                <p className="modal-intro">
                  Open the Wispr Flow desktop app, focus the command field, and hold your Flow
                  shortcut while you speak. On Windows the default is Ctrl + Win. Release it to run
                  the dictated command. Press Enter to submit commands you type.
                </p>
                <div className="help-examples">
                  <div>
                    <Icon name="calendar" />
                    <h4>At reception</h4>
                    <p>“Register Demo Rao, phone number 0000009877, age 29, female.”</p>
                    <p>“Book Rahul Verma with Dr. Sharma tomorrow afternoon.”</p>
                  </div>
                  <div>
                    <Icon name="heart" />
                    <h4>During consultation</h4>
                    <p>“Prescribe Cetzine, one tablet once daily after food for three days.”</p>
                  </div>
                  <div>
                    <Icon name="pill" />
                    <h4>In the pharmacy</h4>
                    <p>“Check availability of Cetzine.”</p>
                    <p>“Dispense prescription for Rahul Verma.”</p>
                  </div>
                </div>
                <div className="inline-message">
                  <Icon name="help" size={18} />
                  <span>
                    The demo interprets specific English commands. Choose English in Wispr Flow when
                    you dictate the examples above.
                  </span>
                </div>
                <h4 className="help-subtitle">When something isn’t clear</h4>
                <div className="help-errors">
                  {[
                    [
                      "Background noise / unclear pronunciation",
                      "Move closer, find a quiet space and retry. Always verify the transcript.",
                    ],
                    [
                      "Similar patient or medicine names",
                      "Check the full name, phone, active ingredient and strength before proceeding.",
                    ],
                    [
                      "Confusing numbers / missing information",
                      "Review the transcript and correct the fields before saving the draft.",
                    ],
                    [
                      "Unavailable session / out-of-stock medicine",
                      "Choose an open OPD. Request stock or doctor approval for a matching alternative.",
                    ],
                    [
                      "Dictation doesn’t appear",
                      "Check that Wispr Flow is running and the command field is focused. You can also type your command.",
                    ],
                  ].map(([a, b]) => (
                    <div key={a}>
                      <strong>{a}</strong>
                      <p>{b}</p>
                    </div>
                  ))}
                </div>
                <Button onClick={() => setModal(null)}>Got it, let’s begin</Button>
              </>
            )}
          </section>
        </div>
      )}
      {confirmation && (
        <div
          className="modal-backdrop"
          onClick={() => {
            if (!busy.current) setConfirmation(null);
          }}
        >
          <section
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="confirm-title"
            onClick={(event) => event.stopPropagation()}
          >
            <button
              className="modal-close icon-btn"
              aria-label="Close confirmation"
              disabled={actionBusy}
              onClick={() => setConfirmation(null)}
            >
              <Icon name="close" />
            </button>
            <div className="modal-symbol">
              <Icon name="shield" size={26} />
            </div>
            <h2 id="confirm-title">
              {confirmation.kind === "approve"
                ? "Approve this prescription?"
                : "Confirm medicine dispensing?"}
            </h2>
            <p className="modal-intro">
              {confirmation.kind === "approve"
                ? "Approve the saved prescription for " +
                  selected?.name +
                  " and send it to pharmacy."
                : "Confirm that these medicines were verified and handed to " +
                  selected?.name +
                  "."}
            </p>
            {confirmation.kind === "approve" ? (
              <>
                <ul>
                  {confirmation.prescription.items.map((item) => (
                    <li key={item.id}>
                      {store.medicines.find((medicine) => medicine.id === item.medicineId)?.name} ·{" "}
                      {[
                        item.dosage,
                        item.frequency,
                        item.food,
                        item.duration,
                        `Qty ${item.quantity}`,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </li>
                  ))}
                </ul>
                {confirmation.prescription.advice && (
                  <p>
                    <strong>Precautions &amp; advice</strong> {confirmation.prescription.advice}
                  </p>
                )}
                {confirmation.prescription.tests && (
                  <p>
                    <strong>Recommended tests</strong> {confirmation.prescription.tests}
                  </p>
                )}
              </>
            ) : (
              <ul>
                {confirmation.items.map((item) => (
                  <li key={item.id}>
                    {item.name} · Qty {item.quantity}
                  </li>
                ))}
              </ul>
            )}
            {formError && (
              <div className="inline-message error" role="alert">
                {formError}
              </div>
            )}
            <div className="modal-actions">
              <Button secondary disabled={actionBusy} onClick={() => setConfirmation(null)}>
                Back to review
              </Button>
              <Button icon="check" disabled={actionBusy} onClick={confirmWorkflow}>
                {confirmation.kind === "approve"
                  ? "Approve & send to pharmacy"
                  : "Confirm & update stock"}
              </Button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
