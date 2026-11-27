CREATE TABLE patients (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE,
  age INTEGER NOT NULL CHECK (age BETWEEN 0 AND 120),
  sex TEXT NOT NULL CHECK (sex IN ('Male', 'Female', 'Other')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE doctors (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  specialty TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE medicines (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  active_ingredient TEXT NOT NULL,
  strength TEXT NOT NULL,
  form TEXT NOT NULL,
  quantity_on_hand INTEGER NOT NULL DEFAULT 0 CHECK (quantity_on_hand >= 0),
  reorder_level INTEGER NOT NULL DEFAULT 30 CHECK (reorder_level >= 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE appointments (
  id TEXT PRIMARY KEY,
  patient_id TEXT NOT NULL REFERENCES patients(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  doctor_id TEXT NOT NULL REFERENCES doctors(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  scheduled_at TEXT NOT NULL,
  session TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'scheduled'
    CHECK (status IN ('scheduled', 'confirmed', 'waiting', 'in_consultation', 'completed', 'cancelled')),
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE prescriptions (
  id TEXT PRIMARY KEY,
  appointment_id TEXT NOT NULL UNIQUE REFERENCES appointments(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'approved', 'partially_dispensed', 'dispensed', 'cancelled')),
  advice TEXT NOT NULL DEFAULT '',
  recommended_tests TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE prescription_items (
  id TEXT PRIMARY KEY,
  prescription_id TEXT NOT NULL REFERENCES prescriptions(id) ON UPDATE CASCADE ON DELETE CASCADE,
  medicine_id TEXT NOT NULL REFERENCES medicines(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  dosage TEXT NOT NULL,
  frequency TEXT NOT NULL,
  food_instructions TEXT NOT NULL DEFAULT '',
  duration TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (id, prescription_id)
);

CREATE TABLE stock_requests (
  id TEXT PRIMARY KEY,
  medicine_id TEXT NOT NULL REFERENCES medicines(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  quantity_requested INTEGER NOT NULL CHECK (quantity_requested > 0),
  quantity_received INTEGER NOT NULL DEFAULT 0
    CHECK (quantity_received >= 0 AND quantity_received <= quantity_requested),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'ordered', 'received', 'cancelled')),
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE inventory_movements (
  id TEXT PRIMARY KEY,
  medicine_id TEXT NOT NULL REFERENCES medicines(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  stock_request_id TEXT REFERENCES stock_requests(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  movement_type TEXT NOT NULL CHECK (movement_type IN ('receipt', 'dispense', 'adjustment')),
  quantity_change INTEGER NOT NULL CHECK (quantity_change <> 0),
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE substitution_requests (
  id TEXT PRIMARY KEY,
  prescription_id TEXT NOT NULL REFERENCES prescriptions(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  prescription_item_id TEXT NOT NULL,
  requested_medicine_id TEXT NOT NULL REFERENCES medicines(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  proposed_medicine_id TEXT NOT NULL REFERENCES medicines(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  decision_notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (prescription_item_id, prescription_id)
    REFERENCES prescription_items(id, prescription_id) ON UPDATE CASCADE ON DELETE RESTRICT
);

CREATE TABLE dispensing_records (
  id TEXT PRIMARY KEY,
  prescription_id TEXT NOT NULL REFERENCES prescriptions(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  prescription_item_id TEXT NOT NULL,
  inventory_movement_id TEXT NOT NULL UNIQUE
    REFERENCES inventory_movements(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  quantity_dispensed INTEGER NOT NULL CHECK (quantity_dispensed > 0),
  dispensed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  dispensed_by TEXT NOT NULL DEFAULT 'demo-pharmacist',
  FOREIGN KEY (prescription_item_id, prescription_id)
    REFERENCES prescription_items(id, prescription_id) ON UPDATE CASCADE ON DELETE RESTRICT
);

CREATE INDEX idx_appointments_patient_id ON appointments(patient_id);
CREATE INDEX idx_appointments_doctor_id ON appointments(doctor_id);
CREATE INDEX idx_appointments_scheduled_at ON appointments(scheduled_at);
CREATE INDEX idx_appointments_status ON appointments(status);
CREATE INDEX idx_prescriptions_status ON prescriptions(status);
CREATE INDEX idx_prescription_items_prescription_id ON prescription_items(prescription_id);
CREATE INDEX idx_prescription_items_medicine_id ON prescription_items(medicine_id);
CREATE INDEX idx_inventory_movements_medicine_id ON inventory_movements(medicine_id);
CREATE INDEX idx_inventory_movements_stock_request_id ON inventory_movements(stock_request_id);
CREATE INDEX idx_substitution_requests_prescription_id ON substitution_requests(prescription_id);
CREATE INDEX idx_substitution_requests_status ON substitution_requests(status);
CREATE INDEX idx_stock_requests_medicine_id ON stock_requests(medicine_id);
CREATE INDEX idx_stock_requests_status ON stock_requests(status);
CREATE INDEX idx_dispensing_records_prescription_id ON dispensing_records(prescription_id);
