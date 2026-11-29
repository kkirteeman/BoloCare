# <img src="frontend/public/favicon.png" width="32" height="32" alt="" /> BoloCare

BoloCare is a voice-first clinic workflow prototype for receptionists, doctors, and pharmacists. The React frontend and Express API share one SQLite database for patients, OPD bookings, prescriptions, substitutions, and inventory.

**Demo data, Not for clinical use.** Use fictional records only. Role switching simulates clinic staff in the local demonstration.

## Run with Docker

Requirements: Docker Engine or Docker Desktop with the Compose plugin and port 8080 available. The first run builds the images and downloads their dependencies. No `.env` file, API keys, database setup, or local Node.js installation is required.

From the repository root:

```sh
docker compose up
```

- Main screen: <http://localhost:8080>
- API health and SQLite check: <http://localhost:8080/api/health>

Stop the services with `docker compose down`. The named `bolocare-data` volume keeps the backend database (`backend/data/bolocare.sqlite` in a local run; `./data/bolocare.sqlite` in the backend container) when containers are stopped or recreated. To remove the database intentionally, use `docker compose down --volumes`.

The app and API share the published port. Compose starts the frontend once the API and database are healthy. If port 8080 is occupied, set `BOLOCARE_PORT` as shown in `.env.example`. After editing the source, use `docker compose up --build` to refresh existing images.

## Local development

Use Node.js 22.12 or later and npm. In one terminal:

```sh
cd backend
npm ci
npm run dev
```

In another terminal:

```sh
cd frontend
npm ci
npm run dev -- --host 127.0.0.1 --port 5173
```

See the examples in `backend/.env.example` and `frontend/.env.example` for optional overrides. Reset Demo is enabled for the default database and in Compose. For a custom database path, enable it explicitly with `ENABLE_DEMO_RESET=true` only when that database contains fictional demo records.

## Demo walkthrough

1. Open BoloCare in two tabs. In one, open **Doctor → Patient queue** for Dr. Sharma. In Reception, dictate **Rohan Mehra is here for the first time. He’s 30, male, and his phone number is 00000 09852. He’d like to see Dr. Sharma this afternoon.** An available, fully specified visit is booked automatically. The receipt shows the details and offers **Edit patient** and **Reschedule visit**. The doctor’s queue updates within a few seconds for the selected day. When the requested session is closed, review the suggested date and say **Yes** to accept. Select that date on the doctor dashboard to see future visits.
2. Open that visit and dictate **Prescribe Cetzine, one tablet once daily after food for three days**. Review or correct the draft that appears, save it, and approve it.
3. Switch to Pharmacy and dictate **Check availability of Cetzine**. Then dictate **Dispense prescription for Rahul Verma** (or the fictional name you registered). Review the medicine and quantity and confirm dispensing. Check that the stock went from 80 to 77 on a fresh demo.
4. Refresh to verify the same records and quantities. Use **Reset demo** and enter `RESET DEMO` to restore the fixtures.

BoloCare focuses the **Voice command** field when you open the app. With the Wispr Flow desktop app running, hold your Flow shortcut while speaking (**Ctrl + Win** by default on Windows). Release the shortcut and BoloCare processes the inserted transcript. If you moved to another control, click the field before dictating. Use **Enter** or **Process request** when typing or editing a command. BoloCare receives text from the desktop app and requires no speech API key or browser microphone permission. Use the **Reception**, **Doctor** and **Pharmacy** buttons at the top to switch workspaces.

Additional pharmacy commands include **Request 20 additional units of Cetzine**, which opens a stock request for review. For out-of-stock prescriptions, the pharmacy can propose a matching candidate from the demo catalogue. The assigned doctor must approve the exact medicine before the pharmacist can confirm dispensing.

## Checks

Backend tests:

```sh
cd backend
npm test
```

Frontend production build:

```sh
cd frontend
npm run typecheck
npm run format:check
npm run build
```

## Repository and patient data

Do not commit `.env` files, private credentials, SQLite files, or real patient information. The ignore rules cover local databases and environment files; `.env.example` files contain only non-secret defaults. Treat any test or demo records as fictional and do not add real patient information to the repository.
