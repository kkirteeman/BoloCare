ALTER TABLE prescriptions ADD COLUMN revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0);
ALTER TABLE prescriptions ADD COLUMN approved_by_doctor_id TEXT REFERENCES doctors(id);
ALTER TABLE prescriptions ADD COLUMN approved_at TEXT;

ALTER TABLE substitution_requests ADD COLUMN decided_by_doctor_id TEXT REFERENCES doctors(id);
ALTER TABLE substitution_requests ADD COLUMN decided_at TEXT;

CREATE INDEX idx_substitution_item_status ON substitution_requests (prescription_item_id, status);
