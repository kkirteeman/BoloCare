import { frequencies, type Medicine, type RxItem } from "./data.ts";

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
    /^(?:order|request|restock)\s+(-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|[a-z]+)\s+(?:(?:more|additional)\s+)?(?:units?|tablets?)\s+of\s+(.+)$/i.exec(
      command,
    );
  if (!supply) return null;
  const quantity = readNumber(supply[1].replace(/,/g, ""));
  if (!validStockQuantity(quantity)) {
    return { kind: "missing" as const, message: "Enter a whole stock quantity from 1 to 10,000." };
  }
  const { medicine, message } = pharmacyMedicine(supply[2], medicines);
  if (!medicine) {
    return { kind: "missing" as const, message: message ?? "Choose a medicine listed in inventory to order stock." };
  }
  return { kind: "stock" as const, medicine, quantity };
}

function validStockQuantity(quantity: number) {
  return Number.isSafeInteger(quantity) && quantity >= 1 && quantity <= 10000;
}

function exactMedicine(name: string, medicines: Medicine[]) {
  const normalizedName = name.toLowerCase();
  return medicines.find((entry) => entry.name.toLowerCase() === normalizedName);
}

function pharmacyMedicine(label: string, medicines: Medicine[]): MedicineMatch {
  const exact = exactMedicine(label, medicines);
  if (exact) return { medicine: exact };
  return medicineByPrescriptionLabel(label.replace(/\s+(?:tablets?|units?)$/i, ""), medicines);
}

function parseMedicineSearch(command: string, medicines: Medicine[]) {
  const exact = exactMedicine(command, medicines);
  if (exact) return { kind: "search" as const, medicine: exact };

  const prefix = /^(?:do we (?:have|stock)|is|(?:check|find|search)(?:\s+(?:for|(?:the\s+)?(?:availability|stock)(?:\s+(?:of|for))?))?)\b\s+/i;
  const quantityQuestion = /^how many\s+(.+?)\s+(?:do we have(?:\s+in stock)?|(?:are|is)\s+(?:in stock|available))(?:\s+(?:today|now))?$/i.exec(command);
  if (!quantityQuestion && !prefix.test(command)) return null;
  const spoken = quantityQuestion?.[1] ?? command.replace(prefix, "");
  const label = spoken
    .replace(/\s+(?:in stock|available|availability|stock)(?:\s+(?:today|now))?$/i, "")
    .trim().replace(/^(?:units?|tablets?)\s+of\s+/i, "");
  const { medicine, message } = pharmacyMedicine(label, medicines);
  if (medicine) return { kind: "search" as const, medicine };
  if (message) return { kind: "missing" as const, message };
  const ingredient = label.replace(/\s+(?:tablets?|units?)$/i, "");
  const matches = medicines.filter((entry) => entry.stockTracked !== 0 &&
    normalizeMedicineLabel(entry.salt) === normalizeMedicineLabel(ingredient));
  if (matches.length) return { kind: "ingredient" as const, ingredient, matches };
  return { kind: "unrecorded" as const, name: label };
}

export function parsePharmacyCommand(value: string, medicines: Medicine[]) {
  const command = cleanCommand(value);
  const dispense = /^dispense(?:\s+(?:this\s+)?(?:prescription|medicines?)(?:\s+for\s+(.+))?)?$/i.exec(command) ??
    /^dispense\s+(.+?)[’']s\s+prescription$/i.exec(command);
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
const spokenTest = /^(?:get|have)\s+[^.!?;\n]*\btests?\b/i;
const strengthSuffix = /^(.+?)(?:\s*,\s*|\s+)(\d+(?:\.\d+)?\s*(?:mcg|mg|g|ml|iu))$/i;
const tabletCount = String.raw`\d+(?:\.\d+|/\d+)?|(?:one\s+)?(?:half|quarter)(?:\s+a)?|a|one|two|three|four|five|six|seven|eight|nine|ten`;
const dailyFrequency = String.raw`once|twice|(?:one|1)\s+time|(?:two|2|three|3|four|4)\s+times`;
const tabletDirections = String.raw`(?:(take)\s+)?(?:(${tabletCount})\s+)?tablets?[\s,]+(${dailyFrequency})\s+(?:daily|a day|per day)`;
const directionsStart = new RegExp(String.raw`(?:\s*[,:\n]\s*|\s+)(?=${tabletDirections}\b)`, "i");
const mealInstruction = String.raw`(?:before|after|with)\s+(?:food|meals?|breakfast|lunch|dinner)`;
const mealInstructions = String.raw`${mealInstruction}(?:\s*,?\s+and\s+${mealInstruction}){0,3}`;
const prescriptionRegimen = new RegExp(String.raw`^${tabletDirections}(?:[\s,]+(${mealInstructions}))?[\s,]+for\s+(\d+|[a-z]+)\s+days?$`, "i");

type PrescriptionNotes = { advice?: string; tests?: string };
type PrescriptionCommandResult = PrescriptionNotes & (
  | { kind: "add"; item: RxItem }
  | { kind: "replace"; row: number; target: MedicineReference; item?: RxItem }
  | { kind: "notes" }
  | { kind: "invalid"; message: string }
);

function invalidPrescription(message: string): PrescriptionCommandResult {
  return { kind: "invalid", message };
}

function normalizeMedicineLabel(value: string) {
  return value.replace(/[-‐‑–]/g, " ").trim().replace(/\s+/g, " ").toLowerCase();
}

function normalizeMedicineStrength(value: string) {
  return value.replace(/\s+/g, "").toLowerCase();
}

type MedicineReference = Pick<RxItem, "medicineId" | "unlistedMedicine">;

type MedicineMatch =
  | { medicine: Medicine; message?: never; unlistedMedicine?: never }
  | { medicine?: never; message: string; unlistedMedicine?: never }
  | { medicine?: never; message?: never; unlistedMedicine: NonNullable<RxItem["unlistedMedicine"]> };

function medicineByPrescriptionLabel(label: string, medicines: Medicine[]): MedicineMatch {
  const normalizedLabel = normalizeMedicineLabel(label);
  const exact = medicines.filter((entry) => normalizeMedicineLabel(entry.name) === normalizedLabel);
  if (exact.length === 1) return { medicine: exact[0] };

  const match = strengthSuffix.exec(label);
  if (!match) {
    if (exact.length) return { message: "More than one medicine matches. Include the strength." };
    return { unlistedMedicine: { name: label, strength: "" } };
  }

  const [, name, strength] = match;
  const named = medicines.filter((entry) =>
    normalizeMedicineLabel(entry.name) === normalizeMedicineLabel(name) ||
    normalizeMedicineLabel(entry.name) === normalizeMedicineLabel(name + " (" + entry.strength + ")"),
  );
  const matching = named.filter((entry) =>
    normalizeMedicineStrength(entry.strength) === normalizeMedicineStrength(strength),
  );
  if (matching.length === 1) return { medicine: matching[0] };
  if (matching.length > 1) return { message: "More than one medicine matches. Select it in the draft." };
  if (!named.some((entry) => entry.stockTracked !== 0)) return { unlistedMedicine: { name, strength } };
  return { message: "“" + name + "” isn’t listed at " + strength + ". Check the medicine and strength." };
}

function prescriptionMedicineTarget(match: MedicineMatch): MedicineReference | undefined {
  if (match.medicine) return { medicineId: match.medicine.id };
  if (!match.unlistedMedicine) return;
  const { name, strength } = match.unlistedMedicine;
  const sentence = /\b(?:i want|i would|could you|please|prescribe|give the patient|for (?:him|her|the patient)|they need|needs to|take a dose|diagnosis|advice|recommended tests)\b/i;
  if (name.length > 100 || sentence.test(name) || !/^[\p{L}\p{N}][\p{L}\p{N} .()'’/‐‑–-]*$/u.test(name)) return;
  return { medicineId: "", unlistedMedicine: { name: name.charAt(0).toUpperCase() + name.slice(1), strength } };
}

const medicineLeadIn = /^(?:(?:please|(?:i\s+(?:want|would like|need)\s+(?:you\s+)?to)|(?:can|could|would) you)\s+)?(?:prescribe|give|take)\s+/i;

function prescriptionLabel(spoken: string) {
  const mentions = spoken.split(/[.!?;](?=\s|$)\s*|[,:]\s*(?=(?:give|take|prescribe)\b)|\r?\n+/i)
    .map((clause) => clause.trim().replace(medicineLeadIn, "").trim())
    .filter(Boolean);
  const names = new Set<string>();
  const strengths = new Map<string, string>();
  let label = "";
  for (const mention of mentions) {
    const strength = strengthSuffix.exec(mention);
    const name = strength ? strength[1] : mention;
    names.add(normalizeMedicineLabel(name));
    if (strength) strengths.set(normalizeMedicineStrength(strength[2]), mention);
    label = mention;
  }
  if (names.size !== 1 || strengths.size > 1) return undefined;
  return strengths.values().next().value ?? label;
}

function splitMedicineDirections(text: string, medicines: Medicine[]) {
  const divider = directionsStart.exec(text);
  if (!divider) return { label: text, directions: "" };
  const [, take, count] = divider;
  const start = divider.index + divider[0].length;
  if (!take && count && /^\d+$/.test(count)) {
    const endOfName = start + count.length;
    const label = prescriptionLabel(text.slice(0, endOfName));
    // A number in a verified catalogue name can precede "tablet" without giving a dose.
    if (label && medicineByPrescriptionLabel(label, medicines).medicine) {
      return { label, directions: text.slice(endOfName).trim() };
    }
  }
  return {
    label: text.slice(0, divider.index).trim(),
    directions: text.slice(start).trim(),
  };
}

function prescriptionNotes(value: string): { notes: PrescriptionNotes; message?: never } | { notes?: never; message: string } {
  const collections = { advice: [] as string[], tests: [] as string[] };
  if (!value) return { notes: {} };
  const clauses = value.split(
    /(?:[.;,!?]\s*|\r?\n+|\s+and\s+)(?:and\s+)?(?=(?:advise|advice|precautions?|recommend(?:ed)?|order|(?:get|have)\s+[^.!?;\n]*\btests?\b)\b)/i,
  );
  for (const clause of clauses) {
    const note = clause.trim().replace(/[.!?;,]+$/, "");
    if (testsPrefix.test(note)) {
      const content = note.replace(testsPrefix, "").trim();
      if (!content) return { message: "Say which tests to recommend." };
      collections.tests.push(content);
    } else if (spokenTest.test(note)) {
      collections.tests.push(note);
    } else if (advicePrefix.test(note) || /^take\b/i.test(note)) {
      const content = note.replace(advicePrefix, "").trim();
      if (!content) return { message: "Say the advice to add." };
      collections.advice.push(content);
    } else {
      return { message: "Start extra instructions with “Advice” or “Recommended tests”." };
    }
  }
  const notes = { advice: collections.advice.join("\n"), tests: collections.tests.join("\n") };
  return { notes };
}

type DraftMedicineResult =
  | { target: MedicineReference; item?: RxItem; notes: PrescriptionNotes; message?: never }
  | { target?: never; item?: never; notes?: never; message: string };

function draftMedicine(text: string, medicines: Medicine[], allowMedicineOnly: boolean): DraftMedicineResult {
  const { label: spokenLabel, directions } = splitMedicineDirections(text, medicines);
  const label = prescriptionLabel(spokenLabel)?.replace(/\s+tablets?$/i, "");
  if (!label) return { message: "Dictate one medicine and its directions at a time." };
  const match = medicineByPrescriptionLabel(label, medicines);
  const target = prescriptionMedicineTarget(match);
  if (!target) return { message: match.message ?? "Say the tablet name." };

  if (!directions && allowMedicineOnly) return { target, notes: {} };
  return draftRegimen(directions, target);
}

function draftRegimen(directions: string, target: MedicineReference): DraftMedicineResult {
  const duration = /\bfor\s+(?:\d+|[a-z]+)\s+days?\b/i.exec(directions);
  const end = duration ? duration.index + duration[0].length : directions.length;
  const item = prescribedMedicine(directions.slice(0, end), target.medicineId);
  if (!item) return { message: "Enter a whole-tablet dose, daily frequency, and duration in days." };

  const afterDirections = directions.slice(end).replace(/^[\s,.:;!?]*(?:and\s+)?/i, "");
  const notes = prescriptionNotes(afterDirections);
  if (!notes.notes) return { message: notes.message };
  return { target, item: { ...item, ...target }, notes: notes.notes };
}

function draftMedicineMatches(label: string, line: RxItem, medicines: Medicine[]) {
  const medicine = medicines.find((entry) => entry.id === line.medicineId);
  const name = line.unlistedMedicine?.name ?? medicine?.name;
  if (!name) return false;

  const stockRecordSuffix = medicine?.stockTracked === 0 ? name.lastIndexOf(" (") : -1;
  const base = stockRecordSuffix >= 0 ? name.slice(0, stockRecordSuffix) : name;
  if (normalizeMedicineLabel(label) === normalizeMedicineLabel(name) ||
      normalizeMedicineLabel(label) === normalizeMedicineLabel(base)) return true;

  const strength = strengthSuffix.exec(label);
  return !!strength && normalizeMedicineLabel(strength[1]) === normalizeMedicineLabel(base) &&
    normalizeMedicineStrength(strength[2]) === normalizeMedicineStrength(line.unlistedMedicine?.strength ?? medicine?.strength ?? "");
}

function parseMedicineEdit(transcript: string, medicines: Medicine[], draft: RxItem[]): PrescriptionCommandResult {
  const update = /^update\s+(?:the\s+directions\s+for\s+|directions\s+for\s+)?(.+?)\s+to\s+(.+)$/is.exec(transcript);
  const command = update ?? /^(?:replace|change|switch)\s+(?:the\s+medicine\s+)?(?:from\s+)?(.+?)\s+(?:with|to)\s+(.+)$/is.exec(transcript);
  if (!command) return invalidPrescription("Say “Replace [medicine] with [new medicine]” or “Update [medicine] to [directions]”.");

  const matches = (line: RxItem) => draftMedicineMatches(command[1], line, medicines);
  const row = draft.findIndex(matches);
  if (row < 0) return invalidPrescription("That medicine is not in this draft. Check the current medicine name.");
  if (draft.some((line, index) => index > row && matches(line))) {
    return invalidPrescription("More than one row matches. Say its strength or edit the intended row below.");
  }
  const { medicineId, unlistedMedicine } = draft[row];
  const next = update
    ? draftRegimen(command[2], { medicineId, unlistedMedicine })
    : draftMedicine(command[2], medicines, true);
  if (!next.target) return invalidPrescription(next.message);

  return {
    kind: "replace",
    row,
    target: next.target,
    item: next.item,
    ...next.notes,
  };
}

export function parsePrescriptionCommand(value: string, medicines: Medicine[], draft: RxItem[]): PrescriptionCommandResult {
  const transcript = cleanCommand(value).replace(/\b(precautions?)\s+and\s+advice(?=\s*:)/gi, "$1 & advice");
  if (/^(?:replace|change|switch|update)\b/i.test(transcript)) return parseMedicineEdit(transcript, medicines, draft);
  if (advicePrefix.test(transcript) || testsPrefix.test(transcript) || spokenTest.test(transcript)) {
    const parsed = prescriptionNotes(transcript);
    return parsed.notes ? { kind: "notes", ...parsed.notes } : invalidPrescription(parsed.message);
  }
  const parsed = draftMedicine(transcript, medicines, false);
  if (!parsed.item) return invalidPrescription(parsed.message ?? "Enter the medicine and its directions.");
  return { kind: "add", item: parsed.item, ...parsed.notes };
}

function withinRange(value: number, minimum: number, maximum: number) {
  return Number.isInteger(value) && value >= minimum && value <= maximum;
}

function dailyDoses(frequency: string) {
  if (frequency === "once") return 1;
  if (frequency === "twice") return 2;
  return readNumber(frequency.split(/\s+/)[0]);
}

function prescribedMedicine(regimenText: string, medicineId: string): RxItem | null {
  const match = prescriptionRegimen.exec(regimenText.trim().toLowerCase());
  if (!match) return null;
  const [, , count, frequency, food, duration] = match;
  const dose = count === "a" ? 1 : readNumber(count);
  const days = readNumber(duration);
  if ((count && !withinRange(dose, 1, 9)) || !withinRange(days, 1, 90)) return null;

  return formatPrescriptionLine(medicineId, dose, days, dailyDoses(frequency), food);
}

function formatPrescriptionLine(medicineId: string, dose: number, days: number, times: number, food = ""): RxItem {
  return {
    medicineId,
    dosage: dose ? dose + (dose === 1 ? " tablet" : " tablets") : "",
    frequency: frequencies[times - 1],
    food: food.charAt(0).toUpperCase() + food.slice(1).replace(/\s+/g, " "),
    duration: days + (days === 1 ? " day" : " days"),
    quantity: dose * times * days,
  };
}
