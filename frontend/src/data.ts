export type Role = "Reception" | "Doctor" | "Pharmacy" | "Pharmacy Only";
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
export type Medicine = { name: string; salt: string; strength: string; form: string; qty: number };
export type RxItem = {
  medicine: string;
  dosage: string;
  frequency: string;
  food: string;
  duration: string;
  quantity: number;
};
export type Prescription = {
  patientId: string;
  items: RxItem[];
  advice: string;
  tests: string;
  status: string;
  substitution?: "pending" | "approved" | "rejected";
};
export type Store = {
  patients: Patient[];
  medicines: Medicine[];
  prescriptions: Prescription[];
  supplies: { id: string; medicine: string; quantity: number; status: string }[];
  registered: number;
};
export const initialStore: Store = {
  registered: 18,
  patients: [
    {
      id: "BC-1024",
      name: "Ananya Patel",
      phone: "9000000101",
      age: 28,
      sex: "Female",
      doctor: "Dr. Meera Joshi",
      session: "9 AM–1 PM",
      status: "In consultation",
    },
    {
      id: "BC-1025",
      name: "Vikram Singh",
      phone: "9000000102",
      age: 45,
      sex: "Male",
      doctor: "Dr. Amit Sharma",
      session: "1 PM–6 PM",
      status: "Waiting",
    },
    {
      id: "BC-1026",
      name: "Priya Mehta",
      phone: "9000000103",
      age: 32,
      sex: "Female",
      doctor: "Dr. Meera Joshi",
      session: "1 PM–6 PM",
      status: "Confirmed",
    },
    {
      id: "BC-1027",
      name: "Arjun Nair",
      phone: "9000000104",
      age: 56,
      sex: "Male",
      doctor: "Dr. Amit Sharma",
      session: "1 PM–6 PM",
      status: "Waiting",
    },
    {
      id: "BC-1028",
      name: "Sneha Reddy",
      phone: "9000000105",
      age: 24,
      sex: "Female",
      doctor: "Dr. Meera Joshi",
      session: "1 PM–6 PM",
      status: "Confirmed",
    },
  ],
  medicines: [
    { name: "Crocin 500", salt: "Paracetamol", strength: "500 mg", form: "Tablet", qty: 0 },
    { name: "Calpol 500", salt: "Paracetamol", strength: "500 mg", form: "Tablet", qty: 40 },
    { name: "Cetzine", salt: "Cetirizine", strength: "10 mg", form: "Tablet", qty: 80 },
    { name: "Zosert 50", salt: "Sertraline", strength: "50 mg", form: "Tablet", qty: 30 },
  ],
  prescriptions: [],
  supplies: [],
};
export const rahul: Patient = {
  id: "BC-1029",
  name: "Rahul Verma",
  phone: "9000000106",
  age: 34,
  sex: "Male",
  doctor: "Dr. Amit Sharma",
  session: "1 PM–6 PM",
  status: "Confirmed",
};
export const blankItem: RxItem = {
  medicine: "Crocin 500",
  dosage: "1 tablet",
  frequency: "Twice daily",
  food: "After food",
  duration: "5 days",
  quantity: 10,
};
