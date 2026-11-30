export type Role = "Reception" | "Doctor" | "Pharmacy";

export type Patient = {
  id: string;
  name: string;
  phone: string;
  age: number;
  sex: string;
  doctor: string;
  session: string;
  status: string;
};

export type Medicine = {
  id: string;
  name: string;
  salt: string;
  strength: string;
  form: string;
  qty: number;
  reorderLevel: number;
  stockTracked?: 0 | 1;
};

export type RxItem = {
  medicineId: string;
  unlistedMedicine?: { name: string; strength: string };
  dosage: string;
  frequency: string;
  food: string;
  duration: string;
  quantity: number;
};

export type Prescription = {
  id: string;
  appointmentId: string;
  doctorId: string;
  status: "draft" | "approved" | "partially_dispensed" | "dispensed" | "cancelled";
  revision: number;
  items: (RxItem & { id: string })[];
  advice: string;
  tests: string;
};

export type Substitution = {
  id: string;
  prescriptionId: string;
  itemId: string;
  originalMedicineId: string;
  proposedMedicineId: string;
  doctorId: string;
  status: "pending" | "approved" | "rejected";
};

export type Workflow = {
  medicines: Medicine[];
  prescriptions: Prescription[];
  substitutions: Substitution[];
  supplies: { id: string; medicineId: string; quantity: number; status: string }[];
  resetEnabled: boolean;
};

export const emptyWorkflow: Workflow = {
  medicines: [],
  prescriptions: [],
  substitutions: [],
  supplies: [],
  resetEnabled: false,
};

export const blankPatient: Patient = {
  id: "",
  name: "",
  phone: "",
  age: 0,
  sex: "",
  doctor: "",
  session: "",
  status: "Registered",
};

export const blankItem: RxItem = {
  medicineId: "",
  dosage: "",
  frequency: "",
  food: "",
  duration: "",
  quantity: 0,
};

export const frequencies = ["Once daily", "Twice daily", "Three times daily", "Four times daily"];
