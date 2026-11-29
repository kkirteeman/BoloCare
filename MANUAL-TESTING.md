# BoloCare manual test guide

**Use the Docker build for sign-off.** Use fictional records and run the checklist in order so the expected stock counts line up. Mark a box only after observing its expected result.

## 1. Start with a clean Docker run

1. Start Docker Desktop. Open PowerShell in the BoloCare folder containing `docker-compose.yml`.
2. To test alongside the existing preview or demo, start a separate Compose project. Use a new project name if `bolocare-qa` already has data. Keep using the same PowerShell window for the Docker commands below.

   ```powershell
   $env:BOLOCARE_PORT = "8081"
   docker compose -p bolocare-qa up --build -d
   docker compose -p bolocare-qa ps
   ```

3. Open [BoloCare](http://localhost:8081/) and the [API health endpoint](http://localhost:8081/api/health).

- [ ] Both services run and the backend shows **healthy**. The health endpoint returns JSON with `"status":"ok"`.
- [ ] **Reception** loads without credentials. On the same page in a fresh database, **Patients** lists four records, **Appointments** lists Priya Menon’s seeded visit, and the **Medicine inventory** section of **Pharmacy** lists Cetzine **80**, Crocin 500 **0**, Calpol 500 **40**, and Zosert 50 **30**.
- [ ] Check the sidebar clock against the current India date and time. Use **tomorrow** for new bookings so today’s sessions closing in IST does not affect the outcome. Tomorrow’s visits appear in **Appointments** and the matching **Queue date**.

If startup fails, run `docker compose -p bolocare-qa logs --tail=80 backend frontend` and save the error with your test notes.

## 2. Reception

Use **QA Mira Shah**, phone **0000000987**, age **29**, sex **Female**.

- [ ] Open **Reception**. Check that appointment totals, the appointment list, and the patient directory are on one page. Filter appointments and search patients separately. Check that the header shows the staff profile and clock, and the page has no sidebar.
- [ ] In **Patients**, search for **Rahul** and confirm both seeded Rahul records appear. Search for **9000000201** and confirm only Rahul Verma appears. A nonsense search shows an empty result, and clearing search restores the list.
- [ ] Open **Register patient**. Try an incomplete form, a short phone number, and an age above 120. Each attempt explains what to fix and creates no record.
- [ ] Enter Mira’s valid details and click **Register & continue**. The booking form opens with her details. Close that form and search the directory. Exactly one Mira record exists and she has no appointment yet.
- [ ] Try registering a different name with Mira’s phone. The form flags the existing record. After closing it, check that the original record and patient count are intact.
- [ ] Use **Edit** on Mira, change her age to **30**, save, and reload. **History** still opens the same patient. Try changing her phone to Rahul Verma’s before leaving this step. The duplicate edit should be rejected, leaving Mira’s number intact.
- [ ] Use Mira’s **Book** button. Choose **Dr. Sharma**, **tomorrow**, and **1 PM–6 PM**. Click **Review appointment**, verify the patient and schedule, use **Back to edit** once, then confirm. **Download slip** produces a text file with the correct patient, doctor, date, and session.
- [ ] From the confirmation, click **Go to doctor’s queue**. Dr. Sharma and the booked date are selected and Mira appears once. Switch to Dr. Iyer and verify she disappears from that queue. Switch back and check that she returns.
- [ ] In **Reception → Appointments**, choose **Dictate booking** and try to book Mira again for the same date and session with a different doctor. Confirm that the attempt is refused and only one active appointment remains. Check that **Booked** and the search field show the expected row.
- [ ] On the original appointment, **Reschedule** to **9 AM–1 PM** on the same date. Verify the new session on the slip, the appointments list, and **Patients → History**. The old time must disappear from the active list. Try **Cancel** once and decline the prompt, then cancel and confirm. The original appointment appears as **Cancelled** and leaves the doctor’s queue.

## 3. Commands and real Wispr Flow

Reception opens with the booking field focused. Use **Dictate booking** to reopen it after hiding it. Doctors use **Dictate** inside an editable visit, and Pharmacy uses the field in **Prescriptions**. Type the first tests one at a time and press **Enter** or click **Submit**. A full paste or dictation insertion can submit on its own, so wait for the result before pressing Enter.

- [ ] In Reception, enter `Confirm booking` on its own, then `Book Nobody Example with Dr. Sharma tomorrow morning`. Both ask for more information or report that there is no match. Neither creates a booking.
- [ ] Enter `Book QA Mira Shah with Dr. Sharma tomorrow`. Verify the review shows the right patient, doctor, date, and an available session. Try **Edit details** and verify the form is prefilled, then close it and run the command again. Try **Cancel** on the review and verify there is no new booking. Run it once more, then enter `Confirm booking`. Exactly one new booking appears. Leave this visit active for the prescription test.
- [ ] Enter `Register QA Dev Rao and book an appointment with Dr. Iyer tomorrow afternoon`. Supply **0000000988**, **31**, then **Male** as the app asks for the missing fields. Verify that it creates one patient and one booking for the correct doctor, date, and session. Keep this visit for the draft-deletion check.
- [ ] With **Wispr Flow running** on the recording computer, switch to Reception and dictate without clicking the pre-focused booking field `Book Sana Khan with Dr. Sharma tomorrow afternoon` using your configured shortcut. Wait for the actual transcript to land. A complete command can book immediately, so check the booked card and verify that the visit appears exactly once. Keep Sana’s visit for the substitution test.
- [ ] In the doctor and pharmacy tests below, speak at least one command through Wispr Flow too. Record what you said, whether the transcription arrived intact, and what happened. Repeat after closing Wispr Flow using typed input to verify the workflow still works without dictation.

## 4. Doctor and Pharmacy handoff

Use **Mira’s active visit** for this pass. The example prescription is a fixture for the demo.

- [ ] Go to **Doctor → Patients**, select **Dr. Sharma** and tomorrow’s date, then click **Open visit** for Mira. Confirm her details match the booked visit. Check that **Waiting** includes the booked visit, and that searching for the doctor’s name returns no patient matches. Clear the date to see visits across dates. In **Dictate**, try an unknown medicine and check that the app asks for the exact medicine without adding a line.
- [ ] Dictate `Prescribe Cetzine, one tablet once daily after food for three days`. Check medicine, dosage, frequency, food instructions, duration, and **Qty 3** in the editor. Use **Add medicine** and **Remove medicine** on a spare line. Change the duration to **4 days** and verify **Qty 4**, then change it back to **3 days** and verify **Qty 3** again.
- [ ] Enter sample text in **Precautions & advice** and **Recommended tests**. Try saving with a blank duration and check that the draft is refused. Restore **3 days** and **Save draft**. Close and reopen Mira’s visit from **Doctor → Patients** and check the line and notes survived. Switch to Pharmacy and verify Mira’s draft is absent there.
- [ ] Reopen the draft as Dr. Sharma, edit a note, and check that **Approve prescription** stays disabled until you save again. Open the approval dialog, check the quantities and notes, then use **Back to review**. Confirm it stays a draft. Reopen the dialog and click **Approve & send to pharmacy**. The approved prescription is read-only, appears in Pharmacy, and blocks reception cancellation while the approved prescription is unresolved.
- [ ] For **QA Dev Rao**, switch to Dr. Iyer and open his consultation. Save a separate test draft and try **Delete draft**. Decline the first prompt, then confirm it. Check that reopening his visit shows an empty prescription and never appears in Pharmacy.
- [ ] In **Pharmacy**, dictate `Check availability of Cetzine`. The app reports **80** and filters **Medicine inventory** to Cetzine while keeping the selected prescription. With two or more prescriptions, check that **Previous** and **Next** change the selected patient and stop at either end. Search for Crocin 500 and verify that it is **Out of stock**. Clear the search and check that the other medicines return.
- [ ] In Pharmacy’s command box, enter or dictate `Dispense prescription for QA Mira Shah`. The confirmation must list Mira and **Cetzine, Qty 3**. Use **Back to review**, then verify the stock stays at **80**. Open **Confirm dispensing** from Mira’s prescription and choose **Confirm & update stock**. Check **Dispensed**, Cetzine **77**, and Mira’s visit under **Reception → Appointments → Completed**. Reopen or reload the prescription and verify you cannot deduct stock again.

## 5. Substitutions and stock receipts

- [ ] For **Sana Khan**, use Dr. Sharma’s queue on the booked date. Create, save, and approve a demo draft using `Prescribe Crocin 500, one tablet once daily for two days`. In the **Prescriptions** section of Pharmacy, confirm that dispensing is blocked and **Request approval for Calpol 500** is offered. The request must identify Sana, Crocin 500, Calpol 500, and **Qty 2**.
- [ ] While the request is **Pending**, dispensing stays blocked. In **Substitution requests** on the Doctor’s **Patients** page, switch to Dr. Iyer and verify Sana’s request is absent. Switch to Dr. Sharma, reject it, and check **Decision history**. Back in Pharmacy, the rejected request must still block dispensing while Crocin remains out of stock.
- [ ] Request Calpol 500 again, approve it as Dr. Sharma, then return to Pharmacy. The dispensing confirmation lists **Calpol 500, Qty 2**. Confirm once. Crocin stays at **0**, Calpol drops from **40 to 38**, and Sana’s appointment is **Completed**.
- [ ] From Pharmacy, enter `Request five tablets of Cetzine`. The form should prefill Cetzine and **5**. Cancel once and verify that no supply request appears. Run it again and select **Create supply request**. Verify the request is **Pending** and Cetzine stays at **77**.
- [ ] In **Supply requests**, use **Confirm receipt**. Decline the first prompt and check that stock is still **77**. Confirm once. The request becomes **Received**, Cetzine goes to **82**, and the receipt action is no longer offered for that request.

## 6. UI and recovery

- [ ] On the desktop and at a phone width around **390 px**, check all three roles. Primary navigation, search, dialog buttons, and table actions remain reachable. Wide tables can scroll inside their panels. The page itself should fit the viewport.
- [ ] With the keyboard, check visible focus, **Enter** on a primary button, and **Tab** and **Shift+Tab** inside a modal. **Escape** closes an idle modal and returns focus to its opener. Check that **Help** shows examples for all three roles.
- [ ] Open a second tab. Open **Edit** for Mira in both tabs, save a different age in the first tab, then try to save the old form in the second. Expect a stale-record error. Reopen the editor and confirm the first tab’s change is intact.
- [ ] Reload and check Mira’s edited record, the cancelled visit, both completed visits, both dispensing records in Pharmacy, and the **82 Cetzine / 38 Calpol / 0 Crocin** inventory.
- [ ] Stop the QA backend with `docker compose -p bolocare-qa stop backend`, then reload the browser. Look for **Clinic API unavailable** and **Retry**. Run `docker compose -p bolocare-qa start backend`, wait for **healthy**, then click **Retry**. The records and stock counts should reappear.
- [ ] Run `docker compose -p bolocare-qa down`, then `docker compose -p bolocare-qa up --build -d`. Verify the persisted changes again.
- [ ] After recording evidence, use **Reset demo** in the QA copy. The button stays disabled for incorrect text. Cancel the first attempt. Then enter `RESET DEMO` and click **Restore demo data**. Verify the four seed patients, Priya’s single appointment, empty prescriptions and supply requests, and original inventory counts. Stop the QA project with `docker compose -p bolocare-qa down`.

## Sign-off

Record the build or commit, browser, viewport, and whether each command was typed or spoken. For each failure, capture the role and page, patient and booking date, exact steps or transcript, expected result, actual result, and a screenshot. Use **Pass**, **Fail**, or **Blocked**.

Treat startup failures, incorrect patient or medicine details, duplicate bookings or deductions, and data loss as release blockers. Re-run the full Reception → Doctor → Pharmacy journey after fixing any of them. The later reviewer check should repeat Docker startup from the exact GitHub revision you plan to submit, then follow the README’s walkthrough.
