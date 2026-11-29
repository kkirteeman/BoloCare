# <img src="frontend/public/favicon.png" width="32" height="32" alt="" /> BoloCare

BoloCare connects patient booking, prescription approval, and dispensing in one clinic workflow.

Use fictional records for the demo.

## Run the demo

Install Docker Desktop or Docker Engine with Compose. From the repository root, run:

```sh
docker compose up --build
```

Open [BoloCare on localhost:8080](http://localhost:8080). The demo starts with sample patients, doctors, and medicines. No API keys are required.

## Try one visit

1. In the **Patients** section of Reception, find **Rahul Verma** and select **Book**. Choose **Dr. Sharma** and an available date and OPD session. Review and confirm the appointment.
2. Select **Go to doctor’s queue** and open Rahul’s visit. Under **Dictate**, enter `Prescribe Cetzine, one tablet once daily after food for three days`. Review the draft, save it, and approve it.
3. In the **Prescriptions** section of Pharmacy, open Rahul’s approved prescription and confirm dispensing. In **Inventory**, Cetzine drops from **80 to 77** on a fresh demo.

With Wispr Flow running, open Reception and use your shortcut. The booking field is already focused. To type a request, press **Enter** when you finish.

## Stop or reset

Run `docker compose down` to stop the app and keep the data. To restore the sample records, choose **Reset demo** and enter `RESET DEMO`.
