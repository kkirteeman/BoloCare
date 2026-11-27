# BoloCare

BoloCare is a clinic application with an existing React 19, Vite, and TypeScript frontend and an Express, TypeScript, and SQLite backend. The reception patient registration and appointment booking flows use the backend API. SQLite remains the system of record for those API operations.

## Run with Docker

Requirements: Docker Engine or Docker Desktop with the Compose plugin. No external API keys are needed to build or start the services.

From the repository root:

```sh
docker compose up --build
```

- Frontend: <http://localhost:5173>
- Backend health and SQLite check: <http://localhost:3001/api/health>

Stop the services with `docker compose down`. The named `bolocare-data` volume keeps the backend database (`backend/data/bolocare.sqlite` in a local run; `./data/bolocare.sqlite` in the backend container) when containers are stopped or recreated. To remove the database intentionally, use `docker compose down --volumes`.

The frontend sends browser requests to `http://localhost:3001/api`; the backend allows the Docker frontend origin. Compose waits for the backend health check before starting the frontend.

## Local development

Use Node.js 22 and npm. In one terminal:

```sh
cd backend
npm ci
npm run dev
```

In another terminal:

```sh
cd frontend
npm ci
npm run dev -- --host 0.0.0.0 --port 5173
```

The backend reads `PORT`, `DATABASE_PATH`, and comma-separated `FRONTEND_ORIGINS`. Copy `backend/.env.example` to `backend/.env` for local overrides. The frontend accepts `VITE_API_BASE_URL`; see `frontend/.env.example`.

## Checks

Backend tests:

```sh
cd backend
npm test
```

Frontend production build:

```sh
cd frontend
npm run build
```

## Repository and patient data

Do not commit `.env` files, private credentials, SQLite files, or real patient information. The ignore rules cover local databases and environment files; `.env.example` files contain only non-secret defaults. Treat any test or demo records as fictional and do not add real patient information to the repository.
