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
  type Medicine,
  type Patient,
  type Role,
  type RxItem,
  type Prescription,
  type Substitution,
  type Workflow,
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
  | "stock"
  | "reset"
  | null;
type DispenseLine = { id: string; medicineId: string; name: string; quantity: number };
const emptyConsultationDraft = { items: [blankItem], revision: 0, advice: "", tests: "" };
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
const clinicTimeZone = "Asia/Kolkata";
const clinicDateFormat = new Intl.DateTimeFormat("en-IN", {
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: clinicTimeZone,
});
const clinicTimeFormat = new Intl.DateTimeFormat("en-IN", {
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
  timeZone: clinicTimeZone,
});
type ReceptionRow = Patient & {
  patientId: string;
  displayId: string;
  updatedAt: string;
  appointmentDate?: string;
  prescriptionStatus?: Prescription["status"] | null;
};

function missingPatientDetails(patient: PatientInput): string[] {
  const nameLength = patient.name.trim().length;
  const fields = [
    { label: "full name", valid: nameLength >= 1 && nameLength <= 120 },
    { label: "10-digit phone number", valid: /^\d{10}$/.test(patient.phone) },
    { label: "age (1–120)", valid: patientAgeIsValid(patient.age) },
    { label: "sex", valid: ["Male", "Female", "Other"].includes(patient.sex) },
  ];
  return fields.filter(({ valid }) => !valid).map(({ label }) => label);
}

function patientAgeIsValid(age: number): boolean {
  return Number.isInteger(age) && age >= 1 && age <= 120;
}

function isBookingConfirmation(transcript: string): boolean {
  return /^confirm\s+booking[.!?]*$/i.test(transcript.trim());
}

function matchesRegistration(existing: ApiPatient, patient: PatientInput) {
  return existing.phone === patient.phone && samePatientDemographics(existing, patient);
}

function samePatientDemographics(record: ApiPatient, input: PatientInput): boolean {
  return (
    record.name.toLowerCase() === input.name.trim().toLowerCase() &&
    record.age === input.age &&
    record.sex === input.sex
  );
}

function loadWorkspaceForDoctor({ role, doctorId }: { role: Role; doctorId: string }, doctors: ApiDoctor[]) {
  const assigned = doctors.find((doctor) => doctor.id === doctorId) ?? doctors[0];
  return getWorkflow(role, assigned?.id ?? doctorId);
}

function MedicineOptions({
  medicines, allowUnlisted = false,
}: { medicines: readonly Medicine[]; allowUnlisted?: boolean }) {
  return (
    <>
      <option value="">Choose medicine</option>
      {allowUnlisted && <option value="__unlisted__">Enter other tablet</option>}
      {medicines.map((medicine) => (
        <option key={medicine.id} value={medicine.id}>
          {medicine.name}
        </option>
      ))}
    </>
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
    scheduled: "Booked",
    confirmed: "Booked",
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
  return error instanceof Error ? error.message : "Request failed. Try again.";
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
function HeaderClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const date = clinicDateFormat.format(now);
  const time = clinicTimeFormat.format(now);
  return (
    <time className="header-clock" dateTime={now.toISOString()}>
      <span>{date}</span>
      <span>{time}</span>
    </time>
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

type BookingCommand = NonNullable<ReturnType<typeof parseBookingCommand>>;
type RegistrationCommand = Extract<BookingCommand, { kind: "register" }>;
type BookingSchedule = { doctor: ApiDoctor; date: string; session?: string };
type VoiceReply = (state: VoiceState, message: string) => void;

function bookingFormDate(appointment?: ApiAppointment) {
  const today = getClinicDate();
  if (!appointment) return today;
  const bookedDate = appointment.scheduledAt.slice(0, 10);
  return bookedDate < today ? today : bookedDate;
}

function bookingFormPatient(
  patient: Patient = blankPatient,
  id: string,
  doctor: ApiDoctor | undefined,
  session: string,
) {
  return { ...patient, id, doctor: doctor?.name ?? "", session };
}

function bookingSession(slot: BookingSchedule | undefined, appointment: ApiAppointment | undefined, doctor: ApiDoctor | undefined) {
  return [slot?.session, appointment?.session, preferredSession(doctor)?.label, ""].find((label) => label != null)!;
}

function bookingReviewDate(schedule?: BookingSchedule, appointment?: ApiAppointment) {
  return schedule?.date ?? bookingFormDate(appointment);
}

function bookingAppointmentKey(appointment?: ApiAppointment) {
  return appointment?.id ?? null;
}

function bookingDoctorKey(doctor?: ApiDoctor) {
  return doctor?.id ?? "";
}

function bookingIdentity(patient: Pick<Patient, "id"> = blankPatient) {
  return patient.id || "";
}

function initialBookingDetails(
  doctors: ApiDoctor[],
  defaultDoctor: ApiDoctor | undefined,
  patient?: Patient,
  patientId?: string,
  appointment?: ApiAppointment,
  schedule?: BookingSchedule,
) {
  const doctor = resolveBookingFormDoctor(doctors, defaultDoctor, schedule, appointment);
  const id = patientId || bookingIdentity(patient);
  return {
    patient: bookingFormPatient(patient, id, doctor, bookingSession(schedule, appointment, doctor)),
    date: bookingReviewDate(schedule, appointment),
    appointmentId: bookingAppointmentKey(appointment),
    doctorId: bookingDoctorKey(doctor),
  };
}

function needsVisitAge(age: number) {
  return !age || age > 120;
}

function visitSex(answer: string) {
  return ["Male", "Female", "Other"].find((option) => option.toLowerCase() === answer.toLowerCase()) ?? "";
}

function completeVisitDetails(pending: RegistrationCommand, value: string): RegistrationCommand {
  const details = { ...pending.details };
  const answer = value.trim().replace(/[.!?]+$/, "");
  if (!/^\d{10}$/.test(details.phone)) {
    details.phone = answer
      .replace(/^(?:(?:his|her|their) )?(?:phone|mobile)(?: number)?(?: is)?\s+/i, "")
      .replace(/[\s-]/g, "")
      .replace(/^\+91(?=\d{10}$)/, "");
  } else if (needsVisitAge(details.age)) {
    details.age = Number(
      answer.replace(/^(?:age|aged|he is|she is)\s+/i, "").replace(/ years? old$/i, ""),
    );
  } else if (!details.sex) {
    details.sex = visitSex(answer);
  }
  return { ...pending, details };
}

function receptionCommand(value: string, pending: RegistrationCommand | null) {
  return parseBookingCommand(value) ?? (pending && completeVisitDetails(pending, value));
}

function isRegistrationOnly(command: BookingCommand): command is RegistrationCommand {
  return command.kind === "register" && !command.doctor;
}

function voiceBookingLookup(command: BookingCommand) {
  return command.kind === "book" ? command.patient : command.details.phone;
}

function findVoiceBookingPatients(lookup: string) {
  return lookup ? listPatients(lookup) : Promise.resolve([]);
}

function commandDate(date: string | undefined, today: string) {
  if (date === "tomorrow") return getClinicDate(1);
  if (!date || date === "today") return today;
  return date;
}

function doctorForBooking(doctors: ApiDoctor[], requestedName: string | undefined, defaultId?: string) {
  if (requestedName) {
    return doctors.find((doctor) => normalizeDoctorName(doctor.name) === requestedName);
  }
  return doctors.find((doctor) => doctor.id === defaultId) ?? doctors[0];
}

function availableBookingSession(doctor: ApiDoctor, requestedSession: string | undefined) {
  if (!requestedSession) return preferredSession(doctor);
  return doctor.availableSessions.find(
    (session) => session.code === requestedSession && session.available,
  );
}

function dayAfter(date: string) {
  const next = new Date(date + "T00:00:00Z");
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10);
}

async function resolveVoiceBookingSlot(doctor: ApiDoctor, date: string, requestedSession: string | undefined) {
  const session = availableBookingSession(doctor, requestedSession);
  if (session) return { doctor, date, session, note: "" };

  const nextDate = dayAfter(date);
  const nextDoctors = await listDoctors(nextDate);
  const nextDoctor = nextDoctors.find((entry) => entry.id === doctor.id);
  if (nextDoctor) {
    const nextSession = availableBookingSession(nextDoctor, requestedSession);
    if (nextSession) {
      return {
        doctor: nextDoctor,
        date: nextDate,
        session: nextSession,
        note: "Requested session closed. Next option: " + nextDate + ".",
      };
    }
  }
  return null;
}

function matchesBookingPatient(patient: ApiPatient, lookup: string, allowName: boolean) {
  return patient.phone === lookup || (allowName && patient.name.toLowerCase() === lookup.toLowerCase());
}

function isVoiceBookingConfirmation(value: string, review: VoiceBooking | null) {
  if (isBookingConfirmation(value)) return true;
  return review?.kind === "review" && /^yes(?:,? book (?:it|that))?[.!]?$/i.test(value.trim());
}

function canBookWithoutReview(command: BookingCommand, note: string) {
  return !note && command.doctor && command.date && command.session;
}

function appendPrescriptionLine(lines: RxItem[], item: RxItem) {
  if (lines.length === 1 && Object.values(lines[0]).every((value) => !value)) return [item];
  return [...lines, item];
}

type DraftUpdate = Exclude<ReturnType<typeof parsePrescriptionCommand>, { kind: "invalid" }>;

function applyPrescriptionUpdate(lines: RxItem[], update: DraftUpdate): RxItem[] {
  if (update.kind === "add") return appendPrescriptionLine(lines, update.item);
  if (update.kind === "notes") return lines;
  const replacement = update.item ?? { ...blankItem, ...update.target };
  return lines.map((line, index) => index === update.row ? replacement : line);
}

function draftUpdateMessage(update: DraftUpdate) {
  if (update.kind === "notes") return "Draft updated. Review the fields below before saving.";
  if (!update.item) return "Medicine replaced. Add its directions before saving.";
  if (!update.item.dosage) return "Draft updated. Enter the tablet dose before saving.";
  return "Draft updated. Review the fields below before saving.";
}

function resolveBookingFormDoctor(
  doctors: ApiDoctor[],
  defaultDoctor: ApiDoctor | undefined,
  schedule: BookingSchedule | undefined,
  appointment: ApiAppointment | undefined,
) {
  if (schedule?.doctor) return schedule.doctor;
  return doctors.find((doctor) => doctor.id === appointment?.doctorId) ?? defaultDoctor;
}

type PatientTableRowProps = {
  patient: ReceptionRow;
  clinicDate: string;
  isDirectory: boolean;
  isDoctor: boolean;
  actionBusy: boolean;
  receptionLoading: boolean;
  onConsult: (patient: ReceptionRow) => void;
  onEdit: (patient: ReceptionRow) => void;
  onHistory: (patient: ReceptionRow) => void;
  onBook: (patient: ReceptionRow) => void;
  onReschedule: (patient: ReceptionRow) => void;
  onCancel: (patient: ReceptionRow) => void;
};

const closedAppointmentStatuses = ["Cancelled", "Completed"];
const approvedPrescriptionStatuses = ["approved", "partially_dispensed"];
const appointmentTones: Partial<Record<string, "amber" | "blue" | "neutral">> = {
  Waiting: "amber",
  "In consultation": "blue",
  Cancelled: "neutral",
  Completed: "neutral",
};

function PatientContactCell({
  patient, isDoctor, isDirectory,
}: Pick<PatientTableRowProps, "patient" | "isDoctor" | "isDirectory">) {
  if (isDoctor) return patient.prescriptionStatus ? statusLabel(patient.prescriptionStatus) : "—";
  if (isDirectory) return patient.phone;
  return <DoctorCell doctor={patient.doctor} />;
}

function PatientTableRow({ patient, clinicDate, isDirectory, ...actions }: PatientTableRowProps) {
  return (
    <tr role="row">
      <td role="cell" data-field="patient">
        <div className="patient-cell">
          <Avatar name={patient.name} small />
          <span>
            <strong>{patient.name}</strong>
            <small>
              {patient.displayId} <b>·</b> {patient.age} yrs, {patient.sex}
            </small>
          </span>
        </div>
      </td>
      <td role="cell" data-field="contact">
        <PatientContactCell patient={patient} isDoctor={actions.isDoctor} isDirectory={isDirectory} />
      </td>
      {!isDirectory && <AppointmentStatusCells patient={patient} clinicDate={clinicDate} />}
      <td role="cell" data-field="actions">
        <PatientRowActions patient={patient} isDirectory={isDirectory} {...actions} />
      </td>
    </tr>
  );
}

function DoctorCell({ doctor }: { doctor: string }) {
  const dot = doctor.includes("Iyer") || doctor.includes("Meera") ? "purple-dot" : "";
  return (
    <div className="doctor-cell">
      <span className={"doctor-dot " + dot} />
      {doctor}
    </div>
  );
}

function AppointmentStatusCells({ patient, clinicDate }: Pick<PatientTableRowProps, "patient" | "clinicDate">) {
  return (
    <>
      <td role="cell" data-field="session">
        <span className="session-text">
          <Icon name="clock" size={14} />
          {patient.session}
        </span>
        <small className="table-subtext">
          {patient.appointmentDate === clinicDate ? "Today" : (patient.appointmentDate ?? "—")}
        </small>
      </td>
      <td role="cell" data-field="status">
        <Badge tone={appointmentTones[patient.status] ?? "green"}>{patient.status}</Badge>
      </td>
    </>
  );
}

function PatientRowActions({
  patient, isDoctor, isDirectory, actionBusy, receptionLoading,
  onConsult, onEdit, onHistory, onBook, onReschedule, onCancel,
}: Omit<PatientTableRowProps, "clinicDate">) {
  const patientActionsDisabled = actionBusy || receptionLoading;
  if (isDoctor) {
    return (
      <button
        className="btn secondary"
        disabled={patientActionsDisabled}
        aria-label={"Open visit for " + patient.name}
        onClick={() => onConsult(patient)}
      >
        Open visit <Icon name="chevron" size={16} />
      </button>
    );
  }
  if (isDirectory) {
    return (
      <div className="button-row patient-actions">
        <button type="button" className="btn secondary" aria-label={"Edit " + patient.name}
          disabled={patientActionsDisabled} onClick={() => onEdit(patient)}>
          Edit
        </button>
        <button type="button" className="btn secondary" aria-label={"History for " + patient.name}
          onClick={() => onHistory(patient)}>
          History
        </button>
        <button type="button" className="btn primary" aria-label={"Book " + patient.name}
          onClick={() => onBook(patient)}>
          Book
        </button>
      </div>
    );
  }
  return <AppointmentActions patient={patient} actionBusy={actionBusy} onReschedule={onReschedule} onCancel={onCancel} />;
}

function canRescheduleAppointment(patient: ReceptionRow) {
  return patient.status !== "In consultation" && (patient.prescriptionStatus ?? "cancelled") === "cancelled";
}

function AppointmentActions({
  patient, actionBusy, onReschedule, onCancel,
}: Pick<PatientTableRowProps, "patient" | "actionBusy" | "onReschedule" | "onCancel">) {
  if (closedAppointmentStatuses.includes(patient.status)) return null;
  const status = String(patient.prescriptionStatus);
  const canReschedule = canRescheduleAppointment(patient);
  return (
    <div className="button-row">
      <button className="text-button" disabled={actionBusy || !canReschedule}
        onClick={() => onReschedule(patient)}>
        Reschedule
      </button>
      <button className="text-button" disabled={actionBusy || approvedPrescriptionStatuses.includes(status)}
        onClick={() => onCancel(patient)}>
        Cancel
      </button>
    </div>
  );
}

type PrescriptionMedicineRowProps = {
  item: Prescription["items"][number];
  medicines: Medicine[];
  line: DispenseLine;
  requiredStock: Map<string, number>;
  decision?: Substitution;
  prescriptionStatus: Prescription["status"];
  isPharmacy: boolean;
  actionBusy: boolean;
  onRequest: (medicineId: string) => void;
};

function MedicineStockBadge({
  dispensed, enough, medicine,
}: { dispensed: boolean; enough: boolean; medicine?: Medicine }) {
  if (dispensed) return <Badge>Dispensed</Badge>;
  if (!hasStockRecord(medicine)) return <Badge tone="neutral">No stock record</Badge>;
  if (enough) return <Badge>Available</Badge>;
  return <Badge tone="red">{unavailableStockLabel(medicine.qty)}</Badge>;
}

function hasStockRecord(medicine?: Medicine): medicine is Medicine {
  return !!medicine && medicine.stockTracked !== 0;
}

function unavailableStockLabel(quantity: number) {
  return quantity === 0 ? "Out of stock" : "Insufficient stock";
}

function hasRequiredStock(medicine: Medicine | undefined, quantity: number) {
  return hasStockRecord(medicine) && medicine.qty >= quantity;
}

function substituteName(medicine?: Medicine) {
  return medicine?.name;
}

function MedicineSubstitutionStatus({ status, actual }: { status?: Substitution["status"]; actual?: Medicine }) {
  if (status === "approved") {
    return <div className="inline-message success"><Icon name="check" size={16} /> Approved substitute: {substituteName(actual)}</div>;
  }
  if (status === "pending") return <Badge tone="amber">Awaiting doctor approval</Badge>;
  return status === "rejected" ? <Badge tone="red">Substitute rejected</Badge> : null;
}

function canOfferAlternatives(isPharmacy: boolean, enough: boolean, prescriptionStatus: Prescription["status"], status?: Substitution["status"]) {
  return isPharmacy && !enough && prescriptionStatus === "approved" && status !== "pending";
}

function hasSameMedicineForm(medicine: Medicine, original: Medicine) {
  return medicine.salt === original.salt && medicine.strength === original.strength && medicine.form === original.form;
}

function SubstitutionOptions({
  item, original, medicines, requiredStock, status, actionBusy, onRequest,
}: Pick<PrescriptionMedicineRowProps, "item" | "medicines" | "requiredStock" | "actionBusy" | "onRequest"> & {
  original: Medicine;
  status?: Substitution["status"];
}) {
  const alternatives = medicines.filter((medicine) =>
    medicine.id !== original.id &&
    hasSameMedicineForm(medicine, original) &&
    medicine.qty >= (requiredStock.get(medicine.id) ?? 0) + item.quantity
  );
  return (
    <div className="substitution-box">
      {status === "approved" || !alternatives.length ? (
        <p>Wait for stock of the authorized medicine.</p>
      ) : (
        alternatives.map((medicine) => (
          <div key={medicine.id}>
            <h4>Alternative: {medicine.name}</h4>
            <p>{medicine.salt} · {medicine.strength} · {medicine.form} · {medicine.qty} in stock</p>
            <Button secondary icon="shield" disabled={actionBusy} onClick={() => onRequest(medicine.id)}>
              Request approval for {medicine.name}
            </Button>
          </div>
        ))
      )}
    </div>
  );
}

function showSubstitutionOptions(original: Medicine, props: PrescriptionMedicineRowProps, enough: boolean) {
  return hasStockRecord(original) &&
    canOfferAlternatives(props.isPharmacy, enough, props.prescriptionStatus, props.decision?.status);
}

function dispensingStock(
  medicines: Medicine[],
  line: DispenseLine,
  requiredStock: Map<string, number>,
  item: Prescription["items"][number],
) {
  const actual = medicines.find((medicine) => medicine.id === line.medicineId);
  const enough = hasRequiredStock(actual, requiredStock.get(line.medicineId) ?? item.quantity);
  return { actual, enough };
}

function dispensingLine(
  item: Prescription["items"][number],
  substitutions: Substitution[],
  medicines: Medicine[],
): DispenseLine {
  const approved = substitutions.find(
    (request) => request.itemId === item.id && request.status === "approved",
  );
  const medicineId = approved?.proposedMedicineId ?? item.medicineId;
  const medicine = medicines.find((entry) => entry.id === medicineId);
  const name = medicine ? medicine.name : "Unavailable";
  return { id: item.id, medicineId, quantity: item.quantity, name };
}

function canDispensePlan(
  status: Prescription["status"] | undefined,
  lines: DispenseLine[],
  substitutions: Substitution[],
  requiredStock: Map<string, number>,
  medicines: Medicine[],
) {
  if (status !== "approved" || !lines.length) return false;
  if (substitutions.some((request) => request.status === "pending")) return false;
  return [...requiredStock].every(([id, quantity]) => {
    const medicine = medicines.find((entry) => entry.id === id);
    return hasRequiredStock(medicine, quantity);
  });
}

function PrescriptionQuantity({ quantity, form }: { quantity: number; form: string }) {
  return <small>Qty {quantity} {form.toLowerCase()}{quantity === 1 ? "" : "s"}</small>;
}

function PrescriptionMedicineRow(props: PrescriptionMedicineRowProps) {
  const { item, medicines, line, requiredStock, decision, prescriptionStatus, actionBusy, onRequest } = props;
  const original = medicines.find((medicine) => medicine.id === item.medicineId);
  if (!original) return null;
  const { actual, enough } = dispensingStock(medicines, line, requiredStock, item);
  const status = decision?.status;
  return (
    <div className="medicine-detail">
      <div>
        <strong>{original.name}</strong>
        <MedicineStockBadge medicine={actual} enough={enough} dispensed={prescriptionStatus === "dispensed"} />
      </div>
      <p>{[item.dosage, item.frequency, item.food, item.duration].filter(Boolean).join(" · ")}</p>
      <PrescriptionQuantity quantity={item.quantity} form={original.form} />
      <MedicineSubstitutionStatus status={status} actual={actual} />
      {showSubstitutionOptions(original, props, enough) && (
        <SubstitutionOptions
          item={item}
          original={original}
          medicines={medicines}
          requiredStock={requiredStock}
          status={status}
          actionBusy={actionBusy}
          onRequest={onRequest}
        />
      )}
    </div>
  );
}

const workspaceHome: Record<Role, string> = {
  Reception: "Appointments",
  Doctor: "Patients",
  Pharmacy: "Pharmacy",
};

function consultingStaff(doctor?: ApiDoctor) {
  if (!doctor) return { name: "Doctor", title: undefined };
  return { name: doctor.name ?? "Doctor", title: doctor.specialty };
}

function workspaceStaff(role: Role, doctor?: ApiDoctor) {
  if (role === "Doctor") return consultingStaff(doctor);
  if (role === "Pharmacy") return { name: "Rohan Desai", title: "Pharmacist" };
  return { name: "Neha Kulkarni", title: "Front desk executive" };
}

function activeDoctorId(doctors: ApiDoctor[], preferredId: string) {
  if (doctors.some((doctor) => doctor.id === preferredId)) return preferredId;
  return doctors[0]?.id ?? preferredId;
}

function selectedReceptionRow(appointment?: ApiAppointment) {
  return appointment && receptionAppointment(appointment);
}

function receptionDefaultDoctor(doctors: ApiDoctor[]) {
  return doctors.find((doctor) => doctor.id === "doctor-sharma") ?? doctors[0];
}

function sessionForBooking(doctor: ApiDoctor | undefined, label: string) {
  return doctor?.availableSessions.find((session) => session.label === label);
}

function prescriptionIsLocked(prescription: Prescription | undefined, visitStatus?: string) {
  if (visitStatus === "completed") return true;
  return !!prescription && prescription.status !== "draft";
}

function needsPatientReview(
  duplicate: ApiPatient | undefined,
  booking: Patient,
  selectedId: string,
  appointmentId: string | null,
) {
  if (appointmentId || !duplicate) return false;
  return selectedId !== duplicate.id || !samePatientDemographics(duplicate, booking);
}

function patientDirectoryRows(search: string, directory: ApiPatient[], results: ApiPatient[]) {
  return (search.trim() ? results : directory).map(receptionPatient);
}

function receptionRowsForTab(
  tab: string,
  appointments: ApiAppointment[],
  historyPatient: Patient | null,
) {
  if (tab === "Patient history") {
    return appointments.filter((appointment) => appointment.patientId === historyPatient?.id).map(receptionAppointment);
  }
  return appointments.map(receptionAppointment);
}

function prescriptionQueue(prescriptions: Prescription[], appointments: ApiAppointment[]) {
  const visits = new Set(appointments.map((appointment) => appointment.id));
  return prescriptions.filter((prescription) =>
    visits.has(prescription.appointmentId) &&
    ["approved", "partially_dispensed", "dispensed"].includes(prescription.status),
  );
}

function pharmacyAppointmentId(queue: Prescription[], selectedId: string | null) {
  const selected = queue.find((prescription) => prescription.appointmentId === selectedId)
    ?? queue.find((prescription) => prescription.status === "approved")
    ?? queue[0];
  return selected?.appointmentId;
}

function workspaceVisit(
  role: Role, selectedId: string | null, pharmacyQueue: Prescription[],
  appointments: ApiAppointment[], prescriptions: Prescription[],
) {
  const appointmentId = role === "Pharmacy" ? pharmacyAppointmentId(pharmacyQueue, selectedId) : selectedId;
  const appointment = appointments.find((candidate) => candidate.id === appointmentId);
  const selected = selectedReceptionRow(appointment);
  const activeRx = prescriptions.find((prescription) => prescription.appointmentId === appointmentId);
  return {
    appointment,
    appointmentId,
    selected,
    doctorVisit: role === "Doctor" ? selected : undefined,
    activeRx,
    editingLocked: prescriptionIsLocked(activeRx, appointment?.status),
  };
}

function workspacePageVisibility(role: Role, tab: string, editableConsultation: boolean) {
  const showVoice = role === "Pharmacy" || editableConsultation;
  if (role === "Reception" && tab === workspaceHome.Reception) {
    return { pageTitle: "Reception", isAppointments: true, showVoice: true };
  }
  return { pageTitle: tab, isAppointments: false, showVoice };
}

function focusVisitSection(section: HTMLElement | null) {
  if (!section) return;
  section.focus({ preventScroll: true });
  section.scrollIntoView({ block: "start" });
}

function doctorPatientRows(appointments: ApiAppointment[], doctorId: string, date: string) {
  return appointments
    .filter((appointment) => appointment.doctorId === doctorId && appointment.status !== "cancelled")
    .filter((appointment) => !date || appointment.scheduledAt.slice(0, 10) === date)
    .sort((left, right) =>
      left.scheduledAt.localeCompare(right.scheduledAt) || left.createdAt.localeCompare(right.createdAt),
    )
    .map((appointment) => {
      const row = receptionAppointment(appointment);
      return row.status === "Booked" ? { ...row, status: "Waiting" } : row;
    });
}

function filterPatientRows(rows: ReceptionRow[], search: string, isDirectory: boolean, status: string, isReception: boolean) {
  const query = search.trim().toLowerCase();
  const showAllStatuses = isDirectory || status === "All appointments";
  return rows.filter((patient) => {
    const doctor = isReception ? patient.doctor : "";
    return [patient.name, patient.phone, patient.displayId, doctor]
      .some((value) => value.toLowerCase().includes(query)) &&
      (showAllStatuses || patient.status === status);
  });
}

function receptionStats(appointments: ApiAppointment[], today: string, patientCount: number) {
  const todayAppointments = appointments.filter(
    (appointment) => appointment.scheduledAt.slice(0, 10) === today && appointment.status !== "cancelled",
  );
  return [
    { label: "Today’s appointments", value: todayAppointments.length },
    { label: "Patients registered", value: patientCount },
    { label: "Upcoming appointments", value: appointments.filter((appointment) =>
      appointment.scheduledAt.slice(0, 10) >= today && ["confirmed", "scheduled"].includes(appointment.status),
    ).length },
    { label: "Patients waiting", value: todayAppointments.filter((appointment) => appointment.status === "waiting").length },
  ];
}

function useWorkspaceNavigation() {
  const [role, setRole] = useState<Role>("Reception");
  const [tab, setTab] = useState(() => workspaceHome.Reception);
  const [modal, setModal] = useState<Modal>(null);
  const [search, setSearch] = useState("");
  const [directorySearch, setDirectorySearch] = useState("");
  const [filter, setFilter] = useState("All appointments");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [consultingDoctorId, setConsultingDoctorId] = useState("doctor-sharma");
  const [queueDate, setQueueDate] = useState(getClinicDate);
  const [historyPatient, setHistoryPatient] = useState<Patient | null>(null);
  const [approvalFilter, setApprovalFilter] = useState(false);
  return { approvalFilter, setApprovalFilter, role, setRole, tab, setTab, modal, setModal, search, setSearch, directorySearch, setDirectorySearch, filter, setFilter, selectedId, setSelectedId, consultingDoctorId, setConsultingDoctorId, queueDate, setQueueDate, historyPatient, setHistoryPatient };
}

function useBookingForm() {
  const [booking, setBooking] = useState<Patient>(blankPatient);
  const [editingPatient, setEditingPatient] = useState<Pick<ApiPatient, "id" | "updatedAt"> | null>(
    null,
  );
  const [bookingDate, setBookingDate] = useState(getClinicDate);
  const suggestedBookingDate = useRef<string | null>(null);
  const [datedDoctors, setDatedDoctors] = useState<{ date: string; doctors: ApiDoctor[] } | null>(
    null,
  );
  const [bookingAppointmentId, setBookingAppointmentId] = useState<string | null>(null);
  const [lastBooked, setLastBooked] = useState<ApiAppointment | null>(null);
  const [bookingStep, setBookingStep] = useState(0);
  const [bookingPatientId, setBookingPatientId] = useState("");
  const [bookingDoctorId, setBookingDoctorId] = useState("doctor-sharma");
  const [bookingSaving, setBookingSaving] = useState(false);
  return { booking, setBooking, editingPatient, setEditingPatient, bookingDate, setBookingDate, suggestedBookingDate, datedDoctors, setDatedDoctors, bookingAppointmentId, setBookingAppointmentId, lastBooked, setLastBooked, bookingStep, setBookingStep, bookingPatientId, setBookingPatientId, bookingDoctorId, setBookingDoctorId, bookingSaving, setBookingSaving };
}

function useCommandState() {
  const [text, setText] = useState("");
  const [voice, setVoice] = useState<VoiceState>("Ready");
  const [reply, setReply] = useState("");
  const [voiceBooking, setVoiceBooking] = useState<VoiceBooking | null>(null);
  const voiceBookingBusy = useRef(false);
  const commandField = useRef<HTMLTextAreaElement>(null);
  const commandVersion = useRef(0);
  const incompleteVisit = useRef<Extract<
    NonNullable<ReturnType<typeof parseBookingCommand>>,
    { kind: "register" }
  > | null>(null);
  const [pendingTranscript, setPendingTranscript] = useState<{
    value: string;
    version: number;
  } | null>(null);
  return { text, setText, voice, setVoice, reply, setReply, voiceBooking, setVoiceBooking, voiceBookingBusy, commandField, commandVersion, incompleteVisit, pendingTranscript, setPendingTranscript };
}

function usePrescriptionDraft() {
  const [rx, setRx] = useState<RxItem[]>([{ ...blankItem }]);
  const [draftDirty, setDraftDirty] = useState(false);
  const [draftRevision, setDraftRevision] = useState(0);
  const [advice, setAdvice] = useState("");
  const [tests, setTests] = useState("");
  return { rx, setRx, draftDirty, setDraftDirty, draftRevision, setDraftRevision, advice, setAdvice, tests, setTests };
}

function useActionFeedback() {
  const [toast, setToast] = useState("");
  const [formError, setFormError] = useState("");
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const busy = useRef(false);
  useEffect(() => {
    if (toast) {
      const t = setTimeout(() => setToast(""), 4500);
      return () => clearTimeout(t);
    }
  }, [toast]);
  const [resetText, setResetText] = useState("");
  return { resetText, setResetText, toast, setToast, formError, setFormError, confirmation, setConfirmation, actionBusy, setActionBusy, busy };
}

async function loadReceptionSnapshot(
  workspace: { role: Role; doctorId: string },
  isCurrent: () => boolean,
) {
  const [directory, doctors, appointments] = await Promise.all([
    getPatientDirectory(),
    listDoctors(),
    listAppointments(),
  ]);
  if (!isCurrent()) return undefined;
  const workflow = await loadWorkspaceForDoctor(workspace, doctors);
  return { directory, doctors, appointments, workflow };
}

function useReceptionData(role: Role, tab: string) {
  const [store, setStore] = useState(emptyWorkflow);
  const [receptionPatients, setReceptionPatients] = useState<ApiPatient[]>([]);
  const [patientCount, setPatientCount] = useState(0);
  const [receptionAppointments, setReceptionAppointments] = useState<ApiAppointment[]>([]);
  const [receptionDoctors, setReceptionDoctors] = useState<ApiDoctor[]>([]);
  const [receptionReady, setReceptionReady] = useState(false);
  const [receptionLoading, setReceptionLoading] = useState(true);
  const [receptionError, setReceptionError] = useState("");
  const loadVersion = useRef(0);
  const workspace = useRef<{ role: Role; doctorId: string }>({
    role: "Reception",
    doctorId: "doctor-sharma",
  });
  const reloadReceptionData = useCallback(async () => {
    const version = ++loadVersion.current;
    const isCurrent = () => version === loadVersion.current;
    setReceptionLoading(true);
    const result = await loadReceptionSnapshot(workspace.current, isCurrent).catch(
      (error: unknown) => ({ error }),
    );
    if (!isCurrent() || !result) return;
    if ("error" in result) {
      setReceptionError(errorMessage(result.error));
    } else {
      const { directory, doctors, appointments, workflow } = result;
      setReceptionPatients(directory.patients);
      setPatientCount(directory.total);
      setReceptionDoctors(doctors);
      setReceptionAppointments(appointments);
      setStore(workflow);
      setReceptionError("");
      setReceptionReady(true);
    }
    setReceptionLoading(false);
  }, []);
  useEffect(() => {
    void reloadReceptionData();
    return () => {
      loadVersion.current++;
    };
  }, [reloadReceptionData]);
  useEffect(() => {
    if (role !== "Doctor" || tab !== "Patients") return;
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
  return { store, setStore, receptionPatients, setReceptionPatients, patientCount, setPatientCount, receptionAppointments, setReceptionAppointments, receptionDoctors, setReceptionDoctors, receptionReady, setReceptionReady, receptionLoading, setReceptionLoading, receptionError, setReceptionError, workspace, reloadReceptionData };
}

function usePatientDirectorySearch({ role, tab, search, receptionReady, patientCount, setReceptionError }: {
  role: Role;
  tab: string;
  search: string;
  receptionReady: boolean;
  patientCount: number;
  setReceptionError: (value: string) => void;
}) {
  const [patientSearchResults, setPatientSearchResults] = useState<ApiPatient[]>([]);
  const [patientSearchLoading, setPatientSearchLoading] = useState(false);
  const canSearchPatientDirectory = receptionReady && role === "Reception" && tab === workspaceHome.Reception;
  useEffect(() => {
    const query = search.trim();
    if (!canSearchPatientDirectory || !query) {
      setPatientSearchLoading(false);
      return;
    }
    let active = true;
    setPatientSearchResults([]);
    setPatientSearchLoading(true);
    const timeout = setTimeout(() => {
      listPatients(query)
        .then((patients) => {
          if (active) setPatientSearchResults(patients);
        })
        .catch((error: unknown) => {
          if (active) setReceptionError(errorMessage(error));
        })
        .finally(() => {
          if (active) setPatientSearchLoading(false);
        });
    }, 250);
    return () => {
      active = false;
      clearTimeout(timeout);
    };
  }, [search, canSearchPatientDirectory, patientCount]);
  return { patientSearchResults, patientSearchLoading };
}

function atDialogTabBoundary(dialog: HTMLElement | null, boundary?: HTMLElement) {
  const focused = document.activeElement;
  return !dialog?.contains(focused) || focused === boundary;
}

function wrapDialogTab(event: KeyboardEvent, dialog: HTMLElement | null, elements: HTMLElement[]) {
  const first = elements[0];
  const last = elements.at(-1);
  const [boundary, target] = event.shiftKey ? [first, last] : [last, first];
  if (!atDialogTabBoundary(dialog, boundary)) return;
  event.preventDefault();
  target?.focus();
}

function useWorkspaceFocus({ role, tab, modal, confirmation, bookingSaving, busy, commandField, setModal, setConfirmation }: {
  role: Role;
  tab: string;
  modal: Modal;
  confirmation: Confirmation | null;
  bookingSaving: boolean;
  busy: React.RefObject<boolean>;
  commandField: React.RefObject<HTMLTextAreaElement | null>;
  setModal: (value: Modal) => void;
  setConfirmation: (value: Confirmation | null) => void;
}) {
  const pageHeading = useRef<HTMLHeadingElement>(null);
  const patientList = useRef<HTMLElement>(null);
  const visitEditor = useRef<HTMLElement>(null);
  const previousView = useRef({ role, tab });
  useEffect(() => {
    if (!modal && !confirmation) return;
    const previous = document.activeElement as HTMLElement | null;
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
    const focusable = () =>
      Array.from(
        dialog?.querySelectorAll<HTMLElement>(
          "button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href]",
        ) || [],
      ).filter((element) => element.tabIndex >= 0);
    (dialog?.querySelector<HTMLElement>("input, select, textarea") || focusable()[0])?.focus();
    function closeIdleDialog() {
      if (busy.current || bookingSaving) return;
      setModal(null);
      setConfirmation(null);
    }
    function handleKey(event: KeyboardEvent) {
      if (event.key === "Escape") closeIdleDialog();
      if (event.key === "Tab") wrapDialogTab(event, dialog, focusable());
    }
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("keydown", handleKey);
      previous?.focus();
    };
  }, [modal, confirmation, bookingSaving]);
  useEffect(() => {
    if (previousView.current.role === role && previousView.current.tab === tab) return;
    previousView.current = { role, tab };
    window.scrollTo({ top: 0, behavior: "instant" });
    pageHeading.current?.focus({ preventScroll: true });
  }, [role, tab]);

  useEffect(() => {
    if (role === "Reception" && tab === workspaceHome.Reception) {
      commandField.current?.focus({ preventScroll: true });
    }
  }, [role, tab, commandField]);

  return { pageHeading, patientList, visitEditor };
}

function availableSessionLabel(
  selected: ReturnType<typeof sessionForBooking>,
  suggested: ReturnType<typeof preferredSession>,
) {
  if (selected?.available) return selected.label;
  return suggested ? suggested.label : "";
}

function bookingDoctorOptions(
  dated: { date: string; doctors: ApiDoctor[] } | null,
  date: string,
  fallback: ApiDoctor[],
  doctorId: string,
) {
  if (!dated || dated.date !== date) {
    return { bookingAvailabilityLoaded: false, bookingDoctors: fallback, selectedBookingDoctor: undefined };
  }
  return {
    bookingAvailabilityLoaded: true,
    bookingDoctors: dated.doctors,
    selectedBookingDoctor: dated.doctors.find((doctor) => doctor.id === doctorId),
  };
}

function shouldSuggestNextDay(suggestedDate: string | null, date: string, doctor?: ApiDoctor) {
  return suggestedDate === date && !!doctor && !preferredSession(doctor);
}

function useBookingAvailability({
  modal, bookingDate, bookingDoctorId, receptionAppointments, suggestedBookingDate,
  setDatedDoctors, setBookingDate, setBooking, setFormError,
}: {
  modal: Modal;
  bookingDate: string;
  bookingDoctorId: string;
  receptionAppointments: ApiAppointment[];
  suggestedBookingDate: React.RefObject<string | null>;
  setDatedDoctors: (value: { date: string; doctors: ApiDoctor[] }) => void;
  setBookingDate: (value: string) => void;
  setBooking: React.Dispatch<React.SetStateAction<Patient>>;
  setFormError: (value: string) => void;
}) {
  useEffect(() => {
    if (modal !== "booking" || !bookingDate) return;
    let active = true;
    function applyAvailability(date: string, doctors: ApiDoctor[]) {
      if (!active) return;
      const doctor = doctors.find(({ id }) => id === bookingDoctorId);
      const suggested = preferredSession(doctor);
      setDatedDoctors({ date, doctors });
      setBooking((current) => {
        const selected = sessionForBooking(doctor, current.session);
        return { ...current, session: availableSessionLabel(selected, suggested) };
      });
    }

    async function checkAvailability() {
      const doctors = await listDoctors(bookingDate);
      if (!active) return;
      const chosenDoctor = doctors.find(({ id }) => id === bookingDoctorId);
      if (shouldSuggestNextDay(suggestedBookingDate.current, bookingDate, chosenDoctor) && await suggestNextDay()) return;
      applyAvailability(bookingDate, doctors);
    }

    async function suggestNextDay() {
      const nextDate = dayAfter(bookingDate);
      const nextDoctors = await listDoctors(nextDate);
      const nextDoctor = nextDoctors.find(({ id }) => id === bookingDoctorId);
      if (!active || suggestedBookingDate.current !== bookingDate || !preferredSession(nextDoctor)) return false;
      suggestedBookingDate.current = null;
      setBookingDate(nextDate);
      applyAvailability(nextDate, nextDoctors);
      return true;
    }

    void checkAvailability().catch((error: unknown) => {
      if (active) setFormError(errorMessage(error));
    });
    return () => { active = false; };
  }, [modal, bookingDate, bookingDoctorId, receptionAppointments, suggestedBookingDate]);
}

function useCommandTranscript({ pendingTranscript, setPendingTranscript, commandVersion, commandField, processInput }: {
  pendingTranscript: { value: string; version: number } | null;
  setPendingTranscript: (pending: null) => void;
  commandVersion: React.RefObject<number>;
  commandField: React.RefObject<HTMLTextAreaElement | null>;
  processInput: (value: string) => Promise<void>;
}) {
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
}

function useStockRequestForm() {
  const [stockMedicineId, setStockMedicineId] = useState("");
  const [stockQty, setStockQty] = useState(0);
  return { stockMedicineId, setStockMedicineId, stockQty, setStockQty };
}

export default function App() {
  const { approvalFilter, setApprovalFilter, role, setRole, tab, setTab, modal, setModal, search, setSearch, directorySearch, setDirectorySearch, filter, setFilter, selectedId, setSelectedId, consultingDoctorId, setConsultingDoctorId, queueDate, setQueueDate, historyPatient, setHistoryPatient } = useWorkspaceNavigation();
  const { booking, setBooking, editingPatient, setEditingPatient, bookingDate, setBookingDate, suggestedBookingDate, datedDoctors, setDatedDoctors, bookingAppointmentId, setBookingAppointmentId, lastBooked, setLastBooked, bookingStep, setBookingStep, bookingPatientId, setBookingPatientId, bookingDoctorId, setBookingDoctorId, bookingSaving, setBookingSaving } = useBookingForm();
  const { text, setText, voice, setVoice, reply, setReply, voiceBooking, setVoiceBooking, voiceBookingBusy, commandField, commandVersion, incompleteVisit, pendingTranscript, setPendingTranscript } = useCommandState();
  const { rx, setRx, draftDirty, setDraftDirty, draftRevision, setDraftRevision, advice, setAdvice, tests, setTests } = usePrescriptionDraft();
  const { resetText, setResetText, toast, setToast, formError, setFormError, confirmation, setConfirmation, actionBusy, setActionBusy, busy } = useActionFeedback();
  const { store, setStore, receptionPatients, setReceptionPatients, patientCount, setPatientCount, receptionAppointments, setReceptionAppointments, receptionDoctors, setReceptionDoctors, receptionReady, setReceptionReady, receptionLoading, setReceptionLoading, receptionError, setReceptionError, workspace, reloadReceptionData } = useReceptionData(role, tab);
  const { patientSearchResults, patientSearchLoading } = usePatientDirectorySearch({ role, tab, search: directorySearch, receptionReady, patientCount, setReceptionError });
  const { pageHeading, patientList, visitEditor } = useWorkspaceFocus({ role, tab, modal, confirmation, bookingSaving, busy, commandField, setModal, setConfirmation });
  useBookingAvailability({
    modal, bookingDate, bookingDoctorId, receptionAppointments, suggestedBookingDate,
    setDatedDoctors, setBookingDate, setBooking, setFormError,
  });
  const { stockMedicineId, setStockMedicineId, stockQty, setStockQty } = useStockRequestForm();
  function switchRole(next: Role) {
    incompleteVisit.current = null;
    commandVersion.current++;
    setVoiceBooking(null);
    workspace.current = { ...workspace.current, role: next };
    setStore((current) => ({ ...emptyWorkflow, resetEnabled: current.resetEnabled }));
    setRole(next);
    setTab(workspaceHome[next]);
    setDraftDirty(false);
    setSearch("");
    setDirectorySearch("");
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
  function navigate(next: string, resetView = false) {
    if (next === tab && !resetView) return;
    incompleteVisit.current = null;
    setTab(next);
    setDraftDirty(false);
    setSearch("");
    commandVersion.current++;
    setVoiceBooking(null);
    setText("");
    setReply("");
    setVoice("Ready");
    setSelectedId(null);
    setHistoryPatient(null);
    setFormError("");
    setApprovalFilter(false);
    setFilter("All appointments");
  }
  const isReception = role === "Reception";
  const isDoctor = role === "Doctor";
  const isPharmacy = role === "Pharmacy";
  const doctorId = activeDoctorId(receptionDoctors, consultingDoctorId);
  const consultingDoctor = receptionDoctors.find((doctor) => doctor.id === doctorId);
  const { name: staffName, title: staffRole } = workspaceStaff(role, consultingDoctor);
  const doctorQueue = doctorPatientRows(receptionAppointments, doctorId, queueDate);
  const pharmacyQueue = prescriptionQueue(store.prescriptions, receptionAppointments);
  const {
    appointment: selectedAppointment, appointmentId: activeAppointmentId,
    selected, doctorVisit, activeRx, editingLocked,
  } = workspaceVisit(role, selectedId, pharmacyQueue, receptionAppointments, store.prescriptions);
  const pendingRx = store.prescriptions.filter((p) => p.status === "approved");
  const doctorSubstitutions = store.substitutions.filter(
    (request) => request.doctorId === doctorId,
  );
  const { bookingAvailabilityLoaded, bookingDoctors, selectedBookingDoctor } =
    bookingDoctorOptions(datedDoctors, bookingDate, receptionDoctors, bookingDoctorId);
  const chosenSession = sessionForBooking(selectedBookingDoctor, booking.session);
  const defaultBookingDoctor = receptionDefaultDoctor(receptionDoctors);

  function openDoctorQueue(appointment: ApiAppointment) {
    setModal(null);
    setConsultingDoctorId(appointment.doctorId);
    workspace.current = { ...workspace.current, doctorId: appointment.doctorId };
    setQueueDate(appointment.scheduledAt.slice(0, 10));
    switchRole("Doctor");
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

  function openPatientHistory(patient: ReceptionRow) {
    navigate("Patient history");
    setFilter("All appointments");
    setHistoryPatient(patient);
  }

  function bookPatient(patient: ReceptionRow) {
    startBooking(patient, patient.patientId);
  }

  function reschedulePatient(patient: ReceptionRow) {
    const appointment = receptionAppointments.find((entry) => entry.id === patient.id);
    if (appointment) startBooking(patient, patient.patientId, appointment);
  }

  function cancelPatientAppointment(patient: ReceptionRow) {
    if (!window.confirm("Cancel this OPD appointment for " + patient.name + "?")) return;
    void runAction(() => cancelAppointment(patient.id), "Appointment cancelled");
  }

  function requestSubstitute(prescriptionId: string, itemId: string, medicineId: string) {
    void runAction(
      () => proposeSubstitution(prescriptionId, itemId, medicineId),
      "Substitution request sent",
    );
  }

  function startBooking(
    patient?: Patient,
    patientId?: string,
    appointment?: ApiAppointment,
    schedule?: BookingSchedule,
  ) {
    const initial = initialBookingDetails(
      receptionDoctors, defaultBookingDoctor, patient, patientId, appointment, schedule,
    );
    setVoiceBooking(null);
    suggestedBookingDate.current = schedule ? null : initial.date;
    setDatedDoctors(null);
    setBookingDate(initial.date);
    setBooking(initial.patient);
    setBookingAppointmentId(initial.appointmentId);
    setBookingPatientId(initial.patient.id);
    setBookingDoctorId(initial.doctorId);
    setBookingStep(0);
    setFormError("");
    setModal("booking");
  }

  function changeBookingDate(date: string) {
    suggestedBookingDate.current = null;
    setDatedDoctors(null);
    setBookingDate(date);
    setBooking((current) => ({ ...current, session: "" }));
    setFormError("");
  }

  function startRegistration() {
    setBooking(blankPatient);
    setBookingAppointmentId(null);
    setBookingPatientId("");
    setBookingStep(0);
    setFormError("");
    setModal("register");
  }

  function validBookingPatient() {
    if (missingPatientDetails(booking).length === 0) return true;
    setFormError("Enter a full name, a 10-digit phone number, age (1–120), and sex.");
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
    if (!editingPatient || !canSubmitPatientForm()) return;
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
      setToast("Patient updated.");
      setVoiceBooking((current) =>
        current?.kind === "booked" && current.appointment.patientId === patient.id
          ? { kind: "booked", appointment: { ...current.appointment, patient } }
          : current,
      );
    } catch (error) {
      setFormError(errorMessage(error));
    } finally {
      try {
        await reloadReceptionData();
      } finally {
        setBookingSaving(false);
      }
    }
  }

  function canSubmitPatientForm() {
    return !bookingSaving && validBookingPatient();
  }

  function continueRegisteredPatient({ patient, created }: Awaited<ReturnType<typeof registerPatient>>) {
    if (!created && !samePatientDemographics(patient, booking)) {
      setBooking((current) => ({
        ...current,
        id: patient.id,
        name: patient.name,
        phone: patient.phone,
        age: patient.age,
        sex: patient.sex,
      }));
      setBookingPatientId(patient.id);
      setFormError("Phone already registered. Check the existing record.");
      return false;
    }

    startBooking(receptionPatient(patient), patient.id);
    setToast(created ? "Patient registered" : "Patient verified");
    return true;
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
      if (continueRegisteredPatient(result)) await reloadReceptionData();
    } catch (error) {
      setFormError(errorMessage(error));
    } finally {
      setBookingSaving(false);
    }
  }
  function canLeaveConsultation() {
    return !draftDirty || window.confirm("Discard unsaved prescription changes?");
  }

  function closeConsultation() {
    if (!canLeaveConsultation()) return;
    clearConsultation();
    focusVisitSection(patientList.current);
  }

  function clearConsultation() {
    commandVersion.current++;
    setSelectedId(null);
    setDraftDirty(false);
    setConfirmation(null);
    setVoice("Ready");
    setText("");
    setReply("");
    setFormError("");
  }

  function openConsultation(patient: ReceptionRow) {
    if (patient.id === selectedId) {
      focusVisitSection(visitEditor.current);
      if (!editingLocked) commandField.current?.focus({ preventScroll: true });
      return;
    }
    if (!canLeaveConsultation()) return;
    clearConsultation();
    setSelectedId(patient.id);
    loadConsultationDraft(patient.id);
  }

  function loadConsultationDraft(appointmentId: string) {
    const draft = store.prescriptions.find((p) => p.appointmentId === appointmentId) ?? emptyConsultationDraft;
    setRx(draft.items.map((item) => ({ ...item })));
    setDraftRevision(draft.revision);
    setAdvice(draft.advice || "");
    setTests(draft.tests || "");
  }

  function acceptBookingConfirmation(value: string) {
    if (!isVoiceBookingConfirmation(value, voiceBooking)) return false;
    if (voiceBooking?.kind === "review") void confirmVoiceBooking(voiceBooking);
    else {
      setVoice("Needs clarification");
      setReply("Enter a booking request first.");
    }
    return true;
  }

  function dispatchCommand(value: string, version: number, respond: VoiceReply) {
    if (isReception) return processReceptionCommand(value, version, respond);
    if (isDoctor) return processDoctorCommand(value, respond);
    return processPharmacyCommand(value, respond);
  }

  function canRunCommand(value: string) {
    if (!value.trim() || voice === "Processing") return false;
    return ![confirmation, modal, actionBusy, bookingSaving].some(Boolean);
  }

  async function processInput(value = text) {
    if (!canRunCommand(value)) return;
    setPendingTranscript(null);
    const version = ++commandVersion.current;
    if (isReception && acceptBookingConfirmation(value)) return;

    setVoiceBooking(null);
    const respond: VoiceReply = (next, message) => {
      if (version !== commandVersion.current) return;
      setVoice(next);
      setReply(message);
    };
    setText(value);
    setVoice("Processing");
    setReply("");

    return dispatchCommand(value, version, respond);
  }

  async function processReceptionCommand(value: string, version: number, respond: VoiceReply) {
    const pending = incompleteVisit.current;
    incompleteVisit.current = null;
    const command = receptionCommand(value, pending);
    if (!command) {
      respond(
        "Needs clarification",
        "For booking, give the full name or phone. For registration, add age and sex.",
      );
      return;
    }
    if (isRegistrationOnly(command)) return registerFromCommand(command.details, version, respond);
    return prepareVoiceBooking(command, version, respond).catch((error: unknown) => {
      respond("Error", "Could not search clinic records. " + errorMessage(error));
    });
  }

  async function registerFromCommand(details: PatientInput, version: number, respond: VoiceReply) {
    const missing = missingPatientDetails(details);
    if (missing.length) {
      respond("Needs clarification", "Add " + missing.join(", ") + " and try again.");
      commandField.current?.focus({ preventScroll: true });
      return;
    }
    try {
      const { patient, created } = await registerPatient(details);
      if (version === commandVersion.current) {
        showRegistrationResult(patient, created, respond);
      }
      await reloadReceptionData();
    } catch (error) {
      respond("Error", "Could not register the patient. " + errorMessage(error));
    }
  }

  function showRegistrationResult(patient: ApiPatient, created: boolean, respond: VoiceReply) {
    setDirectorySearch("");
    setReceptionPatients((current) => [
      patient,
      ...current.filter((entry) => entry.id !== patient.id),
    ]);
    if (created) {
      setText("");
      respond("Successful action", patient.name + " registered.");
    } else {
      respond("Needs clarification", "Phone already registered. Check the existing record.");
    }
    commandField.current?.focus({ preventScroll: true });
  }

  function bookingMatchMessage(count: number) {
    return count > 1
      ? "Multiple matches. Enter the registered 10-digit phone number."
      : "No patient match. Check the name or phone number.";
  }

  function validateVoiceBookingPatient(command: BookingCommand, matches: ApiPatient[], respond: VoiceReply) {
    if (command.kind === "register") {
      return validateVoiceRegistration(command, matches[0], respond);
    }
    if (matches.length !== 1) {
      respond(
        "Needs clarification",
        bookingMatchMessage(matches.length),
      );
      return null;
    }
    const patient = matches[0];
    const missing = missingPatientDetails(patient);
    if (!missing.length) return patient;
    respond("Needs clarification", "Add " + missing.join(", ") + " and retry the booking.");
    return null;
  }

  function validateVoiceRegistration(command: RegistrationCommand, existing: ApiPatient | undefined, respond: VoiceReply) {
    const patient = command.details;
    const missing = missingPatientDetails(patient);
    if (missing.length) {
      incompleteVisit.current = command;
      setText("");
      respond("Needs clarification", "For " + patient.name + ", enter " + missing[0] + ".");
      return null;
    }
    if (existing && !matchesRegistration(existing, patient)) {
      respond("Needs clarification", "Phone already registered. Check the record, then book by name or phone.");
      return null;
    }
    return patient;
  }

  function defaultVoiceDoctorId() {
    return defaultBookingDoctor?.id;
  }

  async function loadVoiceBooking(command: BookingCommand, date: string, version: number, respond: VoiceReply) {
    const lookup = voiceBookingLookup(command);
    const [hits, doctors] = await Promise.all([
      findVoiceBookingPatients(lookup),
      listDoctors(date),
    ]);
    if (version !== commandVersion.current) return;

    const matches = hits.filter((patient) => matchesBookingPatient(patient, lookup, command.kind === "book"));
    const patient = validateVoiceBookingPatient(command, matches, respond);
    if (!patient) return;
    const doctor = doctorForBooking(doctors, command.doctor, defaultVoiceDoctorId());
    if (!doctor) {
      respond("Needs clarification", "Doctor not found. Check the name and try again.");
      return;
    }
    return { patient, existing: matches[0], doctor };
  }

  async function prepareVoiceBooking(command: BookingCommand, version: number, respond: VoiceReply) {
    const today = getClinicDate();
    const date = commandDate(command.date, today);
    if (date < today) {
      respond("Needs clarification", "Choose today or a later date.");
      return;
    }
    const booking = await loadVoiceBooking(command, date, version, respond);
    if (!booking) return;
    await reviewVoiceBookingSlot(command, date, version, respond, booking);
  }

  async function reviewVoiceBookingSlot(
    command: BookingCommand,
    date: string,
    version: number,
    respond: VoiceReply,
    { patient, existing, doctor }: {
      patient: VoiceBookingReview["patient"];
      existing: VoiceBookingReview["existing"];
      doctor: ApiDoctor;
    },
  ) {
    if (version !== commandVersion.current) return;
    const slot = await resolveVoiceBookingSlot(doctor, date, command.session);
    if (version !== commandVersion.current) return;
    if (!slot) {
      respond("Needs clarification", "Session unavailable. Choose another session or date.");
      return;
    }
    await presentVoiceBooking(command, { kind: "review", patient, existing, ...slot });
  }

  async function presentVoiceBooking(command: BookingCommand, review: VoiceBookingReview) {
    if (canBookWithoutReview(command, review.note)) {
      await confirmVoiceBooking(review);
      return;
    }
    setVoiceBooking(review);
    setText("");
    setVoice("Confirmation required");
    commandField.current?.focus({ preventScroll: true });
  }

  function appendPrescriptionNotes(advice?: string, tests?: string) {
    if (advice) setAdvice((current) => [current, advice].filter(Boolean).join("\n"));
    if (tests) setTests((current) => [current, tests].filter(Boolean).join("\n"));
  }

  function canEditConsultation() {
    return isDoctor && !!selected && !editingLocked;
  }

  function returnToDictation(selectTranscript = false) {
    const field = commandField.current;
    if (!field) return;
    field.focus({ preventScroll: true });
    if (selectTranscript) field.select();
  }

  function clarifyDoctorCommand(respond: VoiceReply, message: string) {
    respond("Needs clarification", message);
    returnToDictation(true);
  }

  function processDoctorCommand(value: string, respond: VoiceReply) {
    if (!canEditConsultation()) {
      respond("Needs clarification", "Open a consultation with an editable prescription first.");
      return;
    }
    const result = parsePrescriptionCommand(value, store.medicines, rx);
    if (result.kind === "invalid") {
      clarifyDoctorCommand(respond, result.message);
      return;
    }
    setRx((current) => applyPrescriptionUpdate(current, result));
    setText("");
    setDraftDirty(true);
    appendPrescriptionNotes(result.advice, result.tests);
    respond("Confirmation required", draftUpdateMessage(result));
    returnToDictation();
  }

  function showUnrecordedStock(name: string, respond: VoiceReply) {
    setText("");
    respond("Ready", "No pharmacy stock record for " + name + ".");
    returnToDictation();
  }

  function processPharmacyCommand(value: string, respond: VoiceReply) {
    const command = parsePharmacyCommand(value, store.medicines);
    if (!command) {
      respond(
        "Needs clarification",
        "Try asking what’s in stock, ordering a quantity by medicine name, or dispensing the selected prescription.",
      );
      return;
    }
    if (command.kind === "missing") {
      respond("Needs clarification", command.message);
      returnToDictation(true);
      return;
    }
    if (command.kind === "dispense") {
      prepareDispensingCommand(command.patient, respond);
      return;
    }
    handleStockCommand(command, respond);
  }

  function handleStockCommand(
    command: Exclude<ReturnType<typeof parsePharmacyCommand>, null | { kind: "missing" | "dispense" }>,
    respond: VoiceReply,
  ) {
    if (command.kind === "unrecorded") {
      showUnrecordedStock(command.name, respond);
      return;
    }
    if (command.kind === "ingredient") {
      setText("");
      setSearch(command.ingredient);
      const names = command.matches.map(({ name, qty }) => `${name} (${qty} available)`).join(", ");
      respond("Ready", `Stock for ${command.ingredient}: ${names}.`);
      returnToDictation();
      return;
    }
    if (command.kind === "search") {
      reportMedicineStock(command.medicine, respond);
      return;
    }
    createStockReview(command.medicine, command.quantity, respond);
  }

  function reportMedicineStock(medicine: Medicine, respond: VoiceReply) {
    const { name, stockTracked } = medicine;
    if (stockTracked === 0) return showUnrecordedStock(name, respond);
    setText("");
    setSearch(name);
    respond("Ready", medicineStockMessage(medicine));
    returnToDictation();
  }

  function createStockReview(medicine: Medicine, quantity: number, respond: VoiceReply) {
    if (medicine.stockTracked === 0) {
      showUnrecordedStock(medicine.name, respond);
      return;
    }
    setText("");
    openStock(medicine.id, quantity);
    respond("Confirmation required", "Check the medicine and quantity.");
  }

  function prepareDispensingCommand(patientName: string | undefined, respond: VoiceReply) {
    const requestedName = patientName?.toLowerCase();
    const matches = pendingRx.filter((prescription) =>
      requestedName
        ? receptionAppointments.some(
            (appointment) =>
              appointment.id === prescription.appointmentId &&
              appointment.patient.name.toLowerCase() === requestedName,
          )
        : prescription.appointmentId === activeAppointmentId,
    );
    if (matches.length !== 1) {
      respond("Needs clarification", "Select an approved prescription first.");
      return;
    }
    const prescription = matches[0];
    setSelectedId(prescription.appointmentId);
    const plan = dispensePlan(prescription);
    if (!plan.available) {
      respond("Needs clarification", "Check stock and substitution approvals.");
      return;
    }
    setText("");
    openDispense(prescription, plan.lines);
    respond("Confirmation required", "Check the patient, medicines, and quantities.");
  }

  useCommandTranscript({ pendingTranscript, setPendingTranscript, commandVersion, commandField, processInput });

  function updateCommand(value: string, insertedTranscript = false) {
    const version = ++commandVersion.current;
    setPendingTranscript(insertedTranscript && value.trim() ? { value, version } : null);
    setText(value);
    setReply("");
    setVoice("Ready");
  }

  async function advanceBookingReview() {
    if (bookingAppointmentId) {
      setBookingStep(1);
      return;
    }
    if (await verifyPatientForReview()) setBookingStep(1);
  }

  async function verifyPatientForReview() {
    const existing = (await listPatients(booking.phone)).find(
      (patient) => patient.phone === booking.phone,
    );
    if (existing && !samePatientDemographics(existing, booking)) {
      setBooking((current) => ({ ...current, ...existing }));
      setBookingPatientId(existing.id);
      setFormError("Phone already registered. Check the patient details.");
      return false;
    }
    setBookingPatientId(bookingIdentity(existing));
    return true;
  }

  async function saveReviewedBooking(session: string) {
    const schedule = { doctorId: bookingDoctorId, date: bookingDate, session };
    if (bookingAppointmentId) return rescheduleAppointment(bookingAppointmentId, schedule);

    const { patient, created } = await registerPatient({
      name: booking.name.trim(),
      phone: booking.phone,
      age: booking.age,
      sex: booking.sex,
    });
    if (!created && !samePatientDemographics(patient, booking)) {
      setBooking((current) => ({ ...current, ...patient }));
      setBookingPatientId(patient.id);
      setBookingStep(0);
      setFormError("Phone belongs to another patient. Check the record before booking.");
      return null;
    }
    return createAppointment({ ...schedule, patientId: patient.id });
  }

  function showBookedAppointment(appointment: ApiAppointment) {
    setReceptionAppointments((current) => [
      appointment,
      ...current.filter((item) => item.id !== appointment.id),
    ]);
    setLastBooked(appointment);
    setBooking({ ...receptionAppointment(appointment), id: appointment.patientId });
    setVoice("Successful action");
    setReply("");
    setModal("invoice");
  }

  function confirmedBookingSession() {
    if (!canSubmitPatientForm()) return undefined;
    if (!chosenSession?.available) {
      setFormError("Choose an available appointment time.");
      return undefined;
    }
    return chosenSession;
  }

  async function finalizeReviewedBooking(session: string) {
    const result = await saveReviewedBooking(session);
    if (!result) return;
    showBookedAppointment(result.appointment);
    await reloadReceptionData();
  }

  async function confirmBooking() {
    const session = confirmedBookingSession();
    if (!session) return;
    setBookingSaving(true);
    setFormError("");
    try {
      if (bookingStep === 0) {
        await advanceBookingReview();
        return;
      }
      await finalizeReviewedBooking(session.code);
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
      setRx(prescription.items);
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
        "Prescription sent to Pharmacy.",
        onSuccess,
      );
    } else {
      const { prescriptionId, items } = confirmation;
      void runAction(
        () => dispensePrescription(prescriptionId, items),
        "Dispensed. Stock updated.",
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
    if (busy.current || next === doctorId) return;
    setConsultingDoctorId(next);
    workspace.current = { ...workspace.current, doctorId: next };
    setStore((current) => ({ ...emptyWorkflow, resetEnabled: current.resetEnabled }));
    navigate(tab, true);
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
    const { id, items, status } = prescription ?? { id: undefined, items: [], status: undefined };
    const substitutions = store.substitutions.filter(
      (request) => request.prescriptionId === id,
    );
    const lines = items.map((item) => dispensingLine(item, substitutions, store.medicines));
    const requiredStock = lines.reduce(
      (requirements, line) =>
        requirements.set(line.medicineId, (requirements.get(line.medicineId) ?? 0) + line.quantity),
      new Map<string, number>(),
    );
    const available = canDispensePlan(status, lines, substitutions, requiredStock, store.medicines);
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

  const clinicDate = getClinicDate();
  const { pageTitle, isAppointments, showVoice } = workspacePageVisibility(role, tab, canEditConsultation());
  const receptionRows = receptionRowsForTab(tab, receptionAppointments, historyPatient);
  const filteredPatients = filterPatientRows(isReception ? receptionRows : doctorQueue, search, false, filter, isReception);
  const inventoryMedicines = store.medicines.filter((medicine) => medicine.stockTracked !== 0);
  const filteredMeds = inventoryMedicines.filter((medicine) =>
    (medicine.name + " " + medicine.salt + " " + medicine.strength)
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  );
  const showPatients = !isPharmacy;
  const duplicate = receptionPatients.find((patient) => patient.phone === booking.phone);
  const duplicateNeedsReview = needsPatientReview(duplicate, booking, bookingPatientId, bookingAppointmentId);

  const records = {
    actionBusy, bookPatient, cancelPatientAppointment, clinicDate, doctorQueue, filter,
    isDoctor, isReception, navigate, openConsultation, openPatientEditor, openPatientHistory,
    patientCount, queueDate, receptionError, receptionLoading, receptionRows,
    reschedulePatient, setFilter, setQueueDate, startBooking,
  };

  const commandCard = (
    <VoiceCommandCard
      bookingSaving={bookingSaving}
      commandField={commandField}
      confirmVoiceBooking={confirmVoiceBooking}
      openDoctorQueue={openDoctorQueue}
      openPatientEditor={openPatientEditor}
      processInput={processInput}
      reply={reply}
      setText={setText}
      setVoice={setVoice}
      setVoiceBooking={setVoiceBooking}
      showVoice={showVoice}
      startBooking={startBooking}
      text={text}
      updateCommand={updateCommand}
      voice={voice}
      voiceBooking={voiceBooking}
    />
  );

  return (
    <div className="app-shell">
      <div className="main-shell">
        <WorkspaceTopbar
          actionBusy={actionBusy}
          bookingSaving={bookingSaving}
          changeDoctor={changeDoctor}
          consultingDoctor={consultingDoctor}
          doctorId={doctorId}
          isDoctor={isDoctor}
          staffName={staffName}
          staffRole={staffRole}
          receptionDoctors={receptionDoctors}
          receptionLoading={receptionLoading}
          role={role}
          switchRole={switchRole}
        />
        <main aria-labelledby="workspace-title">
          <div className="page-heading">
            <h1 id="workspace-title" ref={pageHeading} tabIndex={-1}>{pageTitle}</h1>
          </div>
          <WorkspaceLoadError
            receptionError={receptionError}
            reloadReceptionData={reloadReceptionData}
          />
          <WorkspaceLoading
            receptionLoading={receptionLoading}
          />
          <WorkspaceActionError
            confirmation={confirmation}
            formError={formError}
            modal={modal}
          />
          <WorkspaceStats
            visible={isAppointments}
            statCards={receptionStats(receptionAppointments, clinicDate, patientCount)}
          />
          <CommandReplyOutsidePanel
            reply={reply}
            showVoice={showVoice}
            voice={voice}
          />
          {isReception && commandCard}
          <PatientRecords
            {...records}
            isDirectory={false}
            filteredPatients={filteredPatients}
            historyPatient={historyPatient}
            listRef={patientList}
            patientSearchLoading={false}
            search={search}
            setSearch={setSearch}
            showPatients={showPatients}
          />
          <PatientRecords
            {...records}
            isDirectory
            filteredPatients={patientDirectoryRows(directorySearch, receptionPatients, patientSearchResults)}
            historyPatient={null}
            patientSearchLoading={patientSearchLoading}
            search={directorySearch}
            setSearch={setDirectorySearch}
            showPatients={isAppointments}
            registerPatient={startRegistration}
          />

          <ConsultationEditor
            actionBusy={actionBusy}
            activeRx={activeRx}
            editingLocked={editingLocked}
            editRxItem={editRxItem}
            rx={rx}
            selected={doctorVisit}
            setDraftDirty={setDraftDirty}
            setRx={setRx}
            store={store}
            approval={{ draftDirty, draftRevision, removeDraft, saveDraft, setConfirmation, setFormError }}
            visitControls={{ editor: visitEditor, commandCard, commandField, closeConsultation }}
            notes={{ advice, tests, setAdvice, setTests }}
          />

          <PrescriptionRecords
            actionBusy={actionBusy}
            activeRx={activeRx}
            canDispense={canDispense}
            dispenseLines={dispenseLines}
            isPharmacy={isPharmacy}
            openDispense={openDispense}
            requestSubstitute={requestSubstitute}
            requiredStock={requiredStock}
            selected={selected}
            selectedSubstitutions={selectedSubstitutions}
            setFormError={setFormError}
            showPrescriptions={isPharmacy}
            commandCard={commandCard}
            store={store}
            list={{ receptionAppointments, prescriptions: pharmacyQueue, appointmentId: activeAppointmentId, setSelectedId }}
          />

          <MedicineInventory
            filteredMeds={filteredMeds}
            openStock={openStock}
            search={search}
            setSearch={setSearch}
            showInventory={isPharmacy}
            medicineCount={inventoryMedicines.length}
          />

          <SubstitutionRequests
            actionBusy={actionBusy}
            approvalFilter={approvalFilter}
            decide={decide}
            doctorSubstitutions={doctorSubstitutions}
            isDoctor={isDoctor}
            receptionAppointments={receptionAppointments}
            setApprovalFilter={setApprovalFilter}
            store={store}
          />

          <SupplyRequests
            actionBusy={actionBusy}
            isPharmacy={isPharmacy}
            openStock={openStock}
            runAction={runAction}
            store={store}
          />

          <DemoResetButton
            actionBusy={actionBusy}
            setFormError={setFormError}
            setModal={setModal}
            setResetText={setResetText}
            store={store}
          />
        </main>
      </div>

      <WorkspaceToast
        setToast={setToast}
        toast={toast}
      />
      <WorkspaceModal
        bookingDialog={{
          bookingDate,
          bookingAvailabilityLoaded,
          bookingDoctorId,
          bookingDoctors,
          bookingStep,
          confirmBooking,
          duplicate,
          duplicateNeedsReview,
          receptionLoading,
          receptionReady,
          registerPatientAndContinue,
          savePatientEdit,
          selectedBookingDoctor,
          setBooking,
          setBookingDate: changeBookingDate,
          setBookingDoctorId,
          setBookingPatientId,
          setBookingStep,
          setFormError,
          setToast,
        }}
        actionBusy={actionBusy}
        booking={booking}
        bookingAppointmentId={bookingAppointmentId}
        bookingSaving={bookingSaving}
        formError={formError}
        lastBooked={lastBooked}
        modal={modal}
        openDoctorQueue={openDoctorQueue}
        resetText={resetText}
        runAction={runAction}
        setLastBooked={setLastBooked}
        setModal={setModal}
        setResetText={setResetText}
        setStockMedicineId={setStockMedicineId}
        setStockQty={setStockQty}
        stockMedicineId={stockMedicineId}
        stockQty={stockQty}
        store={store}
        switchRole={switchRole}
      />
      <PrescriptionConfirmation
        actionBusy={actionBusy}
        busy={busy}
        confirmation={confirmation}
        confirmWorkflow={confirmWorkflow}
        formError={formError}
        selected={selected}
        setConfirmation={setConfirmation}
        store={store}
      />
    </div>
  );
}

function BookingSessionNote({ note }: { note: string }) {
  return note ? <p>{note}</p> : null;
}

function BookingReviewCard({
  bookingSaving,
  commandField,
  confirmVoiceBooking,
  setText,
  setVoice,
  setVoiceBooking,
  startBooking,
  updateCommand,
  voiceBooking,
}: {
  bookingSaving: boolean;
  commandField: React.RefObject<HTMLTextAreaElement | null>;
  confirmVoiceBooking: (review: VoiceBookingReview) => Promise<void>;
  setText: React.Dispatch<React.SetStateAction<string>>;
  setVoice: React.Dispatch<React.SetStateAction<VoiceState>>;
  setVoiceBooking: React.Dispatch<React.SetStateAction<VoiceBooking | null>>;
  startBooking: (patient?: Patient, patientId?: string, appointment?: ApiAppointment, schedule?: BookingSchedule) => void;
  updateCommand: (value: string, insertedTranscript?: boolean) => void;
  voiceBooking: VoiceBooking | null;
}) {
  if (!(voiceBooking?.kind === "review")) return null;
  return (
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
      <BookingSessionNote note={voiceBooking.note} />
      <p>
        Say <strong>“Confirm booking”</strong> to save.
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
          Cancel
        </button>
      </div>
    </section>
  );
}

function BookedAppointmentCard({
  openDoctorQueue,
  openPatientEditor,
  startBooking,
  voiceBooking,
}: {
  openDoctorQueue: (appointment: ApiAppointment) => void;
  openPatientEditor: (patient: ReceptionRow) => void;
  startBooking: (patient?: Patient, patientId?: string, appointment?: ApiAppointment, schedule?: BookingSchedule) => void;
  voiceBooking: VoiceBooking | null;
}) {
  if (!(voiceBooking?.kind === "booked")) return null;
  return (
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
        <Button secondary icon="download" onClick={() => downloadAppointmentSlip(voiceBooking.appointment)}>
          Download slip
        </Button>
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
          Reschedule
        </Button>
        <Button icon="arrow" onClick={() => openDoctorQueue(voiceBooking.appointment)}>
          Open {voiceBooking.appointment.doctor.name}’s queue
        </Button>
      </div>
    </section>
  );
}

function isComposingInput(input: InputEvent) {
  return input.isComposing || input.inputType === "insertCompositionText";
}

function isWholeTranscript(input: InputEvent, value: string, previous: string) {
  if (isComposingInput(input) || value.trim().length <= 1) return false;
  return isTranscriptInsertion(input, value, previous);
}

function isTranscriptInsertion(input: InputEvent, value: string, previous: string) {
  return input.inputType === "insertFromPaste" || input.inputType === "insertReplacementText" ||
    !previous || input.data === value;
}

function isSubmitKey(event: React.KeyboardEvent<HTMLTextAreaElement>) {
  return event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing;
}

function canReplaceCommand(input: HTMLTextAreaElement) {
  return !input.readOnly && input.selectionStart === 0 && input.selectionEnd === input.value.length;
}

function commandSubmitDisabled(text: string, voice: VoiceState, bookingSaving: boolean) {
  return !text.trim() || voice === "Processing" || bookingSaving;
}

function CommandForm({
  bookingSaving,
  commandField,
  processInput,
  text,
  updateCommand,
  voice,
  voiceBooking,
}: {
  bookingSaving: boolean;
  commandField: React.RefObject<HTMLTextAreaElement | null>;
  processInput: (value?: string) => Promise<void>;
  text: string;
  updateCommand: (value: string, insertedTranscript?: boolean) => void;
  voice: VoiceState;
  voiceBooking: VoiceBooking | null;
}) {
  const reviewing = voiceBooking?.kind === "review";
  return (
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
        readOnly={bookingSaving && reviewing}
        onChange={(event) => {
          const { value } = event.currentTarget;
          const input = event.nativeEvent as InputEvent;
          // Dictation can insert the entire transcript in one input event.
          updateCommand(value, isWholeTranscript(input, value, text));
        }}
        onKeyDown={(event) => {
          if (!isSubmitKey(event)) return;
          event.preventDefault();
          if (!event.repeat) void processInput();
        }}
        onPaste={(event) => {
          const input = event.currentTarget;
          const transcript = event.clipboardData.getData("text/plain");
          if (!transcript.trim() || !canReplaceCommand(input)) return;
          event.preventDefault();
          updateCommand(transcript, true);
        }}
        placeholder={
          reviewing
            ? "Confirm booking or enter a correction"
            : "Enter your request"
        }
        rows={2}
      />
      <div className="input-actions">
        <button
          type="submit"
          disabled={commandSubmitDisabled(text, voice, bookingSaving)}
        >
          Submit <Icon name="arrow" size={16} />
        </button>
      </div>
    </form>
  );
}

function patientIdentityTitle(modal: Modal) {
  if (modal === "register") return "Register patient";
  if (modal === "edit-patient") return "Edit patient";
}

function patientBookingIcon(modal: Modal) {
  return modal === "booking" ? "calendar" : "users";
}

function isBookingReview(modal: Modal, step: number) {
  return modal === "booking" && step !== 0;
}

function patientBookingTitle(modal: Modal, step: number, appointmentId: string | null) {
  const identityTitle = patientIdentityTitle(modal);
  if (identityTitle) return identityTitle;
  if (step > 0) return "Review appointment";
  return appointmentId ? "Reschedule appointment" : "Book appointment";
}

function PatientBookingDialog(props: {
  booking: Patient;
  bookingAppointmentId: string | null;
  bookingAvailabilityLoaded: boolean;
  bookingDate: string;
  bookingDoctorId: string;
  bookingDoctors: ApiDoctor[];
  bookingSaving: boolean;
  bookingStep: number;
  confirmBooking: () => Promise<void>;
  duplicate: ApiPatient | undefined;
  duplicateNeedsReview: boolean;
  formError: string;
  modal: Modal;
  receptionLoading: boolean;
  receptionReady: boolean;
  registerPatientAndContinue: () => Promise<void>;
  savePatientEdit: () => Promise<void>;
  selectedBookingDoctor: ApiDoctor | undefined;
  setBooking: React.Dispatch<React.SetStateAction<Patient>>;
  setBookingDate: (date: string) => void;
  setBookingDoctorId: React.Dispatch<React.SetStateAction<string>>;
  setBookingPatientId: React.Dispatch<React.SetStateAction<string>>;
  setBookingStep: React.Dispatch<React.SetStateAction<number>>;
  setFormError: React.Dispatch<React.SetStateAction<string>>;
  setModal: React.Dispatch<React.SetStateAction<Modal>>;
  setToast: React.Dispatch<React.SetStateAction<string>>;
}) {
  const formModals: readonly Modal[] = ["register", "edit-patient", "booking"];
  if (!formModals.includes(props.modal)) return null;
  const reviewing = isBookingReview(props.modal, props.bookingStep);
  return (
    <>
      <div className="modal-symbol">
        <Icon name={patientBookingIcon(props.modal)} size={25} />
      </div>
      <h2 id="modal-title">{patientBookingTitle(props.modal, props.bookingStep, props.bookingAppointmentId)}</h2>
      <div className="booking-content">
        {!reviewing ? (
          <>
            <PatientIdentityFields
              booking={props.booking}
              bookingAppointmentId={props.bookingAppointmentId}
              bookingSaving={props.bookingSaving}
              setBooking={props.setBooking}
            />
            <DuplicatePatientNotice
              duplicate={props.duplicate}
              duplicateNeedsReview={props.duplicateNeedsReview}
              modal={props.modal}
              setBooking={props.setBooking}
              setBookingPatientId={props.setBookingPatientId}
              setToast={props.setToast}
            />
            <BookingScheduleFields
              booking={props.booking}
              bookingAvailabilityLoaded={props.bookingAvailabilityLoaded}
              availabilityError={props.formError}
              bookingDate={props.bookingDate}
              bookingDoctorId={props.bookingDoctorId}
              bookingDoctors={props.bookingDoctors}
              bookingSaving={props.bookingSaving}
              modal={props.modal}
              selectedBookingDoctor={props.selectedBookingDoctor}
              setBooking={props.setBooking}
              setBookingDate={props.setBookingDate}
              setBookingDoctorId={props.setBookingDoctorId}
              setFormError={props.setFormError}
            />
          </>
        ) : (
          <div className="confirmation-summary">
            <div>
              <span>Patient name</span>
              <strong>{props.booking.name}</strong>
            </div>
            <div>
              <span>Age / Sex</span>
              <strong>
                {props.booking.age} years / {props.booking.sex}
              </strong>
            </div>
            <div>
              <span>Phone number</span>
              <strong>+91 {props.booking.phone}</strong>
            </div>
            <div>
              <span>Doctor</span>
              <strong>{props.booking.doctor}</strong>
            </div>
            <div>
              <span>Appointment</span>
              <strong>
                {props.bookingDate} · {props.booking.session}
              </strong>
            </div>
            <div>
              <span>Clinic</span>
              <strong>Sunrise Family Clinic, Pune</strong>
            </div>
          </div>
        )}
      </div>
      <InlineActionError message={props.formError} />
      <BookingDialogActions
        bookingAppointmentId={props.bookingAppointmentId}
        hasAvailableTime={sessionForBooking(props.selectedBookingDoctor, props.booking.session)?.available === true}
        bookingSaving={props.bookingSaving}
        bookingStep={props.bookingStep}
        confirmBooking={props.confirmBooking}
        modal={props.modal}
        receptionLoading={props.receptionLoading}
        receptionReady={props.receptionReady}
        registerPatientAndContinue={props.registerPatientAndContinue}
        savePatientEdit={props.savePatientEdit}
        setBookingStep={props.setBookingStep}
        setModal={props.setModal}
      />
    </>
  );
}

function downloadAppointmentSlip(appointment: ApiAppointment) {
  const { patient, doctor, scheduledAt, session } = appointment;
  const contents = [
    "BOLOCARE — APPOINTMENT SLIP",
    "Patient name: " + patient.name,
    "Age: " + patient.age,
    "Sex: " + patient.sex,
    "Doctor name: " + doctor.name,
    "Appointment: " + scheduledAt.slice(0, 10) + " · " + session,
  ].join("\n");
  const url = URL.createObjectURL(new Blob([contents], { type: "text/plain;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "BoloCare-appointment.txt";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function AppointmentSlip({
  booking,
  bookingAppointmentId,
  lastBooked,
  modal,
  openDoctorQueue,
}: {
  booking: Patient;
  bookingAppointmentId: string | null;
  lastBooked: ApiAppointment | null;
  modal: Modal;
  openDoctorQueue: (appointment: ApiAppointment) => void;
}) {
  if (!(modal === "invoice")) return null;
  return (
    <>
      <div className="success-circle">
        <Icon name="check" size={30} />
      </div>
      <h2 id="modal-title">
        {bookingAppointmentId ? "Appointment rescheduled" : "Appointment confirmed"}
      </h2>
      <div className="invoice-preview">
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
        SMS simulation only
      </div>
      <div className="modal-actions">
        <Button
          secondary
          icon="download"
          disabled={!lastBooked}
          onClick={() => { if (lastBooked) downloadAppointmentSlip(lastBooked); }}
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
  );
}

function stockRequestDisabled(actionBusy: boolean, medicineId: string, quantity: number) {
  return actionBusy || !medicineId || quantity < 1;
}

function StockRequestForm({
  actionBusy,
  formError,
  modal,
  runAction,
  setModal,
  setStockMedicineId,
  setStockQty,
  stockMedicineId,
  stockQty,
  store,
}: {
  actionBusy: boolean;
  formError: string;
  modal: Modal;
  runAction: (action: () => Promise<unknown>, success: string, onSuccess?: () => void) => Promise<void>;
  setModal: React.Dispatch<React.SetStateAction<Modal>>;
  setStockMedicineId: React.Dispatch<React.SetStateAction<string>>;
  setStockQty: React.Dispatch<React.SetStateAction<number>>;
  stockMedicineId: string;
  stockQty: number;
  store: Workflow;
}) {
  if (!(modal === "stock")) return null;
  return (
    <>
      <h2 id="modal-title">Request stock</h2>
      <label className="standalone-label">
        Medicine
        <select
          value={stockMedicineId}
          onChange={(event) => setStockMedicineId(event.target.value)}
        >
          <MedicineOptions medicines={store.medicines.filter((medicine) => medicine.stockTracked !== 0)} />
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
          disabled={stockRequestDisabled(actionBusy, stockMedicineId, stockQty)}
          onClick={() =>
            void runAction(
              () => createStockRequest(stockMedicineId, stockQty),
              "Supply request created",
              () => setModal(null),
            )
          }
        >
          Create supply request
        </Button>
      </div>
    </>
  );
}

function DemoResetForm({
  actionBusy,
  formError,
  modal,
  resetText,
  runAction,
  setLastBooked,
  setModal,
  setResetText,
  switchRole,
}: {
  actionBusy: boolean;
  formError: string;
  modal: Modal;
  resetText: string;
  runAction: (action: () => Promise<unknown>, success: string, onSuccess?: () => void) => Promise<void>;
  setLastBooked: React.Dispatch<React.SetStateAction<ApiAppointment | null>>;
  setModal: React.Dispatch<React.SetStateAction<Modal>>;
  setResetText: React.Dispatch<React.SetStateAction<string>>;
  switchRole: (next: Role) => void;
}) {
  if (!(modal === "reset")) return null;
  return (
    <>
      <h2 id="modal-title">Reset demo data?</h2>
      <p className="modal-intro">
        Clears demo patients, appointments, prescriptions, and stock changes.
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
              "Demo data restored",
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
  );
}

function WorkspaceTopbar({
  actionBusy,
  bookingSaving,
  changeDoctor,
  consultingDoctor,
  doctorId,
  isDoctor,
  staffName,
  staffRole,
  receptionDoctors,
  receptionLoading,
  role,
  switchRole,
}: {
  actionBusy: boolean;
  bookingSaving: boolean;
  changeDoctor: (next: string) => void;
  consultingDoctor: ApiDoctor | undefined;
  doctorId: string;
  isDoctor: boolean;
  staffName: string;
  staffRole: string | undefined;
  receptionDoctors: ApiDoctor[];
  receptionLoading: boolean;
  role: Role;
  switchRole: (next: Role) => void;
}) {
  return (
    <header className="topbar">
      <div className="header-identity">
        <div className="brand">
          <img className="brand-mark" src={import.meta.env.BASE_URL + "brand/bolocare-symbol-dark.svg"}
            alt="" width={40} height={40} />
          <span>BoloCare</span>
        </div>
        <HeaderClock />
      </div>
      <div className="topbar-actions">
        <div className="topbar-controls">
          <ConsultingDoctorPicker
            actionBusy={actionBusy}
            changeDoctor={changeDoctor}
            consultingDoctor={consultingDoctor}
            doctorId={doctorId}
            isDoctor={isDoctor}
            receptionDoctors={receptionDoctors}
            receptionLoading={receptionLoading}
          />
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
        </div>
        <div className="header-profile">
          <Avatar name={staffName.replace(/^Dr\.\s*/, "")} small />
          <div>
            <strong>{staffName}</strong>
            {staffRole && <small>{staffRole}</small>}
          </div>
        </div>
      </div>
    </header>
  );
}

function WorkspaceStats({
  visible,
  statCards,
}: {
  visible: boolean;
  statCards: { label: string; value: number }[];
}) {
  if (!(visible)) return null;
  return (
    <div className="stats-grid">
      {statCards.map((card) => (
        <div className="stat-card" key={card.label}>
          <div className="stat-top">{card.label}</div>
          <strong>{card.value.toLocaleString("en-IN")}</strong>
        </div>
      ))}
    </div>
  );
}

function VoiceCommandCard({
  bookingSaving,
  commandField,
  confirmVoiceBooking,
  openDoctorQueue,
  openPatientEditor,
  processInput,
  reply,
  setText,
  setVoice,
  setVoiceBooking,
  showVoice,
  startBooking,
  text,
  updateCommand,
  voice,
  voiceBooking,
}: {
  bookingSaving: boolean;
  commandField: React.RefObject<HTMLTextAreaElement | null>;
  confirmVoiceBooking: (review: VoiceBookingReview) => Promise<void>;
  openDoctorQueue: (appointment: ApiAppointment) => void;
  openPatientEditor: (patient: ReceptionRow) => void;
  processInput: (value?: string) => Promise<void>;
  reply: string;
  setText: React.Dispatch<React.SetStateAction<string>>;
  setVoice: React.Dispatch<React.SetStateAction<VoiceState>>;
  setVoiceBooking: React.Dispatch<React.SetStateAction<VoiceBooking | null>>;
  showVoice: boolean;
  startBooking: (patient?: Patient, patientId?: string, appointment?: ApiAppointment, schedule?: BookingSchedule) => void;
  text: string;
  updateCommand: (value: string, insertedTranscript?: boolean) => void;
  voice: VoiceState;
  voiceBooking: VoiceBooking | null;
}) {
  const processing = voice === "Processing" ? <span role="status">Processing…</span> : null;
  return (
    <div
      id="workspace-command"
      className="workspace-command"
      hidden={!showVoice}
    >
      <section className="voice-card" aria-labelledby="voice-command-title">
        <div className="voice-top">
          <div className="assistant-title">
            <span className="assistant-symbol">
              <Icon name="spark" size={18} />
            </span>
            <h2 id="voice-command-title">Dictate</h2>
          </div>
          {processing}
        </div>
        <p className="dictation-instructions" id="wispr-dictation-instructions">
          Use your Wispr Flow shortcut to speak.
        </p>
        <BookingReviewCard
          bookingSaving={bookingSaving}
          commandField={commandField}
          confirmVoiceBooking={confirmVoiceBooking}
          setText={setText}
          setVoice={setVoice}
          setVoiceBooking={setVoiceBooking}
          startBooking={startBooking}
          updateCommand={updateCommand}
          voiceBooking={voiceBooking}
        />
        <BookedAppointmentCard
          openDoctorQueue={openDoctorQueue}
          openPatientEditor={openPatientEditor}
          startBooking={startBooking}
          voiceBooking={voiceBooking}
        />
        <CommandForm
          bookingSaving={bookingSaving}
          commandField={commandField}
          processInput={processInput}
          text={text}
          updateCommand={updateCommand}
          voice={voice}
          voiceBooking={voiceBooking}
        />
        <VoiceCommandReply reply={reply} voice={voice} />
      </section>
    </div>
  );
}

function VoiceCommandReply({ reply, voice }: { reply: string; voice: VoiceState }) {
  if (!reply) return null;
  const isError = isVoiceError(voice);
  return (
    <div className={isError ? "assistant-reply error" : "assistant-reply "} role="status">
      <Icon name={isError ? "help" : "spark"} size={17} />
      <div>{reply}</div>
    </div>
  );
}

function isVoiceError(voice: VoiceState) {
  return voice === "Error" || voice === "Needs clarification";
}

type ConsultationApproval = {
  draftDirty: boolean;
  draftRevision: number;
  removeDraft: (prescription: Prescription) => void;
  saveDraft: () => void;
  setConfirmation: React.Dispatch<React.SetStateAction<Confirmation | null>>;
  setFormError: React.Dispatch<React.SetStateAction<string>>;
};

function ConsultationEditor({
  actionBusy,
  activeRx,
  editingLocked,
  editRxItem,
  rx,
  selected,
  setDraftDirty,
  setRx,
  store,
  approval,
  visitControls,
  notes,
}: {
  notes: {
    advice: string;
    tests: string;
    setAdvice: React.Dispatch<React.SetStateAction<string>>;
    setTests: React.Dispatch<React.SetStateAction<string>>;
  };
  actionBusy: boolean;
  activeRx: Prescription | undefined;
  editingLocked: boolean;
  editRxItem: (index: number, patch: Partial<RxItem>) => void;
  rx: RxItem[];
  selected: ReceptionRow | undefined;
  setDraftDirty: React.Dispatch<React.SetStateAction<boolean>>;
  setRx: React.Dispatch<React.SetStateAction<RxItem[]>>;
  store: Workflow;
  approval: ConsultationApproval;
  visitControls: {
    editor: React.RefObject<HTMLElement | null>;
    commandCard: React.ReactNode;
    commandField: React.RefObject<HTMLTextAreaElement | null>;
    closeConsultation: () => void;
  };
}) {
  const { advice, tests, setAdvice, setTests } = notes;
  const { editor, commandCard, commandField, closeConsultation } = visitControls;
  const visitId = selected?.id;
  useEffect(() => {
    if (!visitId) return;
    focusVisitSection(editor.current);
    if (!editingLocked) commandField.current?.focus({ preventScroll: true });
  }, [editor, visitId, editingLocked, commandField]);
  if (!selected) return null;
  const fieldsDisabled = consultationControlsDisabled(editingLocked, actionBusy);
  const reachedMedicineLimit = rx.length >= 20;
  return (
    <section className="card detail-card consultation-section" aria-label="Patient consultation" tabIndex={-1} ref={editor}>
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
        <div className="button-row">
          <Badge>{consultationStatus(activeRx)}</Badge>
          <Button secondary onClick={closeConsultation} disabled={actionBusy}>Close visit</Button>
        </div>
      </SectionTitle>
      {commandCard}
      <div className="editor-header">
        <h4>Prescription</h4>
      </div>
      {rx.map((item, index) => (
        <ConsultationMedicineFields
          key={index}
          {...{ index, item, fieldsDisabled, editingLocked, actionBusy, editRxItem }}
          medicines={store.medicines}
          onRemove={() => {
            setRx((current) => current.filter((_, row) => row !== index));
            setDraftDirty(true);
          }}
        />
      ))}
      <AddConsultationMedicine
        editingLocked={editingLocked}
        disabled={consultationControlsDisabled(actionBusy, reachedMedicineLimit)}
        onAdd={() => {
          setRx((current) => [...current, { ...blankItem }]);
          setDraftDirty(true);
        }}
      />
      <div className="form-grid advice-fields">
        <label>
          Precautions & advice
          <textarea
            value={advice}
            disabled={fieldsDisabled}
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
            disabled={fieldsDisabled}
            onChange={(event) => {
              setTests(event.target.value);
              setDraftDirty(true);
            }}
          />
        </label>
      </div>
      <ConsultationDraftActions
        {...approval}
        {...{ activeRx, actionBusy, editingLocked }}
      />
    </section>
  );
}

function consultationControlsDisabled(locked: boolean, busy: boolean) {
  return locked || busy;
}

function consultationStatus(prescription?: Prescription) {
  return prescription ? statusLabel(prescription.status) : "In consultation";
}

function AddConsultationMedicine({
  editingLocked, disabled, onAdd,
}: { editingLocked: boolean; disabled: boolean; onAdd: () => void }) {
  if (editingLocked) return null;
  return (
    <button className="text-button" disabled={disabled} onClick={onAdd}>
      <Icon name="plus" size={16} /> Add medicine
    </button>
  );
}

function PrescriptionMedicineField({
  item, medicines, disabled, edit,
}: { item: RxItem; medicines: Medicine[]; disabled: boolean; edit: (patch: Partial<RxItem>) => void }) {
  const { unlistedMedicine } = item;
  return (
    <div className="prescription-medicine-fields">
      <label>
        Medicine
        <select value={unlistedMedicine ? "__unlisted__" : item.medicineId} disabled={disabled}
          onChange={(event) => {
            const id = event.target.value;
            if (id === "__unlisted__") {
              edit({ medicineId: "", unlistedMedicine: { name: "", strength: "" } });
            } else {
              edit({ medicineId: id, unlistedMedicine: undefined });
            }
          }}
        >
          <MedicineOptions medicines={medicines} allowUnlisted />
        </select>
      </label>
      {unlistedMedicine && (
        <>
          <label>
            Tablet name
            <input value={unlistedMedicine.name} maxLength={100} disabled={disabled}
              onChange={(event) => edit({ unlistedMedicine: { ...unlistedMedicine, name: event.target.value } })}
            />
          </label>
          <label>
            Tablet strength (optional)
            <input value={unlistedMedicine.strength} maxLength={32} disabled={disabled}
              onChange={(event) => edit({ unlistedMedicine: { ...unlistedMedicine, strength: event.target.value } })}
            />
          </label>
        </>
      )}
    </div>
  );
}

function ConsultationMedicineFields({
  index, item, fieldsDisabled, editingLocked, actionBusy, editRxItem, medicines, onRemove,
}: Pick<Parameters<typeof ConsultationEditor>[0], "editingLocked" | "actionBusy" | "editRxItem"> & {
  index: number;
  item: RxItem;
  fieldsDisabled: boolean;
  medicines: Workflow["medicines"];
  onRemove: () => void;
}) {
  return (
    <div className="rx-editor">
      <PrescriptionMedicineField
        item={item}
        medicines={medicines}
        disabled={fieldsDisabled}
        edit={(patch) => editRxItem(index, patch)}
      />
      <label>
        Dosage
        <input
          value={item.dosage}
          placeholder="e.g. 1 tablet"
          disabled={fieldsDisabled}
          onChange={(event) => editRxItem(index, { dosage: event.target.value })}
        />
      </label>
      <label>
        Frequency
        <select
          value={item.frequency}
          disabled={fieldsDisabled}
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
          disabled={fieldsDisabled}
          onChange={(event) => editRxItem(index, { food: event.target.value })}
        />
      </label>
      <label>
        Duration
        <input
          value={item.duration}
          placeholder="e.g. 3 days"
          disabled={fieldsDisabled}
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
          onClick={onRemove}
        >
          <Icon name="close" size={16} />
        </button>
      )}
    </div>
  );
}

function savedPrescriptionApproval(
  prescription: Prescription | undefined, dirty: boolean, revision: number, busy: boolean,
) {
  if (consultationControlsDisabled(dirty, busy)) return;
  if (prescription?.revision === revision) return prescription;
}

function ConsultationDraftActions({
  activeRx, actionBusy, draftDirty, draftRevision, editingLocked, removeDraft,
  saveDraft, setConfirmation, setFormError,
}: ConsultationApproval & Pick<Parameters<typeof ConsultationEditor>[0],
  "activeRx" | "actionBusy" | "editingLocked"
>) {
  if (editingLocked) return <div className="card-actions" />;
  const approval = savedPrescriptionApproval(activeRx, draftDirty, draftRevision, actionBusy);

  function openApproval(prescription: Prescription) {
    setFormError("");
    setConfirmation({ kind: "approve", prescription });
  }
  return (
    <div className="card-actions">
      {draftDirty && <span>Save changes before approving.</span>}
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
          disabled={!approval}
          onClick={() => approval && openApproval(approval)}
        >
          Approve prescription
        </Button>
      </div>
    </div>
  );
}


function PatientRecordsColumns({ isDirectory, isDoctor }: { isDirectory: boolean; isDoctor: boolean }) {
  return (
    <thead role="rowgroup">
      <tr role="row">
        <th role="columnheader" scope="col">
          Patient
        </th>
        <th role="columnheader" scope="col">
          {isDoctor ? "Prescription" : isDirectory ? "Phone" : "Doctor"}
        </th>
        {!isDirectory && (
          <>
            <th role="columnheader" scope="col">
              Session
            </th>
            <th role="columnheader" scope="col">
              Status
            </th>
          </>
        )}
        <th role="columnheader" scope="col">
          Actions
        </th>
      </tr>
    </thead>
  );
}

function patientTablePresentation(isDirectory: boolean, isDoctor: boolean) {
  return {
    className: isDirectory ? "card records-card patient-directory" : "card records-card appointment-records",
    label: isDirectory ? "Patient directory" : "Appointment records",
    tabIndex: isDoctor ? -1 : undefined,
  };
}

function PatientRecords(props: {
  actionBusy: boolean;
  bookPatient: (patient: ReceptionRow) => void;
  cancelPatientAppointment: (patient: ReceptionRow) => void;
  clinicDate: string;
  doctorQueue: ReceptionRow[];
  filter: string;
  filteredPatients: ReceptionRow[];
  historyPatient: Patient | null;
  isDirectory: boolean;
  isDoctor: boolean;
  isReception: boolean;
  navigate: (next: string, resetView?: boolean) => void;
  openConsultation: (patient: ReceptionRow) => void;
  openPatientEditor: (patient: ReceptionRow) => void;
  openPatientHistory: (patient: ReceptionRow) => void;
  patientCount: number;
  listRef?: React.RefObject<HTMLElement | null>;
  registerPatient?: () => void;
  patientSearchLoading: boolean;
  queueDate: string;
  receptionError: string;
  receptionLoading: boolean;
  receptionRows: ReceptionRow[];
  reschedulePatient: (patient: ReceptionRow) => void;
  search: string;
  setFilter: React.Dispatch<React.SetStateAction<string>>;
  setQueueDate: React.Dispatch<React.SetStateAction<string>>;
  setSearch: React.Dispatch<React.SetStateAction<string>>;
  showPatients: boolean;
  startBooking: (patient?: Patient, patientId?: string, appointment?: ApiAppointment, schedule?: BookingSchedule) => void;
}) {
  if (!props.showPatients) return null;
  const { className, label, tabIndex } = patientTablePresentation(props.isDirectory, props.isDoctor);
  return (
    <section ref={props.listRef} tabIndex={tabIndex} className={className}>
      <PatientRecordsHeading
        historyPatient={props.historyPatient}
        registerPatient={props.registerPatient}
        isDoctor={props.isDoctor}
        navigate={props.navigate}
        queueDate={props.queueDate}
        setQueueDate={props.setQueueDate}
        startBooking={props.startBooking}
      />
      <PatientRecordsToolbar
        doctorQueue={props.doctorQueue}
        filter={props.filter}
        isDirectory={props.isDirectory}
        isDoctor={props.isDoctor}
        isReception={props.isReception}
        patientCount={props.patientCount}
        receptionRows={props.receptionRows}
        search={props.search}
        setFilter={props.setFilter}
        setSearch={props.setSearch}
      />
      <div
        className="table-scroll"
        role="region"
        aria-label={label}
        tabIndex={0}
      >
        <table role="table">
          <PatientRecordsColumns isDirectory={props.isDirectory} isDoctor={props.isDoctor} />
          <tbody role="rowgroup">
            {props.filteredPatients.map((patient) => (
              <PatientTableRow
                key={patient.id}
                patient={patient}
                clinicDate={props.clinicDate}
                isDirectory={props.isDirectory}
                isDoctor={props.isDoctor}
                actionBusy={props.actionBusy}
                receptionLoading={props.receptionLoading}
                onConsult={props.openConsultation}
                onEdit={props.openPatientEditor}
                onHistory={props.openPatientHistory}
                onBook={props.bookPatient}
                onReschedule={props.reschedulePatient}
                onCancel={props.cancelPatientAppointment}
              />
            ))}
          </tbody>
        </table>
        <EmptyPatientRecords
          filteredPatients={props.filteredPatients}
          patientSearchLoading={props.patientSearchLoading}
          receptionError={props.receptionError}
          patients={props.isDirectory || props.isDoctor}
        />
      </div>
    </section>
  );
}

function MedicineInventoryStatus({ medicine }: { medicine: Medicine }) {
  if (!medicine.qty) return <Badge tone="red">Out of stock</Badge>;
  if (medicine.qty <= medicine.reorderLevel) return <Badge tone="amber">Low stock</Badge>;
  return <Badge>In stock</Badge>;
}

function medicineStockMessage({ name, qty, reorderLevel }: Medicine) {
  if (qty === 0) return `${name}: out of stock (0 units).`;
  const unit = qty === 1 ? "unit" : "units";
  const detail = qty <= reorderLevel ? " (low stock)" : "";
  return `${name}: ${qty} ${unit} available${detail}.`;
}

function medicineCountLabel(count: number) {
  return count + (count === 1 ? " medicine" : " medicines");
}

function MedicineInventory({
  filteredMeds,
  openStock,
  search,
  setSearch,
  showInventory,
  medicineCount,
}: {
  filteredMeds: Medicine[];
  openStock: (medicineId?: string, quantity?: number) => void;
  search: string;
  setSearch: React.Dispatch<React.SetStateAction<string>>;
  showInventory: boolean;
  medicineCount: number;
}) {
  if (!(showInventory)) return null;
  return (
    <section className="card records-card">
      <SectionTitle title="Medicine inventory">
          <Button secondary icon="plus" onClick={() => openStock()}>
            Request stock
          </Button>
      </SectionTitle>
      <div className="table-toolbar">
        <div className="table-tabs">
          <button className="selected">
            All medicines <span>{medicineCount}</span>
          </button>
        </div>
        <div className="search-field">
          <Icon name="search" size={16} />
          <input
            aria-label="Search medicines"
            placeholder="Search medicines"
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
                  <MedicineInventoryStatus medicine={m} />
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
        {!filteredMeds.length && <div className="empty-state">No matching medicines</div>}
      </div>
      <div className="table-footer">
        <span>
          {medicineCountLabel(filteredMeds.length)}
        </span>
      </div>
    </section>
  );
}

function PrescriptionRecords({
  setFormError,
  showPrescriptions,
  commandCard,
  list,
  ...details
}: SelectedPrescriptionProps & {
  list: {
    receptionAppointments: ApiAppointment[];
    prescriptions: Prescription[];
    appointmentId: string | null | undefined;
    setSelectedId: React.Dispatch<React.SetStateAction<string | null>>;
  };
  setFormError: React.Dispatch<React.SetStateAction<string>>;
  showPrescriptions: boolean;
  commandCard: React.ReactNode;
}) {
  const { receptionAppointments, prescriptions, appointmentId, setSelectedId } = list;
  if (!showPrescriptions) return null;

  const index = prescriptions.findIndex((prescription) => prescription.appointmentId === appointmentId);

  function selectPrescription(id: string) {
    setSelectedId(id);
    setFormError("");
  }

  function renderPrescription(prescription: Prescription) {
    const appointment = receptionAppointments.find(
      (item) => item.id === prescription.appointmentId,
    );
    if (!appointment) return null;
    const patient = appointment.patient;
    return (
      <button
        className={appointmentId === appointment.id ? "selected-rx" : ""}
        aria-pressed={appointmentId === appointment.id}
        key={prescription.id}
        disabled={details.actionBusy}
        onClick={() => selectPrescription(appointment.id)}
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
  }

  return (
    <section className="card records-card">
      <SectionTitle title="Prescriptions">
        <PrescriptionPager
          index={index}
          count={prescriptions.length}
          disabled={details.actionBusy}
          onSelect={(next) => selectPrescription(prescriptions[next].appointmentId)}
        />
      </SectionTitle>
      {commandCard}
      <div className="prescription-layout">
        <div className="prescription-list">
          {prescriptions.map(renderPrescription)}
          {!prescriptions.length && (
            <div className="empty-state">
              <Icon name="file" size={28} />
              <h4>No approved prescriptions yet</h4>
            </div>
          )}
        </div>
        <SelectedPrescription {...details} />
      </div>
    </section>
  );
}

function PrescriptionPager({
  index, count, disabled, onSelect,
}: { index: number; count: number; disabled: boolean; onSelect: (index: number) => void }) {
  if (index < 0) return null;
  return (
    <div className="button-row" role="group" aria-label="Browse prescriptions">
      <Button secondary disabled={disabled || index === 0} onClick={() => onSelect(index - 1)}>
        Previous
      </Button>
      <span aria-live="polite">{index + 1} of {count}</span>
      <Button secondary disabled={disabled || index >= count - 1} onClick={() => onSelect(index + 1)}>
        Next
      </Button>
    </div>
  );
}

const substitutionTones: Record<Substitution["status"], "green" | "amber" | "red"> = {
  approved: "green",
  pending: "amber",
  rejected: "red",
};

function substitutionVisit(
  request: Substitution,
  prescriptions: Prescription[],
  appointments: ApiAppointment[],
) {
  const { appointmentId, items } = prescriptions.find(
    (prescription) => prescription.id === request.prescriptionId,
  ) ?? { appointmentId: undefined, items: [] };
  const appointment = appointments.find((visit) => visit.id === appointmentId);
  const line = items.find((item) => item.id === request.itemId);
  if (!appointment || !line) return null;
  return { appointment, line };
}

function substitutionMedicines(request: Substitution, medicines: Medicine[]) {
  const original = medicines.find((medicine) => medicine.id === request.originalMedicineId);
  const proposed = medicines.find((medicine) => medicine.id === request.proposedMedicineId);
  if (!original || !proposed) return null;
  return { original, proposed };
}

function SubstitutionDecisionActions({ request, actionBusy, proposed, quantity, decide }: {
  request: Substitution;
  actionBusy: boolean;
  proposed: Medicine;
  quantity: number;
  decide: (request: Substitution, decision: "approved" | "rejected", medicine: string) => void;
}) {
  if (request.status !== "pending") return null;
  return (
    <div className="card-actions">
      <div className="button-row">
        <Button secondary disabled={actionBusy} onClick={() => decide(request, "rejected", proposed.name)}>
          Reject
        </Button>
        <Button
          icon="check"
          disabled={actionBusy || proposed.qty < quantity}
          onClick={() => decide(request, "approved", proposed.name)}
        >
          Approve {proposed.name}
        </Button>
      </div>
    </div>
  );
}

function EmptySubstitutionRequests({ empty, history }: { empty: boolean; history: boolean }) {
  if (!empty) return null;
  return (
    <div className="empty-state">
      <Icon name="shield" />
      <h4>{history ? "No decisions yet" : "No pending requests"}</h4>
    </div>
  );
}

function SubstitutionRequests({
  actionBusy,
  approvalFilter,
  decide,
  doctorSubstitutions,
  isDoctor,
  receptionAppointments,
  setApprovalFilter,
  store,
}: {
  actionBusy: boolean;
  approvalFilter: boolean;
  decide: (request: Substitution, decision: "approved" | "rejected", medicine: string) => void;
  doctorSubstitutions: Substitution[];
  isDoctor: boolean;
  receptionAppointments: ApiAppointment[];
  setApprovalFilter: React.Dispatch<React.SetStateAction<boolean>>;
  store: Workflow;
}) {
  if (!isDoctor) return null;
  const requests = doctorSubstitutions.filter(
    (request) => (request.status !== "pending") === approvalFilter,
  );

  function renderRequest(request: Substitution) {
    const visit = substitutionVisit(request, store.prescriptions, receptionAppointments);
    const medicines = substitutionMedicines(request, store.medicines);
    if (!visit || !medicines) return null;
    const { appointment, line } = visit;
    const { original, proposed } = medicines;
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
          <Badge tone={substitutionTones[request.status]}>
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
        <SubstitutionDecisionActions
          request={request}
          proposed={proposed}
          quantity={line.quantity}
          actionBusy={actionBusy}
          decide={decide}
        />
      </div>
    );
  }

  return (
    <section className="card detail-card">
      <SectionTitle
        title="Substitution requests"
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
      {requests.map(renderRequest)}
      <EmptySubstitutionRequests empty={requests.length === 0} history={approvalFilter} />
    </section>
  );
}

function SupplyRequests({
  actionBusy,
  isPharmacy,
  openStock,
  runAction,
  store,
}: {
  actionBusy: boolean;
  isPharmacy: boolean;
  openStock: (medicineId?: string, quantity?: number) => void;
  runAction: (action: () => Promise<unknown>, success: string, onSuccess?: () => void) => Promise<void>;
  store: Workflow;
}) {
  if (!isPharmacy) return null;
  return (
    <section className="card detail-card">
      <SectionTitle title="Supply requests">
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
          <h4>No supply requests</h4>
        </div>
      )}
    </section>
  );
}

function DemoResetButton({
  actionBusy,
  setFormError,
  setModal,
  setResetText,
  store,
}: {
  actionBusy: boolean;
  setFormError: React.Dispatch<React.SetStateAction<string>>;
  setModal: React.Dispatch<React.SetStateAction<Modal>>;
  setResetText: React.Dispatch<React.SetStateAction<string>>;
  store: Workflow;
}) {
  if (!(store.resetEnabled)) return null;
  return (
    <footer className="app-footer">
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
    </footer>
  );
}

function WorkspaceToast({
  setToast,
  toast,
}: {
  setToast: React.Dispatch<React.SetStateAction<string>>;
  toast: string;
}) {
  if (!(toast)) return null;
  return (
    <div className="toast" role="status">
      <span>
        <Icon name="check" size={17} />
      </span>
      {toast}
      <button aria-label="Dismiss notification" onClick={() => setToast("")}>
        <Icon name="close" size={16} />
      </button>
    </div>
  );
}

function modalIsBusy(actionBusy: boolean, bookingSaving: boolean) {
  return actionBusy || bookingSaving;
}

function WorkspaceModal(props: React.ComponentProps<typeof DemoResetForm> & {
  bookingDialog: Pick<React.ComponentProps<typeof PatientBookingDialog>,
    "bookingDate"
    | "bookingAvailabilityLoaded"
    | "bookingDoctorId"
    | "bookingDoctors"
    | "bookingStep"
    | "confirmBooking"
    | "duplicate"
    | "duplicateNeedsReview"
    | "receptionLoading"
    | "receptionReady"
    | "registerPatientAndContinue"
    | "savePatientEdit"
    | "selectedBookingDoctor"
    | "setBooking"
    | "setBookingDate"
    | "setBookingDoctorId"
    | "setBookingPatientId"
    | "setBookingStep"
    | "setFormError"
    | "setToast"
  >;
  booking: Patient;
  bookingAppointmentId: string | null;
  bookingSaving: boolean;
  lastBooked: ApiAppointment | null;
  openDoctorQueue: (appointment: ApiAppointment) => void;
  setStockMedicineId: React.Dispatch<React.SetStateAction<string>>;
  setStockQty: React.Dispatch<React.SetStateAction<number>>;
  stockMedicineId: string;
  stockQty: number;
  store: Workflow;
}) {
  if (!props.modal) return null;
  const busy = modalIsBusy(props.actionBusy, props.bookingSaving);
  return (
    <div
      className="modal-backdrop"
      onClick={() => {
        if (!busy) props.setModal(null);
      }}
    >
      <section
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          className="modal-close icon-btn"
          aria-label="Close dialog"
          disabled={busy}
          onClick={() => props.setModal(null)}
        >
          <Icon name="close" />
        </button>
        <PatientBookingDialog
          {...props.bookingDialog}
          booking={props.booking}
          bookingAppointmentId={props.bookingAppointmentId}
          bookingSaving={props.bookingSaving}
          formError={props.formError}
          modal={props.modal}
          setModal={props.setModal}
        />
        <AppointmentSlip
          booking={props.booking}
          bookingAppointmentId={props.bookingAppointmentId}
          lastBooked={props.lastBooked}
          modal={props.modal}
          openDoctorQueue={props.openDoctorQueue}
        />
        <StockRequestForm
          actionBusy={props.actionBusy}
          formError={props.formError}
          modal={props.modal}
          runAction={props.runAction}
          setModal={props.setModal}
          setStockMedicineId={props.setStockMedicineId}
          setStockQty={props.setStockQty}
          stockMedicineId={props.stockMedicineId}
          stockQty={props.stockQty}
          store={props.store}
        />
        <DemoResetForm
          actionBusy={props.actionBusy}
          formError={props.formError}
          modal={props.modal}
          resetText={props.resetText}
          runAction={props.runAction}
          setLastBooked={props.setLastBooked}
          setModal={props.setModal}
          setResetText={props.setResetText}
          switchRole={props.switchRole}
        />

      </section>
    </div>
  );
}

function PrescriptionConfirmation({
  actionBusy,
  busy,
  confirmation,
  confirmWorkflow,
  formError,
  selected,
  setConfirmation,
  store,
}: {
  actionBusy: boolean;
  busy: React.RefObject<boolean>;
  confirmation: Confirmation | null;
  confirmWorkflow: () => void;
  formError: string;
  selected: ReceptionRow | undefined;
  setConfirmation: React.Dispatch<React.SetStateAction<Confirmation | null>>;
  store: Workflow;
}) {
  if (!confirmation) return null;
  const copy = prescriptionConfirmationCopy(confirmation.kind, selected?.name);
  return (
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
        <h2 id="confirm-title">{copy.title}</h2>
        <p className="modal-intro">{copy.intro}</p>
        <PrescriptionConfirmationDetails confirmation={confirmation} medicines={store.medicines} />
        <InlineActionError message={formError} />
        <div className="modal-actions">
          <Button secondary disabled={actionBusy} onClick={() => setConfirmation(null)}>
            Back to review
          </Button>
          <Button icon="check" disabled={actionBusy} onClick={confirmWorkflow}>
            {copy.action}
          </Button>
        </div>
      </section>
    </div>
  );
}

function InlineActionError({ message }: { message: string }) {
  if (!message) return null;
  return <div className="inline-message error" role="alert">{message}</div>;
}

function prescriptionConfirmationCopy(kind: Confirmation["kind"], name?: string) {
  if (kind === "approve") {
    return {
      title: "Approve prescription?",
      intro: "Send " + name + "’s prescription to Pharmacy.",
      action: "Approve & send to pharmacy",
    };
  }
  return {
    title: "Confirm dispensing?",
    intro: "Confirm these medicines were checked and given to " + name + ".",
    action: "Confirm & update stock",
  };
}

function PrescriptionConfirmationDetails({
  confirmation, medicines,
}: { confirmation: Confirmation; medicines: Workflow["medicines"] }) {
  if (confirmation.kind === "dispense") {
    return (
      <ul>
        {confirmation.items.map((item) => (
          <li key={item.id}>{item.name} · Qty {item.quantity}</li>
        ))}
      </ul>
    );
  }
  return (
    <>
      <ul>
        {confirmation.prescription.items.map((item) => (
          <li key={item.id}>
            {medicines.find((medicine) => medicine.id === item.medicineId)?.name} ·{" "}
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
  );
}



function PatientIdentityFields({
  booking,
  bookingAppointmentId,
  bookingSaving,
  setBooking,
}: {
  booking: Patient;
  bookingAppointmentId: string | null;
  bookingSaving: boolean;
  setBooking: React.Dispatch<React.SetStateAction<Patient>>;
}) {
  const identityLocked = !!bookingAppointmentId || bookingSaving;
  return (
    <div className="form-grid">
      <label className="full-width">
        Full name
        <input
          autoFocus
          disabled={identityLocked}
          value={booking.name}
          onChange={(e) => setBooking({ ...booking, name: e.target.value })}
          maxLength={120}
        />
      </label>
      <label className="full-width">
        Phone number
        <div className="phone-input">
          <span>+91</span>
          <input
            disabled={identityLocked}
            inputMode="numeric"
            maxLength={10}
            value={booking.phone}
            onChange={(e) =>
              setBooking({ ...booking, phone: e.target.value.replace(/\D/g, "") })
            }
            placeholder="10 digits"
          />
        </div>
      </label>
      <label>
        Age
        <input
          type="number"
          disabled={identityLocked}
          min={1}
          max={120}
          value={booking.age || ""}
          onChange={(e) =>
            setBooking({ ...booking, age: Number(e.target.value) })
          }
        />
      </label>
      <label>
        Sex
        <select
          value={booking.sex}
          disabled={identityLocked}
          onChange={(e) => setBooking({ ...booking, sex: e.target.value })}
        >
          <option value="">Choose sex</option>
          <option>Male</option>
          <option>Female</option>
          <option>Other</option>
        </select>
      </label>
    </div>
  );
}

function DuplicatePatientNotice({
  duplicate,
  duplicateNeedsReview,
  modal,
  setBooking,
  setBookingPatientId,
  setToast,
}: {
  duplicate: ApiPatient | undefined;
  duplicateNeedsReview: boolean;
  modal: Modal;
  setBooking: React.Dispatch<React.SetStateAction<Patient>>;
  setBookingPatientId: React.Dispatch<React.SetStateAction<string>>;
  setToast: React.Dispatch<React.SetStateAction<string>>;
}) {
  return (
    <>
      {modal !== "edit-patient" && duplicateNeedsReview && duplicate && (
        <div className="duplicate-warning">
          <Icon name="users" size={20} />
          <div>
            <strong>Phone already registered</strong>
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
                setToast("Check the existing patient details.");
              }}
            >
              Use existing patient <Icon name="arrow" size={14} />
            </button>
          </div>
        </div>
      )}
    </>
  );
}

function bookingSlotPresentation(session: ApiSession, selected: boolean) {
  const availability = session.available
    ? { title: "Appointment queue", description: `${session.bookedCount} booked` }
    : { title: "Session unavailable", description: "Unavailable" };
  return { ...availability, className: selected ? "chosen" : "" };
}

function doctorSessions(doctor?: ApiDoctor) {
  return doctor?.availableSessions ?? [];
}

function BookingScheduleFields({
  booking,
  bookingAvailabilityLoaded,
  availabilityError,
  bookingDate,
  bookingDoctorId,
  bookingDoctors,
  bookingSaving,
  modal,
  selectedBookingDoctor,
  setBooking,
  setBookingDate,
  setBookingDoctorId,
  setFormError,
}: {
  booking: Patient;
  bookingAvailabilityLoaded: boolean;
  availabilityError: string;
  bookingDate: string;
  bookingDoctorId: string;
  bookingDoctors: ApiDoctor[];
  bookingSaving: boolean;
  modal: Modal;
  selectedBookingDoctor: ApiDoctor | undefined;
  setBooking: React.Dispatch<React.SetStateAction<Patient>>;
  setBookingDate: (date: string) => void;
  setBookingDoctorId: React.Dispatch<React.SetStateAction<string>>;
  setFormError: React.Dispatch<React.SetStateAction<string>>;
}) {
  return (
    <>
      {modal === "booking" && (
        <>
          <label className="standalone-label">
            Appointment date
            <input
              type="date"
              min={getClinicDate()}
              value={bookingDate}
              disabled={bookingSaving}
              onChange={(event) => setBookingDate(event.target.value)}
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
                setFormError("");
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
          <label className="standalone-label">Appointment times</label>
          <BookingAvailabilityMessage
            date={bookingDate}
            doctor={selectedBookingDoctor}
            doctors={bookingDoctors}
            loaded={bookingAvailabilityLoaded}
            error={availabilityError}
            onNextDay={() => setBookingDate(dayAfter(bookingDate))}
          />
          <div className="session-options">
            {doctorSessions(selectedBookingDoctor).map((session) => {
              const selected = session.available && booking.session === session.label;
              const presentation = bookingSlotPresentation(session, selected);
              return (
                <button
                  key={session.code}
                  type="button"
                  disabled={!session.available || bookingSaving}
                  className={presentation.className}
                  aria-pressed={selected}
                  onClick={() =>
                    setBooking((current) => ({ ...current, session: session.label }))
                  }
                  title={presentation.title}
                >
                  <Icon name="clock" size={17} />
                  <strong>{session.label}</strong>
                  <small>{presentation.description}</small>
                  {selected && <Icon name="check" size={16} />}
                </button>
              );
            })}
          </div>
        </>
      )}
    </>
  );
}

function BookingAvailabilityMessage({
  date, doctor, doctors, loaded, error, onNextDay,
}: { date: string; doctor?: ApiDoctor; doctors: ApiDoctor[]; loaded: boolean; error: string; onNextDay: () => void }) {
  if (!date || error) return null;
  if (!loaded) return <div className="inline-message" role="status">Checking appointment times…</div>;
  return <NoBookingTimes doctor={doctor} doctorCount={doctors.length} onNextDay={onNextDay} />;
}

function NoBookingTimes({ doctor, doctorCount, onNextDay }: { doctor?: ApiDoctor; doctorCount: number; onNextDay: () => void }) {
  if (doctorCount === 0) return <div className="inline-message">No doctors available on this date.</div>;
  if (!doctor || preferredSession(doctor)) return null;
  return (
    <div className="inline-message">
      No times left for this date. <button type="button" className="text-button" onClick={onNextDay}>Try next day</button>
    </div>
  );
}

function bookingActionDisabled(ready: boolean, loading: boolean, saving: boolean, unavailable: boolean) {
  return !ready || loading || saving || unavailable;
}
function appointmentActionLabel(step: number, appointmentId: string | null) {
  if (!step) return "Review appointment";
  return appointmentId ? "Confirm reschedule" : "Confirm appointment";
}
function bookingActionLabel(saving: boolean, modal: Modal, step: number, appointmentId: string | null) {
  if (saving) return "Saving…";
  if (modal === "register") return "Register & continue";
  if (modal === "edit-patient") return "Save changes";
  return appointmentActionLabel(step, appointmentId);
}

function BookingDialogActions({
  bookingAppointmentId,
  hasAvailableTime,
  bookingSaving,
  bookingStep,
  confirmBooking,
  modal,
  receptionLoading,
  receptionReady,
  registerPatientAndContinue,
  savePatientEdit,
  setBookingStep,
  setModal,
}: {
  bookingAppointmentId: string | null;
  hasAvailableTime: boolean;
  bookingSaving: boolean;
  bookingStep: number;
  confirmBooking: () => Promise<void>;
  modal: Modal;
  receptionLoading: boolean;
  receptionReady: boolean;
  registerPatientAndContinue: () => Promise<void>;
  savePatientEdit: () => Promise<void>;
  setBookingStep: React.Dispatch<React.SetStateAction<number>>;
  setModal: React.Dispatch<React.SetStateAction<Modal>>;
}) {
  return (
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
        disabled={bookingActionDisabled(receptionReady, receptionLoading, bookingSaving, modal === "booking" && !hasAvailableTime)}
        onClick={() => {
          if (modal === "booking") void confirmBooking();
          else if (modal === "edit-patient") void savePatientEdit();
          else void registerPatientAndContinue();
        }}
      >
        {bookingActionLabel(bookingSaving, modal, bookingStep, bookingAppointmentId)}
      </Button>
    </div>
  );
}

function QueueDateField({
  visible, value, onChange,
}: { visible: boolean; value: string; onChange: (date: string) => void }) {
  if (!visible) return null;
  return (
    <input type="date" aria-label="Appointment date" title="Clear the date to see all visits" value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

function PatientRecordsHeading({
  historyPatient,
  registerPatient,
  isDoctor,
  navigate,
  queueDate,
  setQueueDate,
  startBooking,
}: {
  historyPatient: Patient | null;
  registerPatient?: () => void;
  isDoctor: boolean;
  navigate: (next: string) => void;
  queueDate: string;
  setQueueDate: (date: string) => void;
  startBooking: (patient: Patient) => void;
}) {
  if (historyPatient) {
    return (
      <SectionTitle title={"Appointment history · " + historyPatient.name}>
        <div className="table-heading-actions">
          <Button secondary onClick={() => navigate(workspaceHome.Reception)}>Back to Reception</Button>
          <Button secondary icon="plus" onClick={() => startBooking(historyPatient)}>Book appointment</Button>
        </div>
      </SectionTitle>
    );
  }
  if (registerPatient) {
    return (
      <SectionTitle title="Patients">
        <Button icon="plus" onClick={registerPatient}>Register patient</Button>
      </SectionTitle>
    );
  }
  return (
    <SectionTitle title="Appointments">
      <div className="table-heading-actions">
        <QueueDateField visible={isDoctor} value={queueDate} onChange={setQueueDate} />
      </div>
    </SectionTitle>
  );
}

function patientSearchLabels(isDirectory: boolean, isDoctor: boolean) {
  if (isDoctor) return { "aria-label": "Search patients", placeholder: "Patient name, phone or ID" };
  if (isDirectory) return { "aria-label": "Search patients", placeholder: "Name or phone" };
  return { "aria-label": "Search appointments", placeholder: "Patient or doctor" };
}

function appointmentFilters(isDoctor: boolean) {
  if (isDoctor) return ["All appointments", "Waiting", "Completed"];
  return ["All appointments", "Waiting", "Booked", "Completed", "Cancelled"];
}

function PatientRecordsToolbar({
  doctorQueue,
  filter,
  isDirectory,
  isDoctor,
  isReception,
  patientCount,
  receptionRows,
  search,
  setFilter,
  setSearch,
}: {
  doctorQueue: ReceptionRow[];
  filter: string;
  isDirectory: boolean;
  isDoctor: boolean;
  isReception: boolean;
  patientCount: number;
  receptionRows: ReceptionRow[];
  search: string;
  setFilter: React.Dispatch<React.SetStateAction<string>>;
  setSearch: React.Dispatch<React.SetStateAction<string>>;
}) {
  const appointmentCount = isReception ? receptionRows.length : doctorQueue.length;
  return (
    <div className="table-toolbar">
      {isDirectory ? (
        <span className="directory-count">{patientCount} registered</span>
      ) : (
        <div className="table-tabs" role="group" aria-label="Appointment status">
          {appointmentFilters(isDoctor).map((t) => (
            <button
              key={t}
              className={filter === t ? "selected" : ""}
              aria-pressed={filter === t}
              onClick={() => setFilter(t)}
            >
                {t === "All appointments" ? <>All<span>{appointmentCount}</span></> : t}
            </button>
          ))}
        </div>
      )}
      <div className="search-field">
        <Icon name="search" size={16} />
        <input
          {...patientSearchLabels(isDirectory, isDoctor)}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>
    </div>
  );
}

function patientRecordsMessage(loading: boolean, error: string, patients: boolean) {
  if (loading) return "Searching clinic records…";
  if (error) return "Clinic records unavailable";
  return patients ? "No patients found" : "No appointments found";
}

function EmptyPatientRecords({
  filteredPatients,
  patientSearchLoading,
  receptionError,
  patients,
}: {
  filteredPatients: ReceptionRow[];
  patientSearchLoading: boolean;
  receptionError: string;
  patients: boolean;
}) {
  return (
    <>
      {!filteredPatients.length && (
        <div className="empty-state">
          <Icon name="search" />
          <h4>
            {patientRecordsMessage(patientSearchLoading, receptionError, patients)}
          </h4>
        </div>
      )}
    </>
  );
}

function DoctorPickerPlaceholder({ doctor, loading }: { doctor?: ApiDoctor; loading: boolean }) {
  if (doctor) return null;
  return <option value="">{loading ? "Loading doctors…" : "No doctors"}</option>;
}

function ConsultingDoctorPicker({
  actionBusy,
  changeDoctor,
  consultingDoctor,
  doctorId,
  isDoctor,
  receptionDoctors,
  receptionLoading,
}: {
  actionBusy: boolean;
  changeDoctor: (next: string) => void;
  consultingDoctor: ApiDoctor | undefined;
  doctorId: string;
  isDoctor: boolean;
  receptionDoctors: ApiDoctor[];
  receptionLoading: boolean;
}) {
  return (
    <>
      {isDoctor && (
        <div className="role-selector">
          <select
            aria-label="Consulting doctor"
            value={consultingDoctor ? doctorId : ""}
            disabled={actionBusy || !consultingDoctor}
            onChange={(event) => changeDoctor(event.target.value)}
          >
            <DoctorPickerPlaceholder doctor={consultingDoctor} loading={receptionLoading} />
            {receptionDoctors.map((doctor) => (
              <option key={doctor.id} value={doctor.id}>
                {doctor.name}
              </option>
            ))}
          </select>
          <Icon name="down" size={14} />
        </div>
      )}
    </>
  );
}

function PrescriptionNotes({ label, text }: { label: string; text: string | undefined }) {
  if (!text) return null;
  return <div className="rx-notes"><strong>{label}</strong><p>{text}</p></div>;
}

function showDispensingAction(isPharmacy: boolean, status: Prescription["status"]) {
  return isPharmacy && status === "approved";
}

function DispensingAction({
  availableToPharmacy, status, canDispense, busy, onConfirm,
}: {
  availableToPharmacy: boolean;
  status: Prescription["status"];
  canDispense: boolean;
  busy: boolean;
  onConfirm: () => void;
}) {
  if (!showDispensingAction(availableToPharmacy, status)) return null;
  const blocked = busy || !canDispense;
  const warning = canDispense ? null : <span>Check stock and substitution approvals.</span>;
  return (
    <div className="card-actions">
      {warning}
      <Button icon="check" disabled={blocked} onClick={onConfirm}>Confirm dispensing</Button>
    </div>
  );
}

type SelectedPrescriptionProps = {
  actionBusy: boolean;
  activeRx: Prescription | undefined;
  canDispense: boolean;
  dispenseLines: DispenseLine[];
  isPharmacy: boolean;
  openDispense: (prescription: Prescription, items: DispenseLine[]) => void;
  requestSubstitute: (prescriptionId: string, itemId: string, medicineId: string) => void;
  requiredStock: Map<string, number>;
  selected: ReceptionRow | undefined;
  selectedSubstitutions: Substitution[];
  store: Workflow;
};

function SelectedPrescription({
  actionBusy,
  activeRx,
  canDispense,
  dispenseLines,
  isPharmacy,
  openDispense,
  requestSubstitute,
  requiredStock,
  selected,
  selectedSubstitutions,
  store,
}: SelectedPrescriptionProps) {
  return (
    <>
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
          {activeRx.items.map((item) => (
            <PrescriptionMedicineRow
              key={item.id}
              item={item}
              medicines={store.medicines}
              line={dispenseLines.find((entry) => entry.id === item.id)!}
              requiredStock={requiredStock}
              decision={selectedSubstitutions.find((request) => request.itemId === item.id)}
              prescriptionStatus={activeRx.status}
              isPharmacy={isPharmacy}
              actionBusy={actionBusy}
              onRequest={(medicineId) => requestSubstitute(activeRx.id, item.id, medicineId)}
            />
          ))}
          <PrescriptionNotes label="Advice" text={activeRx.advice} />
          <PrescriptionNotes label="Recommended tests" text={activeRx.tests} />
          <DispensingAction
            availableToPharmacy={isPharmacy}
            status={activeRx.status}
            canDispense={canDispense}
            busy={actionBusy}
            onConfirm={() => openDispense(activeRx, dispenseLines)}
          />
        </div>
      )}
    </>
  );
}

function WorkspaceLoadError({
  receptionError,
  reloadReceptionData,
}: {
  receptionError: string;
  reloadReceptionData: () => Promise<void>;
}) {
  return (
    <>
      {receptionError && (
        <div className="inline-message error" role="alert">
          <Icon name="help" size={16} />
          <span>Clinic API unavailable. {receptionError}</span>
          <button className="text-button" onClick={() => void reloadReceptionData()}>
            Retry
          </button>
        </div>
      )}
    </>
  );
}

function WorkspaceLoading({
  receptionLoading,
}: {
  receptionLoading: boolean;
}) {
  return (
    <>
      {receptionLoading && (
        <div className="inline-message" role="status">
          Loading clinic records…
        </div>
      )}
    </>
  );
}

function WorkspaceActionError({
  confirmation,
  formError,
  modal,
}: {
  confirmation: Confirmation | null;
  formError: string;
  modal: Modal;
}) {
  return (
    <>
      {formError && !modal && !confirmation && (
        <div className="inline-message error" role="alert">
          {formError}
        </div>
      )}
    </>
  );
}

function CommandReplyOutsidePanel({
  reply,
  showVoice,
  voice,
}: {
  reply: string;
  showVoice: boolean;
  voice: VoiceState;
}) {
  return (
    <>
      {!showVoice && reply && (
        <div
          className={voice === "Error" ? "inline-message error" : "inline-message"}
          role="status"
        >
          {reply}
        </div>
      )}
    </>
  );
}
