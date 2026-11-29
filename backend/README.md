# BoloCare backend foundation

The Express and SQLite backend serves the Reception, Doctor, and Pharmacy workspaces. All seed records are fictional and intended for a local demo.

## Requirements

- Node.js 22.12 or later
- npm (or pnpm)

## Install and run

From this directory:

```powershell
npm install
Copy-Item .env.example .env
npm run dev
```

The API listens on loopback at port 3001 by default. `GET /api/health` checks the SQLite connection. The database is created at `data/bolocare.sqlite` and initialized with versioned SQL migrations and fictional demo records on startup.

To build and run the compiled server:

```powershell
npm run build
npm start
```

Run the backend tests with:

```powershell
npm test
```

Environment variables are `HOST`, `PORT`, `DATABASE_PATH`, `ENABLE_DEMO_RESET`, and comma-separated `FRONTEND_ORIGINS`. The defaults allow local Vite on ports 5173 and 8443. A custom database path disables reset unless explicitly enabled.

## API

- `GET /api/health`
- `GET /api/patients?search=<name-or-phone>`
- `POST /api/patients` with `{ "name", "phone", "age", "sex" }`. A new patient returns `201`; a duplicate phone returns the existing patient with `200` and `created: false`.
- `GET /api/patients/:id`
- `PUT /api/patients/:id` with `{ "name", "phone", "age", "sex", "expectedUpdatedAt" }` edits the existing record. Set `expectedUpdatedAt` to the record’s `updatedAt`. A changed record or a phone number used by another patient returns `409`.
- `GET /api/doctors?date=YYYY-MM-DD`
- `GET /api/doctors/:id?date=YYYY-MM-DD`
- `GET /api/appointments?patientId=&doctorId=&date=YYYY-MM-DD`
- `POST /api/appointments` with `{ "patientId", "doctorId", "date", "session" }`
- `GET /api/appointments/:id`
- `PATCH /api/appointments/:id` with `{ "status": "confirmed|cancelled|completed|..." }`
- `POST /api/appointments/:id/cancel`
- `POST /api/appointments/:id/reschedule` with `{ "doctorId", "date", "session" }`
- `GET /api/workflow` for prescriptions, inventory, substitutions, and supply requests
- `PUT /api/appointments/:id/prescription` to save or update a draft, with its current revision
- `DELETE /api/prescriptions/:id/draft` and `POST /api/prescriptions/:id/approve`
- `POST /api/prescriptions/:id/items/:itemId/substitutions` and `POST /api/substitutions/:id/decision`
- `POST /api/prescriptions/:id/dispense` with the explicitly confirmed item and medicine IDs
- `POST /api/stock-requests` and `POST /api/stock-requests/:id/receive`
- `POST /api/demo/reset` with `{ "confirmation": "RESET DEMO" }` when enabled

The OPD uses the existing queue-based sessions (`9 AM–1 PM` and `1 PM–6 PM`), not fixed 30-minute slots. Multiple patients can join a doctor’s session queue; an active patient cannot be booked twice in the same session/date. Appointment dates and session start times are stored in India Standard Time. Validation, missing records, unavailable sessions, and conflicting bookings return JSON error messages with appropriate HTTP status codes.

## Initial schema

The initial migration creates `patients`, `doctors`, `appointments`, `prescriptions`, `prescription_items`, `medicines`, `inventory_movements`, `substitution_requests`, `stock_requests`, and `dispensing_records`, plus indexes and foreign-key constraints. The next migration prevents an active patient from being booked twice in the same OPD session/date. Migration versions are tracked in `schema_migrations`.

The workflow migration adds draft revisions and records the assigned doctor for approval and substitution decisions. Dispensing commits stock changes and movement records together and marks the visit complete. The default UI uses this local API. Its role selector simulates staff and does not authenticate users, so keep the demo local and use only fictional data.
