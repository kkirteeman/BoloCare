import { useEffect, useRef, useState } from "react";
import { Icon } from "./icons";
import {
  blankItem,
  initialStore,
  rahul,
  type Patient,
  type Prescription,
  type Role,
  type RxItem,
  type Store,
} from "./data";
import {
  createAppointment,
  getClinicDate,
  listAppointments,
  listDoctors,
  listPatients,
  loadStore,
  registerPatient,
  saveStore,
  type ApiAppointment,
  type ApiDoctor,
  type ApiPatient,
} from "./api";

type VoiceState =
  | "Ready"
  | "Listening"
  | "Transcribing"
  | "Processing"
  | "Needs clarification"
  | "Confirmation required"
  | "Successful action"
  | "Error";
type Modal = "register" | "booking" | "invoice" | "help" | "notifications" | "stock" | null;
const roles: Role[] = ["Reception", "Doctor", "Pharmacy", "Pharmacy Only"];
type ReceptionRow = Patient & {
  patientId: string;
  displayId: string;
  appointmentDate?: string;
};
function isReceptionRow(patient: Patient | ReceptionRow): patient is ReceptionRow {
  return "patientId" in patient;
}
function patientDisplayId(id: string): string {
  const suffix = id.replace(/[^a-z\d]/gi, "").slice(-6).toUpperCase();
  return `BC-${suffix}`;
}
function preferredSession(doctor?: ApiDoctor) {
  return (
    doctor?.availableSessions.find((session) => session.code === "afternoon" && session.available) ||
    doctor?.availableSessions.find((session) => session.available) ||
    doctor?.availableSessions[0]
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
  const [store, setStore] = useState<Store>(initialStore);
  const [sync, setSync] = useState("Connecting");
  const [ready, setReady] = useState(false);
  const [modal, setModal] = useState<Modal>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("All appointments");
  const [text, setText] = useState("");
  const [voice, setVoice] = useState<VoiceState>("Ready");
  const [muted, setMuted] = useState(false);
  const [language, setLanguage] = useState("English");
  const [reply, setReply] = useState("");
  const [toast, setToast] = useState("");
  const [selected, setSelected] = useState<Patient | null>(null);
  const [booking, setBooking] = useState<Patient>({ ...rahul, name: "", phone: "", age: 0 });
  const [bookingStep, setBookingStep] = useState(0);
  const [formError, setFormError] = useState("");
  const [receptionPatients, setReceptionPatients] = useState<ApiPatient[]>([]);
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
  const [advice, setAdvice] = useState("");
  const [tests, setTests] = useState("");
  const [stockName, setStockName] = useState("Crocin 500");
  const [stockQty, setStockQty] = useState(100);
  const [confirmation, setConfirmation] = useState<"approve" | "dispense" | null>(null);
  const [approvalFilter, setApprovalFilter] = useState(false);
  const recognition = useRef<any>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const changed = useRef(false);
  useEffect(() => {
    let active = true;
    Promise.all([listPatients(), listDoctors(), listAppointments()])
      .then(([patients, doctors, appointments]) => {
        if (!active) return;
        setReceptionPatients(patients);
        setReceptionDoctors(doctors);
        setReceptionAppointments(appointments);
        setReceptionError("");
        const defaultDoctor = doctors.find((doctor) => doctor.id === "doctor-sharma") || doctors[0];
        if (defaultDoctor) {
          setBookingDoctorId(defaultDoctor.id);
          const defaultSession = preferredSession(defaultDoctor);
          if (defaultSession) setBooking((current) => ({ ...current, doctor: defaultDoctor.name, session: defaultSession.label }));
        }
      })
      .catch((error: unknown) => {
        if (active) setReceptionError(errorMessage(error));
      })
      .finally(() => {
        if (active) {
          setReceptionLoading(false);
          setReceptionReady(true);
        }
      });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    let active = true;
    loadStore()
      .then((data) => {
        if (active) {
          if (data) setStore(data);
          setSync("Connected");
        }
      })
      .catch(() => {
        if (active) {
          const cached = localStorage.getItem("bolocare-demo");
          if (cached) {
            try {
              setStore(JSON.parse(cached));
            } catch {
              /* Ignore an invalid local demo cache. */
            }
          }
          setSync("Local demo");
        }
      })
      .finally(() => {
        if (active) setReady(true);
      });
    return () => {
      active = false;
      recognition.current?.abort();
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);
  useEffect(() => {
    if (!ready || !changed.current) return;
    localStorage.setItem("bolocare-demo", JSON.stringify(store));
    const timeout = setTimeout(() => {
      setSync("Saving");
      saveStore(store)
        .then(() => setSync("Connected"))
        .catch(() => setSync("Local demo"));
    }, 500);
    return () => clearTimeout(timeout);
  }, [store, ready]);
  useEffect(() => {
    if (toast) {
      const t = setTimeout(() => setToast(""), 4500);
      return () => clearTimeout(t);
    }
  }, [toast]);
  useEffect(() => {
    if (!receptionReady || role !== "Reception" || tab !== "Patients") return;
    let active = true;
    const timeout = setTimeout(() => {
      setPatientSearchLoading(true);
      listPatients(search)
        .then((patients) => {
          if (active) {
            setReceptionPatients(patients);
            setReceptionError("");
          }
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
  }, [search, tab, role, receptionReady]);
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
      if (event.key === "Escape") {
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
  }, [modal, confirmation]);
  function update(updater: (s: Store) => Store) {
    changed.current = true;
    setStore(updater);
  }
  async function reloadReceptionData() {
    setReceptionLoading(true);
    try {
      const [patients, doctors, appointments] = await Promise.all([
        listPatients(),
        listDoctors(),
        listAppointments(),
      ]);
      setReceptionPatients(patients);
      setReceptionDoctors(doctors);
      setReceptionAppointments(appointments);
      setReceptionError("");
      const defaultDoctor = doctors.find((doctor) => doctor.id === "doctor-sharma") || doctors[0];
      if (defaultDoctor) {
        setBookingDoctorId(defaultDoctor.id);
        const defaultSession = preferredSession(defaultDoctor);
        setBooking((current) => ({
          ...current,
          doctor: defaultDoctor.name,
          session: defaultSession?.label || "",
        }));
      }
    } catch (error) {
      setReceptionError(errorMessage(error));
    } finally {
      setReceptionLoading(false);
      setReceptionReady(true);
    }
  }
  function switchRole(next: Role) {
    recognition.current?.abort();
    if (timer.current) clearTimeout(timer.current);
    setRole(next);
    setTab("Overview");
    setSearch("");
    setFilter("All appointments");
    setSelected(null);
    setReply("");
    setText("");
    setVoice("Ready");
    setApprovalFilter(false);
    setConfirmation(null);
  }
  function navigate(next: string) {
    setTab(next);
    setSearch("");
    setSelected(null);
    setApprovalFilter(false);
    if (next === "Patients" || next === "Appointments") setFilter("All appointments");
  }
  const isReception = role === "Reception";
  const isDoctor = role === "Doctor";
  const isPharmacy = role === "Pharmacy" || role === "Pharmacy Only";
  const rahulPatient = store.patients.find((p) => p.name === "Rahul Verma");
  const pendingRx = store.prescriptions.filter((p) => p.status === "Approved");
  const substitutions = store.prescriptions.filter((p) => p.substitution === "pending");
  const activeRx = selected
    ? store.prescriptions.find((p) => p.patientId === selected.id)
    : undefined;
  const booked = !!rahulPatient;
  const prescribed = store.prescriptions.some((p) => p.patientId === rahulPatient?.id);
  const dispensed = store.prescriptions.some(
    (p) => p.patientId === rahulPatient?.id && p.status === "Dispensed",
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
  const defaultBookingDoctor =
    receptionDoctors.find((doctor) => doctor.id === bookingDoctorId) ||
    receptionDoctors.find((doctor) => doctor.id === "doctor-sharma") ||
    receptionDoctors[0];
  const selectedBookingDoctor = receptionDoctors.find((doctor) => doctor.id === bookingDoctorId);
  function startBooking(patient?: Patient, patientId?: string) {
    const selectedDoctor =
        (patient && receptionDoctors.find((doctor) => doctor.name === patient.doctor)) ||
        defaultBookingDoctor;
    const availableSession = preferredSession(selectedDoctor);
    setBooking(
      patient
        ? { ...patient, id: patientId || patient.id }
        : {
            ...rahul,
            id: "",
            name: "",
            phone: "",
            age: 0,
            doctor: selectedDoctor?.name || "",
            session: availableSession?.label || "",
            status: "Registered",
          },
    );
    setBookingPatientId(patientId || patient?.id || "");
    if (selectedDoctor) setBookingDoctorId(selectedDoctor.id);
    setBookingStep(0);
    setFormError("");
    setModal("booking");
  }
  async function registerPatientAndContinue() {
    if (
      !booking.name.trim() ||
      !/^\d{10}$/.test(booking.phone) ||
      booking.age < 1 ||
      booking.age > 120
    ) {
      setFormError("Enter a full name, a 10-digit phone number, and an age between 1 and 120.");
      return;
    }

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
        setFormError("This phone is already registered. Verify the retrieved patient details, then continue.");
        return;
      }

      setBooking((current) => ({
        ...current,
        id: patient.id,
        name: patient.name,
        phone: patient.phone,
        age: patient.age,
        sex: patient.sex,
      }));
      setBookingPatientId(patient.id);
      setToast(result.created ? "Patient registered successfully" : "Existing patient record verified");
      setModal("booking");
      setBookingStep(0);
    } catch (error) {
      setFormError(errorMessage(error));
    } finally {
      setBookingSaving(false);
    }
  }
  function openConsultation(patient: Patient) {
    setSelected(patient);
    setTab("Consultation");
    setConfirmation(null);
    const existing = store.prescriptions.find((p) => p.patientId === patient.id);
    setRx(existing?.items.map((i) => ({ ...i })) || [{ ...blankItem }]);
    setAdvice(existing?.advice || "");
    setTests(existing?.tests || "");
  }
  function processInput(value = text) {
    if (!value.trim()) return;
    setText(value);
    setVoice("Processing");
    setReply("");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      if (isReception) {
        if (/rahul|book|appointment|register/i.test(value)) {
          if (!/rahul/i.test(value)) {
            setVoice("Needs clarification");
            setReply(
              "What is the patient’s full name? Try the Rahul Verma demo below, or use Register patient to enter any patient.",
            );
            return;
          }
          listPatients()
            .then((patients) => {
              const patient = patients.find((item) =>
                value.toLowerCase().includes(item.name.toLowerCase()),
              );
              if (!patient) {
                setVoice("Needs clarification");
                setReply("I couldn’t find that patient in the clinic records. Search the patient directory first.");
                return;
              }
              const doctor = value.toLowerCase().includes("dr. reddy")
                ? receptionDoctors.find((item) => item.name === "Dr. Reddy")
                : value.toLowerCase().includes("dr. iyer")
                  ? receptionDoctors.find((item) => item.name === "Dr. Iyer")
                  : receptionDoctors.find((item) => item.id === "doctor-sharma");
              if (doctor) setBookingDoctorId(doctor.id);
              const sessionDoctor = doctor || defaultBookingDoctor;
              setBookingPatientId(patient.id);
              setBooking({
                ...patient,
                doctor: sessionDoctor?.name || "",
                session:
                  preferredSession(sessionDoctor)?.label || "",
                status: "Registered",
              });
              setBookingStep(0);
              setFormError("");
              setModal("booking");
              setVoice("Confirmation required");
              setReply(
                `I found ${patient.name} in the clinic records. Verify the patient, doctor, and session before confirming.`,
              );
            })
            .catch((error: unknown) => {
              setVoice("Error");
              setReply(`Could not search clinic records: ${errorMessage(error)}`);
            });
        } else {
          setVoice("Needs clarification");
          setReply(
            "I can help with the Rahul Verma demo booking. For other patients, use Register patient or Book appointment.",
          );
        }
      } else if (isDoctor) {
        if (!selected) {
          setVoice("Needs clarification");
          setReply("Please select a patient from the queue before creating a prescription.");
          return;
        }
        const match = store.medicines.find((m) =>
          value.toLowerCase().includes(m.name.toLowerCase()),
        );
        if (!match) {
          setVoice("Needs clarification");
          setReply(
            "Which medicine did you mean? Use the exact inventory name: Crocin 500, Calpol 500, Cetzine, or Zosert 50. No medicine has been added.",
          );
          return;
        }
        const dosage = value.match(/(one|two|1|2)\s+tablets?/i)?.[1];
        const frequency = /twice|two times/i.test(value)
          ? "Twice daily"
          : /once|one time/i.test(value)
            ? "Once daily"
            : "";
        const duration = value.match(/for\s+(\d+|five|three|seven|ten)\s+days/i)?.[1];
        const days =
          ({ five: 5, three: 3, seven: 7, ten: 10 } as Record<string, number>)[duration || ""] ||
          Number(duration) ||
          0;
        const count = dosage === "two" || dosage === "2" ? 2 : dosage ? 1 : 0;
        setRx([
          {
            medicine: match.name,
            dosage: count ? `${count} tablet${count > 1 ? "s" : ""}` : "",
            frequency,
            duration: days ? `${days} days` : "",
            food: /after food/i.test(value)
              ? "After food"
              : /before food/i.test(value)
                ? "Before food"
                : "",
            quantity:
              count && days && frequency ? count * days * (frequency === "Twice daily" ? 2 : 1) : 1,
          },
        ]);
        setTests(/blood test/i.test(value) ? "Blood test" : "");
        setAdvice("");
        setReply(
          "The supported dictation fields are ready to review. Please check all values and manually add any other advice or treatments; only your explicit approval sends this to pharmacy.",
        );
        setVoice("Confirmation required");
      } else {
        const match = store.medicines.find((m) =>
          value.toLowerCase().includes(m.name.toLowerCase()),
        );
        if (match) {
          setSearch(match.name);
          setTab("Inventory");
          setReply(
            `${match.name}: ${match.qty} tablets available. ${match.qty === 0 ? "Out of stock. Request supply or review matching alternatives with doctor approval." : "Open stock details to manage inventory."}`,
          );
          setVoice("Ready");
        } else {
          setVoice("Needs clarification");
          setReply(
            "Which medicine should I look up? Please use the full medicine name, including its strength.",
          );
        }
      }
    }, 750);
  }
  function toggleMicrophone() {
    if (muted) {
      setToast("Unmute your microphone to start dictation.");
      return;
    }
    if (voice === "Listening" || voice === "Transcribing") {
      recognition.current?.stop();
      setVoice("Ready");
      return;
    }
    const SpeechRecognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setVoice("Error");
      setReply(
        "Direct microphone dictation is not supported in this browser. Click the text field and use Wispr Flow, or type your request.",
      );
      return;
    }
    const rec = new SpeechRecognition();
    recognition.current = rec;
    rec.lang = language === "हिन्दी" ? "hi-IN" : language === "मराठी" ? "mr-IN" : "en-IN";
    rec.interimResults = true;
    rec.onstart = () => {
      setVoice("Listening");
      setReply("");
    };
    rec.onresult = (event: any) => {
      const transcript = Array.from(event.results as any)
        .map((r: any) => r[0].transcript)
        .join(" ");
      setText(transcript);
      setVoice("Transcribing");
    };
    rec.onend = () => setVoice((v) => (v === "Listening" || v === "Transcribing" ? "Ready" : v));
    rec.onerror = (event: any) => {
      setVoice("Error");
      setReply(
        event.error === "not-allowed"
          ? "Microphone permission denied. Allow microphone access in your browser settings, or use text dictation."
          : event.error === "no-speech"
            ? "No clear speech detected. Move closer to the microphone and try again in a quieter place."
            : "Speech recognition failed. Check your connection and retry, or type your request.",
      );
    };
    try {
      rec.start();
    } catch {
      setVoice("Error");
      setReply("The microphone could not start. Please retry or use the text field.");
    }
  }
  async function confirmBooking() {
    if (bookingStep === 0) {
      if (
        !booking.name.trim() ||
        !/^\d{10}$/.test(booking.phone) ||
        booking.age < 1 ||
        booking.age > 120
      ) {
        setFormError("Enter a full name, a 10-digit phone number, and an age between 1 and 120.");
        return;
      }
      setBookingSaving(true);
      setFormError("");
      try {
        const matches = await listPatients(booking.phone);
        const existing = matches.find((patient) => patient.phone === booking.phone);
        if (
          existing &&
          (existing.name.toLowerCase() !== booking.name.trim().toLowerCase() ||
            existing.age !== booking.age ||
            existing.sex !== booking.sex)
        ) {
          setReceptionPatients((current) => [
            existing,
            ...current.filter((patient) => patient.id !== existing.id),
          ]);
          setBooking((current) => ({
            ...current,
            id: existing.id,
            name: existing.name,
            phone: existing.phone,
            age: existing.age,
            sex: existing.sex,
          }));
          setBookingPatientId(existing.id);
          setFormError(
            "This phone belongs to an existing patient. Verify the retrieved details before continuing.",
          );
          return;
        }
        if (existing) setBookingPatientId(existing.id);
        setBookingStep(1);
      } catch (error) {
        setFormError(errorMessage(error));
      } finally {
        setBookingSaving(false);
      }
      return;
    }

    if (!bookingDoctorId || !booking.session) {
      setFormError("Choose an available doctor and OPD session.");
      return;
    }
    setBookingSaving(true);
    setFormError("");
    try {
      const patientResult = await registerPatient({
        name: booking.name.trim(),
        phone: booking.phone,
        age: booking.age,
        sex: booking.sex,
      });
      const patient = patientResult.patient;
      if (
        !patientResult.created &&
        (patient.name.toLowerCase() !== booking.name.trim().toLowerCase() ||
          patient.age !== booking.age ||
          patient.sex !== booking.sex)
      ) {
        setBookingPatientId(patient.id);
        setBooking((current) => ({
          ...current,
          id: patient.id,
          name: patient.name,
          phone: patient.phone,
          age: patient.age,
          sex: patient.sex,
        }));
        setBookingStep(0);
        setFormError(
          "The phone belongs to a different patient record. Verify those details before booking.",
        );
        return;
      }
      const { appointment } = await createAppointment({
        patientId: patient.id || bookingPatientId,
        doctorId: bookingDoctorId,
        date: getClinicDate(),
        session: booking.session,
      });
      setReceptionPatients((current) => [
        patient,
        ...current.filter((item) => item.id !== patient.id && item.phone !== patient.phone),
      ]);
      setReceptionAppointments((current) => [
        appointment,
        ...current.filter((item) => item.id !== appointment.id),
      ]);
      setReceptionError("");
      setBookingPatientId(patient.id);
      setBooking((current) => ({
        ...current,
        id: patient.id,
        name: patient.name,
        phone: patient.phone,
        age: patient.age,
        sex: patient.sex,
        doctor: appointment.doctor.name,
        session: appointment.session,
      }));
      setVoice("Successful action");
      setReply("Appointment confirmed. The patient is now in the doctor’s queue.");
      setModal("invoice");
      setToast("Appointment booked successfully");
    } catch (error) {
      setFormError(errorMessage(error));
    } finally {
      setBookingSaving(false);
    }
  }
  function approveRx() {
    if (!selected) return;
    if (
      !rx.length ||
      rx.some(
        (i) =>
          !store.medicines.some((m) => m.name === i.medicine) ||
          !i.dosage.trim() ||
          !i.frequency.trim() ||
          !i.duration.trim() ||
          !Number.isInteger(i.quantity) ||
          i.quantity < 1,
      )
    ) {
      setConfirmation(null);
      setToast(
        "Complete medicine, dosage, frequency, duration and a whole-number quantity before approving.",
      );
      return;
    }
    const prescription: Prescription = {
      patientId: selected.id,
      items: rx,
      advice,
      tests,
      status: "Approved",
    };
    update((s) => ({
      ...s,
      prescriptions: [...s.prescriptions.filter((p) => p.patientId !== selected.id), prescription],
      patients: s.patients.map((p) =>
        p.id === selected.id ? { ...p, status: "Prescription ready" } : p,
      ),
    }));
    setConfirmation(null);
    setVoice("Successful action");
    setToast("Prescription approved and sent to pharmacy");
  }
  function requestSubstitution(prescription: Prescription) {
    update((s) => ({
      ...s,
      prescriptions: s.prescriptions.map((p) =>
        p.patientId === prescription.patientId ? { ...p, substitution: "pending" } : p,
      ),
    }));
    setToast("Substitution request sent to the doctor");
  }
  function dispense() {
    if (!selected || !activeRx || activeRx.status !== "Approved") return;
    const items = activeRx.items.map((i) => ({
      ...i,
      medicine:
        i.medicine === "Crocin 500" && activeRx.substitution === "approved"
          ? "Calpol 500"
          : i.medicine,
    }));
    const required = new Map<string, number>();
    items.forEach((i) => required.set(i.medicine, (required.get(i.medicine) || 0) + i.quantity));
    if (
      [...required].some(
        ([name, qty]) => (store.medicines.find((m) => m.name === name)?.qty || 0) < qty,
      )
    ) {
      setToast("Insufficient stock. Obtain an approved alternative or receive more stock.");
      setConfirmation(null);
      return;
    }
    update((s) => ({
      ...s,
      medicines: s.medicines.map((m) => ({ ...m, qty: m.qty - (required.get(m.name) || 0) })),
      prescriptions: s.prescriptions.map((p) =>
        p.patientId === selected.id ? { ...p, status: "Dispensed" } : p,
      ),
      patients: s.patients.map((p) => (p.id === selected.id ? { ...p, status: "Completed" } : p)),
    }));
    setConfirmation(null);
    setToast("Dispensing confirmed. Inventory updated.");
    setVoice("Successful action");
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
          value: receptionPatients.length,
          icon: "users",
          color: "blue",
          note: "Clinic patient records",
        },
        {
          label: "Upcoming appointments",
          value: receptionAppointments.filter(
            (appointment) =>
              appointment.status === "confirmed" || appointment.status === "scheduled",
          ).length,
          icon: "clock",
          color: "purple",
          note: "Next OPD at 1:00 PM",
        },
        {
          label: "Patients waiting",
          value: receptionAppointments.filter((appointment) => appointment.status === "waiting")
            .length,
          icon: "heart",
          color: "orange",
          note: "Across 2 doctors",
        },
      ]
    : isDoctor
      ? [
          {
            label: "Today’s patient queue",
            value: store.patients.length,
            icon: "users",
            color: "teal",
            note: "Your care, connected",
          },
          {
            label: "Upcoming consultations",
            value: store.patients.filter((p) => p.status === "Confirmed").length,
            icon: "calendar",
            color: "blue",
            note: "Afternoon OPD · 1 PM–6 PM",
          },
          {
            label: "Prescriptions approved",
            value: store.prescriptions.length,
            icon: "file",
            color: "purple",
            note: "Sent securely to pharmacy",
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
            value: store.medicines.filter((m) => m.qty > 0 && m.qty <= 30).length,
            icon: "box",
            color: "orange",
            note: "Reorder at 30 tablets",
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
            note: `${store.supplies.filter((s) => s.status === "Pending").length} pending supply requests`,
          },
        ];
  const receptionRows: ReceptionRow[] =
    tab === "Patients"
      ? receptionPatients.map(receptionPatient)
      : receptionAppointments.map(receptionAppointment);
  const filteredPatients = (isReception ? receptionRows : store.patients).filter(
    (p) =>
      (p.name + p.phone + p.doctor).toLowerCase().includes(search.toLowerCase()) &&
      (filter === "All appointments" || p.status === filter),
  );
  const filteredMeds = store.medicines.filter((m) =>
    (m.name + m.salt + m.strength).toLowerCase().includes(search.toLowerCase()),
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
    ? "Book an appointment for Rahul Verma with Dr. Sharma"
    : isDoctor
      ? "Prescribe Crocin 500, one tablet twice daily after food for five days. Recommend a blood test."
      : "Check availability of Crocin 500";
  const showInventory = isPharmacy && (tab === "Overview" || tab === "Inventory");
  const showPatients =
    (isReception && (tab === "Overview" || tab === "Appointments" || tab === "Patients")) ||
    (isDoctor && (tab === "Overview" || tab === "Patient queue"));
  const showPrescriptions =
    (isPharmacy && tab === "Prescriptions") || (isDoctor && tab === "Prescriptions");
  const duplicate = receptionPatients.find((patient) => patient.phone === booking.phone);
  const duplicateNeedsReview =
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
          onClick={(e) => {
            e.preventDefault();
            navigate("Overview");
          }}
        >
          <span className="brand-mark">
            <span />
            <span />
            <span />
            <span />
            <span />
          </span>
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
              {isDoctor ? "Dr. Amit Sharma" : isPharmacy ? "Rohan Desai" : "Neha Kulkarni"}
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
            <div className="role-selector">
              <Icon name={isDoctor ? "heart" : isPharmacy ? "pill" : "users"} size={16} />
              <select
                aria-label="Current role"
                value={role}
                onChange={(e) => switchRole(e.target.value as Role)}
              >
                {roles.map((r) => (
                  <option key={r}>{r}</option>
                ))}
              </select>
              <Icon name="down" size={13} />
            </div>
            <div className="header-divider" />
            <div className="language-selector">
              <Icon name="globe" size={16} />
              <select
                aria-label="Dictation language"
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
              >
                <option>English</option>
                <option>हिन्दी</option>
                <option>मराठी</option>
              </select>
            </div>
            <button
              title={muted ? "Unmute microphone" : "Mute microphone"}
              className={`mic-status ${muted ? "is-muted" : ""}`}
              onClick={() => {
                setMuted(!muted);
                if (!muted) {
                  recognition.current?.abort();
                  setVoice("Ready");
                }
              }}
            >
              <Icon name={muted ? "mute" : "mic"} size={15} />
              <span>{muted ? "Mic muted" : "Mic on"}</span>
            </button>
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
                    ? "Welcome, Dr. Sharma. A clear view of your patients and their care."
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
                })}
              </span>
            </div>
          </div>
          {isReception && receptionError && (
            <div className="inline-message error" role="alert">
              <Icon name="help" size={16} />
              <span>
                Clinic API unavailable: {receptionError}. Reception records were not replaced with
                local demo data.
              </span>
              <button className="text-button" onClick={() => void reloadReceptionData()}>
                Retry
              </button>
            </div>
          )}
          {isReception && receptionLoading && (
            <div className="inline-message" role="status">
              Loading clinic patients, appointments, and doctors…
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
            <section className="voice-card">
              <div className="voice-top">
                <div className="assistant-title">
                  <span className="assistant-symbol">
                    <Icon name="spark" size={18} />
                  </span>
                  <div>
                    <h2>Bolo, we’re listening.</h2>
                    <p>Your voice-first care assistant</p>
                  </div>
                </div>
                <Badge
                  tone={voice === "Error" ? "red" : voice === "Listening" ? "green" : "neutral"}
                >
                  {voice === "Ready" ? "Ready to help" : voice}
                </Badge>
              </div>
              <div
                className={`mic-zone ${voice === "Listening" || voice === "Transcribing" ? "listening" : ""}`}
              >
                <div className="mic-orbit orbit-outer" />
                <div className="mic-orbit orbit-inner" />
                <div className="mic-halo" />
                <button
                  className={`main-mic ${muted ? "muted" : ""}`}
                  onClick={toggleMicrophone}
                  aria-label={voice === "Listening" ? "Stop listening" : "Start voice dictation"}
                >
                  <Icon name={muted ? "mute" : "mic"} size={34} />
                </button>
                <span className="orbit-spark spark-one" />
                <span className="orbit-spark spark-two" />
                <span className="orbit-spark spark-three" />
              </div>
              <div className="mic-caption">
                <h3>
                  {voice === "Listening" || voice === "Transcribing"
                    ? "Go ahead, we’re listening…"
                    : voice === "Processing"
                      ? "Making sense of your request…"
                      : "Speak naturally. We’ll handle the rest."}
                </h3>
                <p>
                  {voice === "Listening"
                    ? "Click the microphone again when you’re done"
                    : "Click the mic to start, or type your request below"}
                </p>
              </div>
              <div className="suggestion-label">TRY SAYING</div>
              <button
                className="prompt-chip"
                onClick={() => {
                  setText(demoPrompt);
                }}
              >
                <Icon name="spark" size={14} />
                <span>
                  “
                  {isReception
                    ? "Book Rahul Verma with Dr. Sharma"
                    : isDoctor
                      ? "Prescribe Crocin 500, twice daily for five days"
                      : "Check availability of Crocin 500"}
                  ”
                </span>
                <Icon name="arrow" size={15} />
              </button>
              {reply && (
                <div
                  className={`assistant-reply ${voice === "Error" ? "error" : ""}`}
                  role="status"
                >
                  <Icon name={voice === "Error" ? "help" : "spark"} size={17} />
                  <div>
                    {reply}
                    {voice === "Error" && (
                      <button onClick={toggleMicrophone}>Try microphone again</button>
                    )}
                  </div>
                </div>
              )}
              <form
                className="voice-input"
                onSubmit={(e) => {
                  e.preventDefault();
                  processInput();
                }}
              >
                <textarea
                  aria-label="Voice transcript or typed request"
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder={
                    language === "हिन्दी"
                      ? "यहाँ अपना अनुरोध बोलें या लिखें…"
                      : "Type here, or dictate with Wispr Flow…"
                  }
                  rows={2}
                />
                <div className="input-actions">
                  <span>
                    <Icon name="keyboard" size={14} /> Wispr Flow compatible
                  </span>
                  <button
                    type="submit"
                    aria-label="Process request"
                    disabled={!text.trim() || voice === "Processing"}
                  >
                    <Icon name="arrow" size={18} />
                  </button>
                </div>
              </form>
              <div className="voice-footer">
                <span>
                  <Icon name="shield" size={13} /> You’re always in control. Actions need your
                  confirmation.
                </span>
              </div>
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
                            setBooking({
                              ...rahul,
                              id: "",
                              name: "",
                              phone: "",
                              age: 0,
                              doctor: defaultBookingDoctor?.name || "",
                              session: preferredSession(defaultBookingDoctor)?.label || "",
                            });
                            setBookingPatientId("");
                            if (defaultBookingDoctor) setBookingDoctorId(defaultBookingDoctor.id);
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
                            action: () => {
                              setFormError("");
                              setModal("stock");
                            },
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
              {role === "Pharmacy Only" ? (
                <section className="journey-card standalone-pharmacy">
                  <div className="journey-heading">
                    <span className="tiny-icon">
                      <Icon name="shield" size={16} />
                    </span>
                    <h3>Independent pharmacy mode</h3>
                  </div>
                  <p>
                    Your inventory and dispensing, without clinic appointments or consultation
                    tools.
                  </p>
                  <div className="inline-message">
                    <Icon name="help" size={16} />
                    Always contact the prescribing doctor before dispensing an alternative medicine.
                  </div>
                  <button className="journey-link" onClick={() => navigate("Prescriptions")}>
                    Open dispensing workspace
                    <Icon name="arrow" size={15} />
                  </button>
                </section>
              ) : (
                <section className="journey-card">
                  <div className="journey-heading">
                    <span className="tiny-icon">
                      <Icon name="activity" size={16} />
                    </span>
                    <h3>One patient. Connected care.</h3>
                    <span className="demo-tag">DEMO</span>
                  </div>
                  <p>Follow Rahul’s journey across your clinic.</p>
                  <div className="journey-steps">
                    {[
                      {
                        label: "Reception",
                        done: booked,
                        role: "Reception" as Role,
                        icon: "calendar",
                      },
                      { label: "Doctor", done: prescribed, role: "Doctor" as Role, icon: "heart" },
                      {
                        label: "Pharmacy",
                        done: dispensed,
                        role: "Pharmacy" as Role,
                        icon: "pill",
                      },
                    ].map((step, i) => (
                      <div className="journey-step" key={step.label}>
                        <button
                          className={`${step.done ? "done" : ""} ${role === step.role ? "current" : ""}`}
                          onClick={() => switchRole(step.role)}
                          aria-label={`Switch to ${step.label}`}
                        >
                          <Icon name={step.done ? "check" : step.icon} size={16} />
                        </button>
                        <span>{step.label}</span>
                        {i < 2 && <i className={step.done ? "complete" : ""} />}
                      </div>
                    ))}
                  </div>
                  <button
                    className="journey-link"
                    onClick={() => {
                      if (!booked) {
                        switchRole("Reception");
                        startBooking();
                      } else if (!prescribed && rahulPatient) {
                        switchRole("Doctor");
                        openConsultation(rahulPatient);
                      } else {
                        switchRole("Pharmacy");
                        setTab("Prescriptions");
                        if (rahulPatient) setSelected(rahulPatient);
                      }
                    }}
                  >
                    {!booked
                      ? "Start with Rahul Verma"
                      : !prescribed
                        ? "Continue to consultation"
                        : !dispensed
                          ? "Continue to pharmacy"
                          : "View completed journey"}
                    <Icon name="arrow" size={15} />
                  </button>
                </section>
              )}
            </div>
          </div>

          {tab === "Consultation" && selected && (
            <section className="card detail-card">
              <SectionTitle
                title={`Consultation · ${selected.name}`}
                subtitle={`${selected.id}  ·  ${selected.age} years / ${selected.sex}  ·  ${selected.doctor}  ·  ${selected.session}`}
              >
                <Badge>{activeRx ? activeRx.status : "In consultation"}</Badge>
              </SectionTitle>
              <div className="editor-header">
                <h4>Prescription editor</h4>
                <span>Review every field before approving.</span>
              </div>
              {rx.map((item, index) => (
                <div className="rx-editor" key={index}>
                  {(
                    [
                      { label: "Medicine", field: "medicine" },
                      { label: "Dosage", field: "dosage" },
                      { label: "Frequency", field: "frequency" },
                      { label: "Food instructions", field: "food" },
                      { label: "Duration", field: "duration" },
                      { label: "Qty", field: "quantity" },
                    ] as const
                  ).map(({ label, field }) => (
                    <label key={field}>
                      {label}
                      {field === "medicine" ? (
                        <select
                          value={item.medicine}
                          disabled={!!activeRx}
                          onChange={(e) =>
                            setRx(
                              rx.map((i, n) =>
                                n === index ? { ...i, medicine: e.target.value } : i,
                              ),
                            )
                          }
                        >
                          {store.medicines.map((m) => (
                            <option key={m.name}>{m.name}</option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type={field === "quantity" ? "number" : "text"}
                          min={1}
                          value={item[field]}
                          disabled={!!activeRx}
                          onChange={(e) =>
                            setRx(
                              rx.map((i, n) =>
                                n === index
                                  ? {
                                      ...i,
                                      [field]:
                                        field === "quantity"
                                          ? Number(e.target.value)
                                          : e.target.value,
                                    }
                                  : i,
                              ),
                            )
                          }
                        />
                      )}
                    </label>
                  ))}
                  {!activeRx && (
                    <button
                      className="icon-btn danger"
                      aria-label="Remove medicine"
                      onClick={() => setRx(rx.filter((_, n) => n !== index))}
                    >
                      <Icon name="close" size={16} />
                    </button>
                  )}
                </div>
              ))}
              {!activeRx && (
                <button className="text-button" onClick={() => setRx([...rx, { ...blankItem }])}>
                  <Icon name="plus" size={16} />
                  Add medicine
                </button>
              )}
              <div className="form-grid advice-fields">
                <label>
                  Precautions & advice
                  <textarea
                    value={advice}
                    placeholder="Only advice explicitly dictated by the doctor"
                    disabled={!!activeRx}
                    onChange={(e) => setAdvice(e.target.value)}
                  />
                </label>
                <label>
                  Recommended tests & treatments
                  <textarea
                    value={tests}
                    placeholder="Add tests or treatments explicitly recommended"
                    disabled={!!activeRx}
                    onChange={(e) => setTests(e.target.value)}
                  />
                </label>
              </div>
              <div className="card-actions">
                <span>
                  <Icon name="shield" size={15} />
                  {activeRx
                    ? "Approved prescription is visible to pharmacy."
                    : "Not shared with pharmacy until you approve."}
                </span>
                {!activeRx && (
                  <Button icon="check" onClick={() => setConfirmation("approve")}>
                    Approve prescription
                  </Button>
                )}
              </div>
            </section>
          )}

          {showPatients && (
            <section className="card records-card">
              <SectionTitle
                title={
                  tab === "Patients"
                    ? "Patient directory"
                    : isDoctor
                      ? "Today’s patient queue"
                      : "Today’s appointments"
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
                  <button
                    className="text-button"
                    onClick={() => {
                      if (isDoctor) navigate("Patient queue");
                      else {
                        navigate("Appointments");
                        setFilter("All appointments");
                      }
                    }}
                  >
                    View all <Icon name="arrow" size={14} />
                  </button>
                  <Button
                    secondary
                    icon="plus"
                    onClick={() =>
                      isDoctor
                        ? setToast("Select a patient below to start their consultation.")
                        : startBooking()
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
                        <span>{isReception ? filteredPatients.length : store.patients.length}</span>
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
                                {isReceptionRow(p) ? p.displayId : p.id} <b>·</b> {p.age} yrs, {p.sex}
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
                              : isReceptionRow(p) && p.appointmentDate === getClinicDate()
                                ? "Today"
                                : isReceptionRow(p)
                                  ? p.appointmentDate
                                  : "—"}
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
                          <button
                            className="row-button"
                            aria-label={isDoctor ? `Consult ${p.name}` : `Book ${p.name}`}
                            onClick={() =>
                              isDoctor
                                ? openConsultation(p)
                                : startBooking(p, isReceptionRow(p) ? p.patientId : undefined)
                            }
                          >
                            <Icon name="chevron" size={16} />
                          </button>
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
                  Showing {filteredPatients.length} {isDoctor ? "patients" : "appointments"}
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
                <Button
                  secondary
                  icon="plus"
                  onClick={() => {
                    setFormError("");
                    setModal("stock");
                  }}
                >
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
                          <button
                            className="text-button"
                            onClick={() => {
                              setStockName(m.name);
                              setFormError("");
                              setModal("stock");
                            }}
                          >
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
                title={isDoctor ? "Approved prescriptions" : "Prescription fulfilment"}
                subtitle={
                  role === "Pharmacy Only"
                    ? "Contact the prescribing doctor before dispensing any alternative."
                    : "Only doctor-approved prescriptions appear here."
                }
              />
              <div className="prescription-layout">
                <div className="prescription-list">
                  {store.prescriptions.length ? (
                    store.prescriptions.map((p) => {
                      const patient = store.patients.find((x) => x.id === p.patientId);
                      return (
                        <button
                          className={selected?.id === patient?.id ? "selected-rx" : ""}
                          key={p.patientId}
                          onClick={() => patient && setSelected(patient)}
                        >
                          <Avatar name={patient?.name || ""} small />
                          <span>
                            <strong>{patient?.name}</strong>
                            <small>
                              {patient?.id} · {p.items.length} medicine
                              {p.items.length > 1 ? "s" : ""}
                            </small>
                          </span>
                          <Badge tone={p.status === "Dispensed" ? "neutral" : "green"}>
                            {p.status}
                          </Badge>
                          <Icon name="chevron" size={15} />
                        </button>
                      );
                    })
                  ) : (
                    <div className="empty-state">
                      <Icon name="file" size={28} />
                      <h4>No approved prescriptions yet</h4>
                      <p>Complete Rahul’s consultation in the Doctor workspace to continue.</p>
                      <Button secondary onClick={() => switchRole("Doctor")}>
                        Go to Doctor
                      </Button>
                    </div>
                  )}
                </div>
                {activeRx && selected && (
                  <div className="prescription-details">
                    <div className="rx-patient-heading">
                      <div>
                        <h3>{selected.name}</h3>
                        <p>
                          {selected.age} years · {selected.sex} · {selected.id}
                        </p>
                        <p>
                          {selected.doctor} · {selected.session}
                        </p>
                      </div>
                      <Badge tone={activeRx.status === "Dispensed" ? "neutral" : "green"}>
                        {activeRx.status}
                      </Badge>
                    </div>
                    {activeRx.items.map((i, idx) => {
                      const original = store.medicines.find((m) => m.name === i.medicine);
                      const actual =
                        i.medicine === "Crocin 500" && activeRx.substitution === "approved"
                          ? store.medicines.find((m) => m.name === "Calpol 500")
                          : original;
                      const enough = (actual?.qty || 0) >= i.quantity;
                      const alternative = store.medicines.find(
                        (m) =>
                          m.name !== original?.name &&
                          m.salt === original?.salt &&
                          m.strength === original?.strength &&
                          m.form === original?.form &&
                          m.qty >= i.quantity,
                      );
                      return (
                        <div className="medicine-detail" key={idx}>
                          <div>
                            <strong>{i.medicine}</strong>
                            <Badge
                              tone={enough || activeRx.status === "Dispensed" ? "green" : "red"}
                            >
                              {activeRx.status === "Dispensed"
                                ? "Dispensed"
                                : enough
                                  ? "Available"
                                  : "Insufficient stock"}
                            </Badge>
                          </div>
                          <p>
                            {i.dosage} · {i.frequency} · {i.food} · {i.duration}
                          </p>
                          <small>Quantity to dispense: {i.quantity} tablets</small>
                          {activeRx.substitution === "approved" && i.medicine === "Crocin 500" && (
                            <div className="inline-message success">
                              <Icon name="check" size={16} />
                              Doctor approved: Calpol 500 · Paracetamol · 500 mg · Tablet
                            </div>
                          )}
                          {!enough && activeRx.status !== "Dispensed" && (
                            <div className="substitution-box">
                              <h4>
                                {alternative
                                  ? `Matching alternative: ${alternative.name}`
                                  : "No matching alternative in stock"}
                              </h4>
                              {alternative && (
                                <p>
                                  {alternative.salt} · {alternative.strength} · {alternative.form} ·{" "}
                                  {alternative.qty} tablets
                                </p>
                              )}
                              {role === "Pharmacy Only" ? (
                                <p className="warning-text">
                                  Contact the prescribing doctor before dispensing an alternative.
                                  No automatic substitution is permitted.
                                </p>
                              ) : alternative && i.medicine === "Crocin 500" ? (
                                activeRx.substitution === "pending" ? (
                                  <Badge tone="amber">Awaiting doctor approval</Badge>
                                ) : activeRx.substitution === "rejected" ? (
                                  <div className="inline-message error">
                                    Alternative rejected by doctor. Request original medicine stock.
                                  </div>
                                ) : (
                                  <Button
                                    secondary
                                    onClick={() => requestSubstitution(activeRx)}
                                    icon="shield"
                                  >
                                    Request doctor approval
                                  </Button>
                                )
                              ) : (
                                <p>Request additional stock to fulfil this prescription.</p>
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
                    {isPharmacy && activeRx.status !== "Dispensed" && (
                      <div className="card-actions">
                        <span>Stock changes only after confirmation.</span>
                        <Button icon="check" onClick={() => setConfirmation("dispense")}>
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
                subtitle="A matching ingredient is not an approval. The decision is yours."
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
              {store.prescriptions
                .filter((p) =>
                  approvalFilter
                    ? p.substitution && p.substitution !== "pending"
                    : p.substitution === "pending",
                )
                .map((p) => (
                  <div className="approval-card" key={p.patientId}>
                    <div className="rx-patient-heading">
                      <div>
                        <h3>{store.patients.find((x) => x.id === p.patientId)?.name}</h3>
                        <p>Requested by pharmacy · {p.patientId}</p>
                      </div>
                      <Badge
                        tone={
                          p.substitution === "pending"
                            ? "amber"
                            : p.substitution === "approved"
                              ? "green"
                              : "red"
                        }
                      >
                        {p.substitution}
                      </Badge>
                    </div>
                    <div className="alternative-comparison">
                      <div>
                        <small>ORIGINAL MEDICINE</small>
                        <h4>Crocin 500</h4>
                        <p>Paracetamol · 500 mg · Tablet</p>
                        <Badge tone="red">0 tablets in stock</Badge>
                      </div>
                      <Icon name="arrow" />
                      <div>
                        <small>SUGGESTED ALTERNATIVE</small>
                        <h4>Calpol 500</h4>
                        <p>Paracetamol · 500 mg · Tablet</p>
                        <Badge>
                          {store.medicines.find((m) => m.name === "Calpol 500")?.qty} tablets in
                          stock
                        </Badge>
                      </div>
                    </div>
                    {p.substitution === "pending" && (
                      <div className="card-actions">
                        <span>Decision will be visible to pharmacy.</span>
                        <div className="button-row">
                          <Button
                            secondary
                            onClick={() => {
                              update((s) => ({
                                ...s,
                                prescriptions: s.prescriptions.map((x) =>
                                  x.patientId === p.patientId
                                    ? { ...x, substitution: "rejected" }
                                    : x,
                                ),
                              }));
                              setToast("Substitution rejected. Pharmacy notified.");
                            }}
                          >
                            Reject
                          </Button>
                          <Button
                            icon="check"
                            onClick={() => {
                              update((s) => ({
                                ...s,
                                prescriptions: s.prescriptions.map((x) =>
                                  x.patientId === p.patientId
                                    ? { ...x, substitution: "approved" }
                                    : x,
                                ),
                              }));
                              setToast("Substitution approved. Pharmacy notified.");
                            }}
                          >
                            Approve alternative
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              {!store.prescriptions.some((p) =>
                approvalFilter
                  ? p.substitution && p.substitution !== "pending"
                  : p.substitution === "pending",
              ) && (
                <div className="empty-state">
                  <Icon name="shield" size={30} />
                  <h4>{approvalFilter ? "No decisions yet" : "You’re all caught up"}</h4>
                  <p>Pharmacy substitution requests will appear here.</p>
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
                <Button
                  icon="plus"
                  onClick={() => {
                    setFormError("");
                    setModal("stock");
                  }}
                >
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
                          <td>{s.id}</td>
                          <td>
                            <strong>{s.medicine}</strong>
                          </td>
                          <td>{s.quantity} tablets</td>
                          <td>
                            <Badge tone={s.status === "Pending" ? "amber" : "green"}>
                              {s.status}
                            </Badge>
                          </td>
                          <td>
                            {s.status === "Pending" && (
                              <Button
                                secondary
                                onClick={() => {
                                  if (
                                    !window.confirm(
                                      `Confirm receipt of ${s.quantity} ${s.medicine} tablets? Inventory will increase.`,
                                    )
                                  )
                                    return;
                                  update((prev) => ({
                                    ...prev,
                                    supplies: prev.supplies.map((x) =>
                                      x.id === s.id ? { ...x, status: "Received" } : x,
                                    ),
                                    medicines: prev.medicines.map((m) =>
                                      m.name === s.medicine ? { ...m, qty: m.qty + s.quantity } : m,
                                    ),
                                  }));
                                  setToast("Stock received. Inventory updated.");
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
            <div>
              <span className="footer-brand">BoloCare</span>
              <span>Speak once. Connected care.</span>
            </div>
            <span className="sync-indicator">
              <span
                className={`online-dot ${
                  isReception ? (receptionError ? "offline" : "") : sync === "Local demo" ? "offline" : ""
                }`}
              />
              {isReception
                ? receptionError
                  ? "Clinic API unavailable"
                  : receptionLoading
                    ? "Connecting to clinic API…"
                    : "Connected to clinic API"
                : sync === "Local demo"
                  ? "Offline demo · changes saved on this device"
                  : sync === "Connected"
                    ? "Connected to Supabase"
                    : sync === "Saving"
                      ? "Saving changes…"
                      : "Connecting…"}
              <span className="footer-dot">·</span>Demo data only
            </span>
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
        <div className="modal-backdrop" onClick={() => setModal(null)}>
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
              onClick={() => setModal(null)}
            >
              <Icon name="close" />
            </button>
            {(modal === "register" || modal === "booking") && (
              <>
                <div className="modal-symbol">
                  <Icon name={modal === "register" ? "users" : "calendar"} size={25} />
                </div>
                <div className="eyebrow">RECEPTION WORKSPACE</div>
                <h2 id="modal-title">
                  {modal === "register"
                    ? "A warm welcome starts here."
                    : bookingStep === 0
                      ? "Let’s find the right OPD."
                      : "Ready when you are."}
                </h2>
                <p className="modal-intro">
                  {modal === "register"
                    ? "Enter patient details, or dictate into any field with Wispr Flow."
                    : bookingStep === 0
                      ? "Verify patient details and choose an available session."
                      : "Review the complete appointment before confirming."}
                </p>
                {bookingStep === 0 || modal === "register" ? (
                  <>
                    <div className="form-grid">
                      <label className="full-width">
                        Full name
                        <input
                          autoFocus
                          value={booking.name}
                          onChange={(e) => setBooking({ ...booking, name: e.target.value })}
                          placeholder="Patient’s full name"
                        />
                      </label>
                      <label className="full-width">
                        Phone number
                        <div className="phone-input">
                          <span>+91</span>
                          <input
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
                          onChange={(e) => setBooking({ ...booking, sex: e.target.value })}
                        >
                          <option>Male</option>
                          <option>Female</option>
                          <option>Other</option>
                        </select>
                      </label>
                    </div>
                    {duplicateNeedsReview && duplicate && (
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
                          Doctor
                          <select
                            value={bookingDoctorId}
                            onChange={(e) => {
                              const doctor = receptionDoctors.find((item) => item.id === e.target.value);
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
                            {receptionDoctors.map((doctor) => (
                              <option key={doctor.id} value={doctor.id}>
                                {doctor.name}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="standalone-label">Today’s OPD sessions</label>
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
                                {session.available ? `Available · ${session.bookedCount} booked` : "Unavailable"}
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
                      <strong>Today · {booking.session}</strong>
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
                      (modal === "booking" && !receptionDoctors.length)
                    }
                    onClick={() => {
                      if (modal === "booking") {
                        void confirmBooking();
                        return;
                      }
                      void registerPatientAndContinue();
                    }}
                  >
                    {bookingSaving
                      ? "Saving…"
                      : modal === "register"
                      ? "Register & continue"
                      : bookingStep
                        ? "Confirm appointment"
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
                  The appointment is confirmed and in the doctor’s queue.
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
                      <strong>{booking.session}</strong>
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
                          `BOLOCARE — APPOINTMENT SLIP\nPatient name: ${booking.name}\nAge: ${booking.age}\nSex: ${booking.sex}\nDoctor name: ${booking.doctor}\nAppointment session: ${booking.session}`,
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
                      setModal(null);
                      switchRole("Doctor");
                      setTab("Patient queue");
                    }}
                  >
                    Go to doctor’s queue
                  </Button>
                </div>
              </>
            )}
            {modal === "stock" && (
              <>
                <div className="modal-symbol">
                  <Icon name="box" size={25} />
                </div>
                <h2 id="modal-title">Keep good care in stock.</h2>
                <p className="modal-intro">
                  Create a supply request. Stock increases only after receipt is confirmed.
                </p>
                <label className="standalone-label">
                  Medicine
                  <select value={stockName} onChange={(e) => setStockName(e.target.value)}>
                    {store.medicines.map((m) => (
                      <option key={m.name}>{m.name}</option>
                    ))}
                  </select>
                </label>
                <label className="standalone-label">
                  Quantity (tablets)
                  <input
                    type="number"
                    min={1}
                    max={10000}
                    value={stockQty}
                    onChange={(e) => setStockQty(Number(e.target.value))}
                  />
                </label>
                {formError && <div className="inline-message error">{formError}</div>}
                <div className="modal-actions">
                  <Button secondary onClick={() => setModal(null)}>
                    Cancel
                  </Button>
                  <Button
                    onClick={() => {
                      if (!Number.isInteger(stockQty) || stockQty < 1 || stockQty > 10000) {
                        setFormError("Enter a whole number from 1 to 10,000.");
                        return;
                      }
                      update((s) => ({
                        ...s,
                        supplies: [
                          ...s.supplies,
                          {
                            id: `SR-${Date.now().toString().slice(-6)}`,
                            medicine: stockName,
                            quantity: stockQty,
                            status: "Pending",
                          },
                        ],
                      }));
                      setModal(null);
                      setTab("Supply requests");
                      setToast("Supply request created. Awaiting receipt.");
                    }}
                  >
                    Create supply request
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
                    <strong>{store.patients.length} patient records today</strong>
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
                  Use your browser’s microphone, or dictate with Wispr Flow into any text field.
                  Review the transcript, then send it for interpretation.
                </p>
                <div className="help-examples">
                  <div>
                    <Icon name="calendar" />
                    <h4>At reception</h4>
                    <p>“Book Rahul Verma with Dr. Sharma.”</p>
                  </div>
                  <div>
                    <Icon name="heart" />
                    <h4>During consultation</h4>
                    <p>
                      “Prescribe Crocin 500, one tablet twice daily after food for five days.
                      Recommend a blood test.”
                    </p>
                  </div>
                  <div>
                    <Icon name="pill" />
                    <h4>In the pharmacy</h4>
                    <p>“Check availability of Crocin 500.”</p>
                  </div>
                </div>
                <div className="inline-message">
                  <Icon name="help" size={18} />
                  <span>
                    This prototype interprets the example commands above and basic medicine
                    instructions. It is not a clinical AI. Wispr Flow works through its installed
                    desktop dictation app; no Wispr API is connected. Language selection changes
                    microphone recognition, not the interface.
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
                      "Edit extracted age, dose and quantity manually. Required details block approval.",
                    ],
                    [
                      "Unavailable session / out-of-stock medicine",
                      "Choose an open OPD. Request stock or doctor approval for a matching alternative.",
                    ],
                    [
                      "Permission denied / network failure",
                      "Allow microphone access or type instead. Offline changes stay on this device.",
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
        <div className="modal-backdrop" onClick={() => setConfirmation(null)}>
          <section
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="confirm-title"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              className="modal-close icon-btn"
              aria-label="Close confirmation"
              onClick={() => setConfirmation(null)}
            >
              <Icon name="close" />
            </button>
            <div className="modal-symbol">
              <Icon name="shield" size={26} />
            </div>
            <h2 id="confirm-title">
              {confirmation === "approve"
                ? "Approve this care plan?"
                : "Confirm medicine dispensing?"}
            </h2>
            <p className="modal-intro">
              {confirmation === "approve"
                ? `You are approving ${selected?.name}’s prescription as the consulting doctor. It will become visible to pharmacy immediately.`
                : `Confirm that the medicines have been verified and handed to ${selected?.name}. Inventory will be reduced by the prescribed quantities.`}
            </p>
            <div className="inline-message">
              <Icon name="help" size={17} />
              {confirmation === "approve"
                ? "Check medicine, strength, dose, duration and instructions before approving."
                : "Unavailable medicines cannot be dispensed. Alternatives require explicit doctor approval."}
            </div>
            <div className="modal-actions">
              <Button secondary onClick={() => setConfirmation(null)}>
                Back to review
              </Button>
              <Button icon="check" onClick={confirmation === "approve" ? approveRx : dispense}>
                {confirmation === "approve"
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
