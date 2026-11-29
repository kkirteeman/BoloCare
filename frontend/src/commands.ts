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

export function namedMedicines(value: string, medicines: Medicine[]) {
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

export function parseBookingCommand(value: string) {
  const narration = parseVisitNarration(cleanCommand(value));
  if (narration) return narration;
  const { text, date, session } = parseSchedule(cleanCommand(value));
  const registration = /^register\s+(?:a\s+)?(?:new patient\s+)?(.+)$/i.exec(text);
  if (registration) {
    const [identity, doctor, extra] = registration[1].split(
      /[\s,]+and\s+(?:book|schedule)\s+(?:an?\s+)?appointment\s+with\s+/i,
    );
    const sex = /[\s,:;]+(?:(?:sex|gender)[:\s]+)?(male|female|other)$/i.exec(identity);
    const profile = sex ? identity.slice(0, sex.index) : identity;
    const [name, ...fields] = profile.split(/[\s,:;]+(?=(?:phone|age)\b)/i);
    if (extra || !patientName.test(name)) return null;

    const details = {
      name,
      phone: "",
      age: 0,
      sex: sex ? sex[1][0].toUpperCase() + sex[1].slice(1).toLowerCase() : "",
    };
    for (const field of fields) {
      const phone = /^phone(?: number)?[:\s]+([+\d\s-]+)$/i.exec(field);
      const age = /^age[:\s]+(\d{1,3}|[a-z]+)$/i.exec(field);
      if (phone && !details.phone) {
        details.phone = phone[1].replace(/[\s-]/g, "").replace(/^\+91(?=\d{10}$)/, "");
      } else if (age && !details.age) {
        details.age = readNumber(age[1]);
        if (!Number.isInteger(details.age)) return null;
      } else {
        return null;
      }
    }
    return {
      kind: "register" as const,
      details,
      doctor: doctor && normalizeDoctorName(doctor),
      date,
      session,
    };
  }

  const booking = /^(?:book|schedule)\s+(?:(?:an?\s+)?appointment\s+)?(?:for\s+)?(.+)$/i.exec(text);
  if (!booking) return null;
  const [identity, doctor, extra] = booking[1].split(/\s+with\s+/i);
  const patient = identity.trim().replace(/^(?:phone(?: number)?|number)\s+/i, "");
  if (extra || !patient) return null;
  return {
    kind: "book" as const,
    patient,
    doctor: doctor && normalizeDoctorName(doctor),
    date,
    session,
  };
}

// Consume every clause so an unrecognised instruction cannot silently change a visit.
function parseVisitNarration(value: string) {
  const arrival = /^(.+?)\s+is\s+(?:here|visiting)(?:\s+for the first time)?[.,;]\s*/i.exec(value);
  if (!arrival || !patientName.test(arrival[1])) return null;
  const details = { name: arrival[1].trim(), phone: "", age: 0, sex: "" };
  const clauses = value
    .slice(arrival[0].length)
    .replace(/\bDr\.\s*/gi, "Dr ")
    .split(/[.,;]\s*(?:and\s+)?|\s+and\s+/i);
  let doctor = "",
    date = "",
    session = "";
  for (const clause of clauses.map((part) => part.trim()).filter(Boolean)) {
    const age =
      /^(?:(?:he|she)(?:['’]s| is)|aged?|age is)\s+(\d{1,3})(?: years? old)?$/i.exec(clause) ??
      /^(\d{1,3}) years? old$/i.exec(clause);
    const sex = /^(?:gender is |sex is )?(male|female|other)$/i.exec(clause);
    const phone =
      /^(?:(?:his|her|their) )?(?:phone|mobile)(?: number)?(?: is)?\s+([\d\s+-]+)$/i.exec(clause);
    const visit =
      /^(?:(?:he|she|they)(?:['’]d like| would like| wants?| needs?) to see|book(?: an appointment)? with)\s+(?:Dr|Doctor)\s+([\p{L}][\p{L} '-]*?)\s+(this|today|tomorrow)(?:\s+(morning|afternoon))?$/iu.exec(
        clause,
      );
    if (age && !details.age) details.age = Number(age[1]);
    else if (sex && !details.sex)
      details.sex = sex[1][0].toUpperCase() + sex[1].slice(1).toLowerCase();
    else if (phone && !details.phone)
      details.phone = phone[1].replace(/[\s-]/g, "").replace(/^\+91(?=\d{10}$)/, "");
    else if (visit && !doctor) {
      doctor = normalizeDoctorName(visit[1]);
      date = visit[2].toLowerCase() === "this" ? "today" : visit[2].toLowerCase();
      session = visit[3]?.toLowerCase() ?? "";
    } else return null;
  }
  if (!doctor) return null;
  if (!details.age && !details.sex && !details.phone && !/first time/i.test(arrival[0])) {
    return { kind: "book" as const, patient: details.name, doctor, date, session };
  }
  return { kind: "register" as const, details, doctor, date, session };
}

export function parsePharmacyCommand(value: string, medicines: Medicine[]) {
  const command = cleanCommand(value);
  const dispense = /^dispense(?:\s+(?:this\s+)?prescription(?:\s+for\s+(.+))?)?$/i.exec(command);
  if (dispense) return { kind: "dispense" as const, patient: dispense[1]?.trim() };

  const supply =
    /^(?:request|restock)\s+(\d+|[a-z]+)\s+(?:(?:more|additional)\s+)?(?:units|tablets)\s+of\s+(.+)$/i.exec(
      command,
    );
  if (supply) {
    const quantity = readNumber(supply[1]);
    const medicine = medicines.find(
      (entry) => entry.name.toLowerCase() === supply[2].trim().toLowerCase(),
    );
    if (medicine && Number.isSafeInteger(quantity) && quantity >= 1 && quantity <= 10000) {
      return { kind: "stock" as const, medicine, quantity };
    }
  }

  const exact = medicines.find((entry) => entry.name.toLowerCase() === command.toLowerCase());
  if (exact) return { kind: "search" as const, medicine: exact };
  if (/^(?:check|find|search|is|do we have)\b/i.test(command)) {
    const matches = namedMedicines(command, medicines);
    if (matches.length === 1) return { kind: "search" as const, medicine: matches[0] };
  }
  return null;
}

export function prescriptionQuantity(item: Pick<RxItem, "dosage" | "frequency" | "duration">) {
  const dose = /^([1-9]) tablets?$/i.exec(item.dosage.trim());
  const duration = /^([1-9]\d?) days?$/i.exec(item.duration.trim());
  const times = frequencies.findIndex((frequency) => frequency === item.frequency) + 1;
  const days = Number(duration?.[1]);
  return dose && days <= 90 ? Number(dose[1]) * times * days : 0;
}

export function parsePrescriptionCommand(
  value: string,
  medicines: Medicine[],
): {
  item?: RxItem;
  message?: string;
  advice?: string;
  tests?: string;
} {
  const [regimenText, ...notes] = cleanCommand(value).split(
    /(?:[.;,]\s*|\s+and\s+)(?=(?:advise|recommend)\s)/i,
  );
  const names = namedMedicines(regimenText, medicines);
  if (names.length !== 1) {
    return {
      message:
        "Say one exact inventory medicine name at a time, including the strength when shown.",
    };
  }
  const command = regimenText.trim().toLowerCase();
  const prefix = new RegExp(
    "^(?:prescribe\\s+)?" + escapeRegExp(names[0].name.toLowerCase()) + "(?:\\s*,\\s*|\\s+)",
  );
  const regimen = prefix.test(command) ? command.replace(prefix, "") : "";
  const match =
    /^(\d+|[a-z]+)\s+tablets?[\s,]+(once|twice|(?:one|1)\s+time|(?:two|2|three|3|four|4)\s+times)\s+(?:daily|a day|per day)(?:[\s,]+(before|after)\s+food)?[\s,]+for\s+(\d+|[a-z]+)\s+days?$/.exec(
      regimen,
    );
  const dose = readNumber(match?.[1]);
  const days = readNumber(match?.[4]);
  if (!match || !(dose >= 1 && dose <= 9 && days >= 1 && days <= 90)) {
    return {
      message:
        "Review the transcript. Say one whole-tablet dose, one daily frequency and a duration in days, or enter the details manually.",
    };
  }
  const times =
    match[2] === "once" ? 1 : match[2] === "twice" ? 2 : readNumber(match[2].split(/\s+/)[0]);
  return {
    item: {
      medicineId: names[0].id,
      dosage: dose + (dose === 1 ? " tablet" : " tablets"),
      frequency: frequencies[times - 1],
      food: match[3] === "after" ? "After food" : match[3] === "before" ? "Before food" : "",
      duration: days + (days === 1 ? " day" : " days"),
      quantity: dose * times * days,
    },
    advice: notes
      .filter((note) => /^advise\s/i.test(note))
      .map((note) => note.replace(/^advise\s+(?:the patient to\s+)?/i, ""))
      .join("; "),
    tests: notes
      .filter((note) => /^recommend\s/i.test(note))
      .map((note) => note.replace(/^recommend\s+/i, ""))
      .join("; "),
  };
}
