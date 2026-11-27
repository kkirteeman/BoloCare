CREATE UNIQUE INDEX idx_appointments_patient_session_active
  ON appointments (patient_id, substr(scheduled_at, 1, 10), session)
  WHERE status IN ('scheduled', 'confirmed', 'waiting', 'in_consultation');
