# Autopilot AI: Firebase Spark + Windows worker

This is the zero-cloud-bill alternative to the Blaze hosted pilot. The dashboard and one status record use Firebase Hosting, Authentication and Firestore on **Spark**. A worker on your Windows laptop claims requests over outbound HTTPS. No inbound port, Cloud Run, cloud file storage, credits, paid generation or YouTube publishing. Windows must be awake, signed in and online; an unclaimed job waits. Raw and rendered video stay on disk, and signed-in dashboard users see only the latest request's filename, status and local output location.

## 1. Prepare a dedicated Spark project once

1. In Firebase Console, create or choose a dedicated project explicitly on **Spark**. Leave Google Analytics off if not needed. Do not link a Cloud Billing account. Do not use an existing application's Firestore project: deploying the rules below replaces default-database rules.
2. Enable Google and Email/Password under Authentication → Sign-in method. Use the future Hosting domain as an authorized domain for Google sign-in; verify the existing default `<PROJECT_ID>.firebaseapp.com` domain or add `<PROJECT_ID>.web.app` if needed.
3. Create the **default** Firestore database in Production mode and do not enable paid features. Using the Firebase CLI as the project owner, from this branch run:
   ```powershell
   firebase deploy --config firebase.spark.json --project <PROJECT_ID> --only firestore:rules,hosting
   ```
   Do not use `firebase.json` or App Hosting for this release. Hosting publishes only the dashboard shell. Firestore rules deny private data until the next step.
4. At the Hosting URL, sign in with your Google account once. The desk will say the account isn't approved yet. In Authentication → Users, copy your **Google user UID**. Add a **separate dedicated** Email/Password worker user (unique strong password, not your Google account password) and copy its UID. In Firestore Data, create collection `spark`, document `access`, with two string fields: `owner` = Google UID and `worker` = dedicated worker UID. Do not create `spark/current` manually. Arbitrary accounts have no access. Reload the Hosting page and verify it shows “Nothing queued yet”; verify another account is denied.

## 2. Pair Windows

From the Windows project directory on this branch, using the existing project Python virtual environment and FFmpeg/FFprobe on PATH:

```powershell
.\.venv\Scripts\python.exe -m pip install -r apps/api/requirements.txt
.\.venv\Scripts\python.exe -m spark.worker pair --project <PROJECT_ID> --api-key <FIREBASE_WEB_API_KEY> --email <DEDICATED_WORKER_EMAIL>
```

The web API key is available in Firebase Project settings or at `https://<PROJECT_ID>.web.app/__/firebase/init.json`; it is not a server key. The prompt asks for the dedicated worker password locally. Windows encrypts the refresh token with DPAPI under the current account; never copy or commit `data/spark-worker.json`. No service account key is needed.

Start a visible worker first so you can see any errors:
```powershell
.\.venv\Scripts\python.exe -m spark.worker run
```
After proving one run, stop that foreground worker and install the per-user Windows Task Scheduler entry:
```powershell
.\scripts\install-spark-worker.ps1
```
To pause use `Stop-ScheduledTask -TaskName 'Autopilot AI Spark Worker'`; to remove startup use `Unregister-ScheduledTask -TaskName 'Autopilot AI Spark Worker' -Confirm:$false`. To revoke cloud access, delete/disable the dedicated Auth user **and** remove its UID from `spark/access`.

## 3. Run a real acceptance test

1. With the worker stopped, copy a finished, owned MP4 to `media/raw/spark/` (2 seconds to 30 minutes, ≤512 MiB, 3840 pixels per side max). Use a simple filename like `match-highlights.mp4`.
2. From the Hosting page, enter the filename, confirm your footage rights, then queue the draft. Confirm **Waiting for Windows** and that a second request cannot replace it.
3. Start the worker and see **Draft ready on Windows**. Open the displayed file under `media/output/spark/` on the laptop and verify playback and sound. It exports up to the first 20 seconds, padded to 720×1280 (30 fps). This is a pipeline test, not highlight detection.
4. Verify the next job with a nonexistent filename fails safely. In an interrupted render, wait ten minutes before submitting a replacement. This intentionally does not auto-retry an ambiguous result.
5. This pilot keeps one cloud request at a time and does not sync media or older jobs. The idle worker reads once a minute, with backoff on errors; Spark quotas apply and can pause service, not start paid usage. Private playback in the hosted dashboard, recurring content creation, Analytics and publishing are not in this slice.

See [Firebase pricing plans](https://firebase.google.com/docs/projects/billing/firebase-pricing-plans) and [Firebase Hosting quotas](https://firebase.google.com/docs/hosting/usage-quotas-pricing).

## Offline development checks

```
python -m unittest discover -s tests -v
firebase emulators:exec --config firebase.spark.json --project demo-autopilot-spark --only auth,firestore "python -m unittest discover -s tests -p test_spark_emulator.py -v"
python -m playwright install chromium
python scripts/spark_browser_smoke.py
```

The browser test replaces Firebase calls with local test doubles. The emulator test separately exercises real rules, role separation and the worker's Firestore REST writes. Neither verifies a real Google sign-in or Windows Task Scheduler.
