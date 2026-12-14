# Autopilot AI · Angular milestone 1

Dashboard, YouTube connection and Channels use the approved Materio-styled TailAdmin Angular shell. In the local live build, Studio, Reports and Scheduler remain planned. The distinct static cloud build has sample reports, browser-local trimming and draft planning, and a creator-provided footage/audio rights checklist; it cannot authorize YouTube or upload anything. The local pilot leaves Firebase Hosting, Firestore rules and the existing Windows render task untouched.

## Windows preview

1. Use a clean checkout containing this Angular milestone. Back up your existing local database before updating or trying the live preview.
2. With Node 22, run "cd apps/angular", "npm ci", then "npm run build". Return to the repository root. The TailAdmin source is MIT; notice is in apps/angular/TAILADMIN-LICENSE.md.
3. In the Windows worktree that should hold the YouTube profiles, install existing Python dependencies from apps/api/requirements.txt if needed. OAuth needs the Windows user's Google Desktop client setup from YOUTUBE_SETUP.md. Do not copy the SQLite database, client JSON or credential material to the cloud.
4. Stop any local service already using port 8000 before starting this preview, or choose a new local port and set AUTOPILOT_API_PORT to the same value. From the root run:
   ".\.venv\Scripts\python.exe -m uvicorn apps.api.angular_preview:app --host 127.0.0.1 --port 8000 --no-access-log"
   Use only loopback. Do not run start.ps1 for this preview, expose the port to a network, or deploy this unauthenticated preview to Firebase.
5. Visit http://127.0.0.1:8000/angular/. Select an existing local profile, or add a workspace and profile in Channels. Open YouTube, find Connection controls near the top, choose Connect YouTube then Continue with Google, choose the intended channel and personally approve read-only access. Return to Check connection and then Refresh YouTube data. Confirm channel identity, real totals, newest uploads, and last successful sync against YouTube. If already linked, select the channel and refresh. UI intentionally does not request any permission upgrade.

## Evidence and remaining gates

- Angular production build passed in the isolated build environment with Node 24; Node 22 is the upstream starter requirement.
- 137 Python tests passed, including Angular asset/deep-link delivery, fixture connection/readout, local scope checks, and upload route exclusion.
- Frontend API contract test validates routing, read-only consent URL, proper no-data display, and offline errors.
- Not verified: interactive Windows browser, real Google consent/credentials, or current live YouTube data in this Angular build. The fixture never uses a real channel.
- Next: test on Windows with creator consent; design and validate a Spark-to-worker read-only sync separately before hosted rollout. No authentication shortcuts or paid cloud fallback.

## Studio and publishing constraints already researched

- YouTube URL/trending discovery supplies source metadata, not downloaded media. Clip an authorized file supplied by the creator. Keep a source/ownership/license/attribution record for footage and audio. Missing rights block scheduling.
- Preflight is not YouTube Studio Checks and cannot certify a video against Content ID. Verify YouTube's Checks separately after an explicitly approved private test upload. A later claim remains possible.
- Channel creation starts with an official YouTube handoff and reconnect. Scheduling/publication are disabled in this milestone.

References: https://developers.google.com/youtube/terms/developer-policies · https://support.google.com/youtube/answer/57407 · https://developers.google.com/youtube/create-channel
