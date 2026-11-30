import { frequencies, type Medicine, type RxItem } from "./data";

const numbers: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};

function readNumber(value?: string) {
  return value ? (numbers[value.toLowerCase()] ?? Number(value)) : 0;
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function containsName(value: string, name: string) {
  const escaped = escapeRegExp(name);
  return new RegExp("(?<![\\p{L}\\p{N}])" + escaped + "(?![\\p{L}\\p{N}])", "iu").test(value);
}

function namedMedicines(value: string, medicines: Medicine[]) {
  return medicines.filter((medicine) => containsName(value, medicine.name));
}

const patientName = /^[\p{L}\p{M}][\p{L}\p{M} .’'-]*$/u;

function cleanCommand(value: string) {
  return value
    .trim()
    .replace(/[.!?]+$/, "")
    .replace(/^please[,\s]+/i, "");
}

function parseSchedule(value: string) {
  let text = value.trim().replace(/,+$/, "");
  const session = /[\s,]+(?:in the\s+)?(morning|afternoon)$/i.exec(text);
  if (session) text = text.slice(0, session.index);
  const date = /[\s,]+(?:on\s+)?(today|tomorrow|\d{4}-\d{2}-\d{2})$/i.exec(text);
  if (date) text = text.slice(0, date.index);
  return { text: text.trim(), date: date?.[1].toLowerCase(), session: session?.[1].toLowerCase() };
}

export function normalizeDoctorName(value: string) {
  return value
    .trim()
    .replace(/^dr\.?\s+/i, "")
    .toLowerCase();
}

type VisitDetails = { name: string; phone: string; age: number; sex: string };

function emptyVisitDetails(name: string): VisitDetails {
  return { name, phone: "", age: 0, sex: "" };
}

function normalizePhone(value: string) {
  return value.replace(/[\s-]/g, "").replace(/^\+91(?=\d{10}$)/, "");
}

function normalizeSex(value: string) {
  return value[0].toUpperCase() + value.slice(1).toLowerCase();
}

function setVisitPhone(details: VisitDetails, match: RegExpExecArray | null) {
  if (!match || details.phone) return false;
  details.phone = normalizePhone(match[1]);
  return true;
}

function setVisitSex(details: VisitDetails, match: RegExpExecArray | null) {
  if (!match || details.sex) return false;
  details.sex = normalizeSex(match[1]);
  return true;
}

function setVisitAge(details: VisitDetails, match: RegExpExecArray | null) {
  if (!match || details.age) return false;
  const age = readNumber(match[1]);
  if (!Number.isInteger(age)) return false;
  details.age = age;
  return true;
}

function readRegistrationField(details: VisitDetails, field: string) {
  const phone = /^phone(?: number)?[:\s]+([+\d\s-]+)$/i.exec(field);
  if (setVisitPhone(details, phone)) return true;
  return setVisitAge(details, /^age[:\s]+(\d{1,3}|[a-z]+)$/i.exec(field));
}

function registrationDetails(identity: string) {
  const sex = /[\s,:;]+(?:(?:sex|gender)[:\s]+)?(male|female|other)$/i.exec(identity);
  const profile = sex ? identity.slice(0, sex.index) : identity;
  const [name, ...fields] = profile.split(/[\s,:;]+(?=(?:phone|age)\b)/i);
  if (!patientName.test(name)) return null;

  const details = emptyVisitDetails(name);
  setVisitSex(details, sex);
  return fields.every((field) => readRegistrationField(details, field)) ? details : null;
}

function parseRegistration(identityAndDoctor: string) {
  const [identity, doctor, extra] = identityAndDoctor.split(
    /[\s,]+and\s+(?:book|schedule)\s+(?:an?\s+)?appointment\s+with\s+/i,
  );
  if (extra) return null;
  const details = registrationDetails(identity);
  if (!details) return null;
  return { kind: "register" as const, details, doctor: doctor && normalizeDoctorName(doctor) };
}

function optionalDoctorName(doctor?: string) {
  return doctor && normalizeDoctorName(doctor);
}

function parsePatientBooking(text: string) {
  const booking = /^(?:book|schedule)\s+(?:(?:an?\s+)?appointment\s+)?(?:for\s+)?(.+)$/i.exec(text);
  if (!booking) return null;
  const [identity, doctor, extra] = booking[1].split(/\s+with\s+/i);
  const patient = identity.trim().replace(/^(?:phone(?: number)?|number)\s+/i, "");
  if (extra || !patient) return null;
  return { kind: "book" as const, patient, doctor: optionalDoctorName(doctor) };
}

export function parseBookingCommand(value: string) {
  const cleaned = cleanCommand(value);
  const narration = parseVisitNarration(cleaned);
  if (narration) return narration;

  const { text, date, session } = parseSchedule(cleaned);
  const registration = /^register\s+(?:a\s+)?(?:new patient\s+)?(.+)$/i.exec(text);
  const command = registration ? parseRegistration(registration[1]) : parsePatientBooking(text);
  return command ? { ...command, date, session } : null;
}

function narratedAge(clause: string) {
  return /^(?:(?:he|she)(?:['’]s| is)|aged?|age is)\s+(\d{1,3})(?: years? old)?$/i.exec(clause) ??
    /^(\d{1,3}) years? old$/i.exec(clause);
}

function readNarratedDetails(details: VisitDetails, clause: string) {
  if (setVisitAge(details, narratedAge(clause))) return true;
  if (setVisitSex(details, /^(?:gender is |sex is )?(male|female|other)$/i.exec(clause))) return true;
  const phone =
    /^(?:(?:his|her|their) )?(?:phone|mobile)(?: number)?(?: is)?\s+([\d\s+-]+)$/i.exec(clause);
  return setVisitPhone(details, phone);
}

function parseNarratedSchedule(clause: string) {
  const visit =
    /^(?:(?:he|she|they)(?:['’]d like| would like| wants?| needs?) to see|book(?: an appointment)? with)\s+(?:Dr|Doctor)\s+([\p{L}][\p{L} '-]*?)\s+(this|today|tomorrow)(?:\s+(morning|afternoon))?$/iu.exec(
      clause,
    );
  if (!visit) return null;
  const date = visit[2].toLowerCase();
  return {
    doctor: normalizeDoctorName(visit[1]),
    date: date === "this" ? "today" : date,
    session: visit[3]?.toLowerCase() ?? "",
  };
}

function readVisitSchedule(clause: string, previous: ReturnType<typeof parseNarratedSchedule>) {
  return previous ? null : parseNarratedSchedule(clause);
}

function readNarratedVisit(details: VisitDetails, clauses: string[]) {
  let schedule = null;
  for (const clause of clauses) {
    if (readNarratedDetails(details, clause)) continue;
    schedule = readVisitSchedule(clause, schedule);
    if (!schedule) return null;
  }
  return schedule;
}

// Consume every clause so an unrecognised instruction cannot silently change a visit.
function parseVisitNarration(value: string) {
  const arrival = narratedArrival(value);
  if (!arrival) return null;
  const details = emptyVisitDetails(arrival[1].trim());
  const clauses = value
    .slice(arrival[0].length)
    .replace(/\bDr\.\s*/gi, "Dr ")
    .split(/[.,;]\s*(?:and\s+)?|\s+and\s+/i)
    .map((part) => part.trim())
    .filter(Boolean);
  const schedule = readNarratedVisit(details, clauses);
  if (!schedule) return null;
  return classifyNarratedVisit(details, arrival[0], schedule);
}

function narratedArrival(value: string) {
  const arrival = /^(.+?)\s+is\s+(?:here|visiting)(?:\s+for the first time)?[.,;]\s*/i.exec(value);
  if (!arrival || !patientName.test(arrival[1])) return null;
  return arrival;
}

function classifyNarratedVisit(details: VisitDetails, arrival: string, schedule: NonNullable<ReturnType<typeof parseNarratedSchedule>>) {
  if ([details.age, details.sex, details.phone].some(Boolean) || /first time/i.test(arrival)) {
    return { kind: "register" as const, details, ...schedule };
  }
  return { kind: "book" as const, patient: details.name, ...schedule };
}

function parseStockRequest(command: string, medicines: Medicine[]) {
  const supply =
    /^(?:request|restock)\s+(\d+|[a-z]+)\s+(?:(?:more|additional)\s+)?(?:units|tablets)\s+of\s+(.+)$/i.exec(
      command,
    );
  if (!supply) return null;
  const quantity = readNumber(supply[1]);
  const medicine = exactMedicine(supply[2].trim(), medicines);
  if (!medicine || !validStockQuantity(quantity)) return null;
  return { kind: "stock" as const, medicine, quantity };
}

function validStockQuantity(quantity: number) {
  return Number.isSafeInteger(quantity) && quantity >= 1 && quantity <= 10000;
}

function exactMedicine(name: string, medicines: Medicine[]) {
  const normalizedName = name.toLowerCase();
  return medicines.find((entry) => entry.name.toLowerCase() === normalizedName);
}

function parseMedicineSearch(command: string, medicines: Medicine[]) {
  const exact = exactMedicine(command, medicines);
  if (exact) return { kind: "search" as const, medicine: exact };
  if (!/^(?:check|find|search|is|do we have)\b/i.test(command)) return null;
  const matches = namedMedicines(command, medicines);
  return matches.length === 1 ? { kind: "search" as const, medicine: matches[0] } : null;
}

export function parsePharmacyCommand(value: string, medicines: Medicine[]) {
  const command = cleanCommand(value);
  const dispense = /^dispense(?:\s+(?:this\s+)?prescription(?:\s+for\s+(.+))?)?$/i.exec(command);
  if (dispense) return { kind: "dispense" as const, patient: dispense[1]?.trim() };
  return parseStockRequest(command, medicines) ?? parseMedicineSearch(command, medicines);
}

export function prescriptionQuantity(item: Pick<RxItem, "dosage" | "frequency" | "duration">) {
  const dose = /^([1-9]) tablets?$/i.exec(item.dosage.trim());
  const duration = /^([1-9]\d?) days?$/i.exec(item.duration.trim());
  const times = frequencies.findIndex((frequency) => frequency === item.frequency) + 1;
  const days = Number(duration?.[1]);
  return dose && days <= 90 ? Number(dose[1]) * times * days : 0;
}

const advicePrefix = /^(?:advise(?:\s+the patient to)?|advice|precautions?(?:\s*(?:&|and)\s*advice)?)\b\s*:?\s*/i;
const testsPrefix = /^(?:(?:recommended|recommend|order)\s+tests?\s*:|recommended\s+tests?\b|recommend(?:ed)?\b|order\b)\s*:?\s*/i;

export function parsePrescriptionCommand(
  value: string,
  medicines: Medicine[],
): {
  item?: RxItem;
  message?: string;
  advice?: string;
  tests?: string;
} {
  const transcript = cleanCommand(value).replace(/\b(precautions?)\s+and\s+advice(?=\s*:)/gi, "$1 & advice");
  const clauses = transcript.split(
    /(?:[.;,!?]|\r?\n|(?<=\bdays?)\s+|\s+and\b)\s*(?:and\s+)?(?=(?:advise|advice|precautions?|recommend(?:ed)?|order)\b)/i,
  );
  const first = clauses[0].trim();
  const notesOnly = advicePrefix.test(first) || testsPrefix.test(first);
  const notes = notesOnly ? clauses : clauses.slice(1);
  const advice: string[] = [];
  const tests: string[] = [];
  for (const clause of notes) {
    const note = clause.trim();
    const isAdvice = advicePrefix.test(note);
    const content = note.replace(isAdvice ? advicePrefix : testsPrefix, "").trim();
    if (!content) {
      return { message: isAdvice ? "Say the advice to add." : "Say which tests to recommend." };
    }
    (isAdvice ? advice : tests).push(content);
  }
  const fields = { advice: advice.join("\n"), tests: tests.join("\n") };
  if (notesOnly) return fields;

  const regimenText = first;
  const names = namedMedicines(regimenText, medicines);
  if (names.length !== 1) {
    return {
      message: "Enter one exact medicine name, including its listed strength.",
    };
  }
  const item = prescribedMedicine(regimenText, names[0]);
  if (!item) {
    return {
      message: "Enter a whole-tablet dose, daily frequency, and duration in days.",
    };
  }
  return { item, ...fields };
}

function prescriptionRegimen(regimenText: string, medicine: Medicine) {
  const command = regimenText.trim().toLowerCase();
  const prefix = new RegExp(
    "^(?:prescribe\\s+)?" + escapeRegExp(medicine.name.toLowerCase()) + "(?:\\s*,\\s*|\\s+)",
  );
  if (!prefix.test(command)) return null;
  return /^(\d+|[a-z]+)\s+tablets?[\s,]+(once|twice|(?:one|1)\s+time|(?:two|2|three|3|four|4)\s+times)\s+(?:daily|a day|per day)(?:[\s,]+(before|after)\s+food)?[\s,]+for\s+(\d+|[a-z]+)\s+days?$/.exec(
    command.replace(prefix, ""),
  );
}

function withinRange(value: number, minimum: number, maximum: number) {
  return value >= minimum && value <= maximum;
}

function dailyDoses(frequency: string) {
  if (frequency === "once") return 1;
  if (frequency === "twice") return 2;
  return readNumber(frequency.split(/\s+/)[0]);
}

const foodInstructions: Record<string, string> = { after: "After food", before: "Before food" };

function prescribedMedicine(regimenText: string, medicine: Medicine): RxItem | null {
  const match = prescriptionRegimen(regimenText, medicine);
  if (!match) return null;
  const dose = readNumber(match[1]);
  const days = readNumber(match[4]);
  if (!withinRange(dose, 1, 9) || !withinRange(days, 1, 90)) return null;

  return formatPrescriptionLine(medicine.id, dose, days, dailyDoses(match[2]), match[3]);
}

function formatPrescriptionLine(medicineId: string, dose: number, days: number, times: number, food = ""): RxItem {
  return {
    medicineId,
    dosage: dose + (dose === 1 ? " tablet" : " tablets"),
    frequency: frequencies[times - 1],
    food: foodInstructions[food] ?? "",
    duration: days + (days === 1 ? " day" : " days"),
    quantity: dose * times * days,
  };
}
