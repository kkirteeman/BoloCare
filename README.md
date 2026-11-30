# BoloCare

BoloCare connects reception booking, doctor approval, and pharmacy dispensing through a shared visit record. Use fictional patients for this prototype.

## Run the demo

Start Docker Desktop or Docker Engine with Compose. From the repository root, run:

```sh
docker compose up
```

Open [BoloCare](http://localhost:8080/). Check [API health](http://localhost:8080/api/health) if needed. Both appointment sessions are available today at any hour in the demo. The app starts with a seeded SQLite database and requires zero API keys and zero `.env` files.

## Try one visit

1. In **Reception**, say or type `Book Rahul Verma with Dr. Sharma today afternoon`. Check the booking receipt and use **Download slip** to save it.
2. Select **Open Dr. Sharma’s queue**, then **Open visit** for Rahul. The dictation field is ready. Say or type `Prescribe Cetzine, one tablet once daily after food for three days. Advise rest. Recommend a blood test.` Review the draft and its notes, then save and approve it.
3. In **Pharmacy**, open Rahul’s approved prescription and confirm dispensing. On a fresh demo the Cetzine count goes from **80 to 77**.

With Wispr Flow running locally, use your configured shortcut to insert a spoken command. BoloCare processes the inserted text with a local parser. You can also type commands and press **Enter**, or use the forms.

## Environment variables and API keys

Compose sets its backend values and serves the API under `/api` on the same origin as the frontend. All settings below have defaults for the demo.

| Variable | Purpose and default |
| --- | --- |
| `BOLOCARE_PORT` | Published Docker port, default `8080`. See the [root example](.env.example). |
| `PORT` | Backend listener port, default `3001`. |
| `HOST` | Backend listen address. Compose uses `0.0.0.0` inside the container. Local development defaults to `127.0.0.1`. |
| `DATABASE_PATH` | SQLite path, default `./data/bolocare.sqlite`. Compose stores it in a named volume. |
| `ENABLE_DEMO_RESET` | Compose sets `true` to let users restore the fictional fixtures. |
| `ALLOW_AFTER_HOURS_BOOKING` | Defaults to `true` so both sessions are bookable today. Set to `false` when running the backend directly to use clinic closing times. |
| `FRONTEND_ORIGINS` | Allowed origins for direct browser access to the backend during local development. |
| `VITE_API_BASE_URL` | Frontend build-time API URL. Compose uses `/api`. Local development defaults to `http://localhost:3001/api`. |

See the [backend](backend/.env.example) and [frontend](frontend/.env.example) examples for local settings. Wispr Flow runs independently of the Docker app and its API.

## Stop or reset

Run `docker compose down` to stop the app and retain the database. To restore the sample records, select **Reset demo** and enter `RESET DEMO`.

## Run regression tests

Use Node.js 22.18 or newer and install the backend and frontend dependencies with `npm ci` in each directory. From the repository root, run `npm --prefix backend test` and `npm --prefix frontend test`. The backend suite uses an isolated SQLite database.

To check Fallow with measured coverage, run both suites with `NODE_V8_COVERAGE` set to a fresh directory under `backend/coverage`, then pass that directory to `fallow health --coverage <directory>`.
