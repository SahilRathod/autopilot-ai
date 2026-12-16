# Autopilot AI · Angular milestone 1

Dashboard, YouTube connection and Channels use the approved Materio-styled TailAdmin Angular shell. The Windows build also has a read-only YouTube Analytics report. Studio supports a local timeline editor and recent public YouTube reference search. The live upload scheduler remains planned in this build. The distinct static cloud build has sample reports, browser-local trimming and draft planning, and a creator-provided footage/audio rights checklist; it cannot authorize YouTube or upload anything. The local pilot leaves Firebase Hosting, Firestore rules and the existing Windows render task untouched.

## Windows preview

1. Use a clean checkout containing this Angular milestone. Back up your existing local database before updating or trying the live preview.
2. With Node 22.22.3 or newer in the 22.x line, run "cd apps/angular", "npm ci", then "npm run build". Return to the repository root. The TailAdmin source is MIT; notice is in apps/angular/TAILADMIN-LICENSE.md.
3. In the Windows worktree that should hold the YouTube profiles, install existing Python dependencies from apps/api/requirements.txt if needed. OAuth needs the Windows user's Google Desktop client setup from YOUTUBE_SETUP.md. Do not copy the SQLite database, client JSON or credential material to the cloud.
4. Stop any local service already using port 8000 before starting this preview, or choose a new local port and set AUTOPILOT_API_PORT to the same value. From the root run:
   ".\.venv\Scripts\python.exe -m uvicorn apps.api.angular_preview:app --host 127.0.0.1 --port 8000 --no-access-log"
   Use only loopback. Do not run start.ps1 for this preview, expose the port to a network, or deploy this unauthenticated preview to Firebase.
5. Visit http://127.0.0.1:8000/angular/. Select an existing local profile, or add a workspace and profile in Channels. Open YouTube, find Connection controls near the top, choose Connect YouTube then Continue with Google, choose the intended channel and personally approve read-only access for YouTube channel data and Analytics together. Return to Check connection and then Refresh YouTube data. Confirm channel identity, real totals, newest uploads, and last successful sync against YouTube. If already linked, select the channel and refresh.

6. For Reports, enable YouTube Analytics API for the Google Cloud project that owns the Desktop client if it is not already enabled. New connections already request read-only Analytics with channel access. In Reports, choose **Load 28-day report**. An older channel-only connection can add Analytics once with **Authorize read-only Analytics** then **Check permission and load report**. Existing Analytics authorizations are unchanged. Autopilot doesn't renew write-capable grants on this screen. The report requests views, watch time, average view duration/percentage, and subscriber changes. Results can lag, and a missing value is not zero.

7. In Studio, search for a topic and choose 7 or 30 days. Results are recent public YouTube references ranked by view count, not a trend forecast. Links do not download media or grant reuse rights.

## Dashboard and YouTube

Dashboard is the channel overview: refresh public totals, then jump to Reports or Studio. YouTube is where you connect or disconnect, sync the selected profile, and inspect recent uploads. Both views share the same live snapshot without duplicating the uploads table or totals cards.

**Reports → Compare two weeks** requests native YouTube Analytics values for Shorts and on-demand videos in two equal seven-day Pacific windows. It does not calculate a growth score or combine daily percentages. A window with missing reporting dates is labeled incomplete; none of this data is sent to a script provider. Channels links to YouTube Studio and YouTube's own channel list; creation and account changes are completed there.

In **YouTube → Sync YouTube data**, the library shows up to 50 uploads from the selected channel. Search titles, filter by visibility and video date, or sort the fetched rows. Open **Details** for the full description, tags, video ID, duration, metrics, and available YouTube metadata. The inspector sits beside the table on desktop and opens as a dialog on smaller screens. A missing thumbnail or value is not replaced with invented data. **Connection settings** contains the existing Google consent and disconnect controls; video details are read-only.

## Timeline-first local Studio

1. Select the local workspace and channel profile. Put footage you own or have permission to use in the repository’s `media/raw` directory. Use a browser-compatible MP4 or WebM and ensure FFmpeg and FFprobe are on PATH for the preview process.
2. Open **Studio → Local editor** and register the filename. Play or scrub the source, mark the in/out points or enter the times directly, then play the selection to check it. Choose one range of 0.1–120 seconds and a vertical or landscape export.
3. Confirm your footage rights and select **Render local MP4**. Source audio is excluded; this declaration is not an automated copyright check.
4. When ready, reopen or save the MP4 under **Saved exports**, including after reload. The preview processes only approved local Studio jobs; no upload starts. Do not retry while another encoder still owns an unresolved export claim.

Manual selections survive scene rescans. The renderer verifies the original source’s fingerprint and refuses changed footage. The selected channel profile scopes the local asset and export lists. The editor requires the same local preview; do not expose it on a network or copy local creator data into the hosted demo.

**Studio → Script drafts** creates an offline template from a topic you enter. Prepare the title and hook, write the outline and script, then save and review the exact revision. A reviewed copy is locked and can be opened as a guide beside the local editor without changing footage or starting a render. This template workflow does not use a generative model or a paid API.

## Scheduler: local planning

Open **Scheduler** after making a local MP4 and linking its intended YouTube channel. Review the ready export in Draft, enter a title and future local date/time, and confirm video and audio rights. The preview converts the displayed browser time to UTC, and the local plan records private visibility, the linked channel, and the export fingerprint. You can reopen or cancel the plan. **Nothing is queued or uploaded by a local plan**; Uploaded and Failed do not show fabricated events. This does not make any Google permission change or replace YouTube's copyright checks.

## Component library

Angular Material 22.1.4 matches the starter’s Angular CDK 22.1.4. Studio search and Reports use Material buttons and labeled progress bars. Component colors and spacing are scoped to the existing Materio-style shell. Dashboard metric icons are inline SVGs and need no external font. No second dashboard theme is loaded.

## Evidence and remaining gates

- Angular production build passed in the isolated build environment with Node 24; Node 22 is the upstream starter requirement.
- 139 Python tests passed, including Angular asset/deep-link delivery, fixture connection/readout, local scope checks, and upload route exclusion.
- Frontend checks: run `node qa/youtube-contract.cjs` and `node qa/reports-state.cjs` from `apps/angular`. These cover read-only scopes, missing/zero data, provider failure, and late responses after switching profiles.
- Not verified: interactive Windows browser, real Google consent/credentials, or current live YouTube data in this Angular build. The fixture never uses a real channel.
- Next: test on Windows with creator consent; design and validate a Spark-to-worker read-only sync separately before hosted rollout. No authentication shortcuts or paid cloud fallback.

## Studio and publishing constraints already researched

- YouTube URL/trending discovery supplies source metadata, not downloaded media. Clip an authorized file supplied by the creator. Keep a source/ownership/license/attribution record for footage and audio. Missing rights block scheduling.
- Preflight is not YouTube Studio Checks and cannot certify a video against Content ID. Verify YouTube's Checks separately after an explicitly approved private test upload. A later claim remains possible.
- Channel creation starts with an official YouTube handoff and reconnect. Scheduling/publication are disabled in this milestone.

References: https://developers.google.com/youtube/data/reference/rest/v3/search/list · https://developers.google.com/youtube/terms/developer-policies · https://support.google.com/youtube/answer/57407 · https://developers.google.com/youtube/create-channel

### Experimental private upload review
The Scheduler side inspector can review and approve an exact file in an isolated pilot.
It is unavailable by default. The Angular preview doesn't start the upload worker or
grant upload permission. A local plan is not a private transfer, and a private transfer
never schedules a public release. See SCHEDULER_PRIVATE_QA.md for the offline test scope
and remaining Windows / YouTube acceptance.
