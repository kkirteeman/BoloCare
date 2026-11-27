# BoloCare backend foundation

This is a separate Express + TypeScript API and SQLite database. It does not modify or replace the existing React frontend or its Supabase integration. All included patient and appointment records are fictional demo data.

## Requirements

- Node.js 22 or later
- npm (or pnpm)

## Install and run

From this directory:

```powershell
npm install
Copy-Item .env.example .env
npm run dev
```

The API listens on `http://localhost:3001` by default. `GET /api/health` checks both the API and its SQLite connection. The database is created at `data/bolocare.sqlite` and initialized with versioned SQL migrations and fictional demo records on startup.

To build and run the compiled server:

```powershell
npm run build
npm start
```

Run the backend tests with:

```powershell
npm test
```

Environment variables are `PORT`, `DATABASE_PATH`, and comma-separated `FRONTEND_ORIGINS`. The defaults allow the existing Vite dev server on port 8443. No secrets are required for this local demo.

## API

- `GET /api/health`
- `GET /api/patients?search=<name-or-phone>`
- `POST /api/patients` with `{ "name", "phone", "age", "sex" }`. A new patient returns `201`; a duplicate phone returns the existing patient with `200` and `created: false`.
- `GET /api/patients/:id`
- `GET /api/doctors?date=YYYY-MM-DD`
- `GET /api/doctors/:id?date=YYYY-MM-DD`
- `GET /api/appointments?patientId=&doctorId=&date=YYYY-MM-DD`
- `POST /api/appointments` with `{ "patientId", "doctorId", "date", "session" }`
- `GET /api/appointments/:id`
- `PATCH /api/appointments/:id` with `{ "status": "confirmed|cancelled|completed|..." }`
- `POST /api/appointments/:id/cancel`

The OPD uses the existing queue-based sessions (`9 AM–1 PM` and `1 PM–6 PM`), not fixed 30-minute slots. Multiple patients can join a doctor’s session queue; an active patient cannot be booked twice in the same session/date. Appointment dates and session start times are stored in India Standard Time. Validation, missing records, unavailable sessions, and conflicting bookings return JSON error messages with appropriate HTTP status codes.

## Initial schema

The initial migration creates `patients`, `doctors`, `appointments`, `prescriptions`, `prescription_items`, `medicines`, `inventory_movements`, `substitution_requests`, `stock_requests`, and `dispensing_records`, plus indexes and foreign-key constraints. The next migration prevents an active patient from being booked twice in the same OPD session/date. Migration versions are tracked in `schema_migrations`.

Reception patient and appointment operations use the Express API. Doctor and Pharmacy frontend workflows remain on their existing implementation and have not yet been integrated with these endpoints. Supabase files and configuration remain untouched.
