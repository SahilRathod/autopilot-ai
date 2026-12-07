# Autopilot hosted pilot

This adds the first slice from the Firebase plan without changing the Windows app. **One approved Firebase user can submit an owned MP4 up to 32 MiB.** An IAM-only FastAPI service issues an expiring, size-limited upload form for one private object and validates the committed generation. A one-shot worker renders **the first 20 seconds or less** into a 720×1280 letterboxed draft; this is a pipeline smoke test, not AI highlight detection. Only the owner can request a five-minute preview URL. No YouTube credentials, uploads, public publishing, analytics, or paid generation are used.

## Files and config

| Component | Where | Configuration |
| --- | --- | --- |
| Next.js Firebase App Hosting backend | `apps/web`, route `/hosted` | Server runtime variables `AP_HOSTED_API_URL` (Cloud Run origin only), `AP_FIREBASE_PROJECT`, `AP_AUTH_API_KEY`, `AP_AUTH_DOMAIN`, `AP_AUTH_APP_ID`. Only the Firebase web config is passed to the browser. |
| FastAPI service | `hosted/Dockerfile`, default entry point | `AP_FIREBASE_PROJECT`, `AP_MEDIA_BUCKET`, `AP_MEDIA_SIGNER` (service account email), `AP_PILOT_UID`. Use Firebase Auth with approved UID, never an emulator on Cloud Run. |
| FFmpeg Job | Same image, override command `python`, args `-m,hosted.worker` | `AP_FIREBASE_PROJECT`, `AP_MEDIA_BUCKET`. Use one task, no platform task retries initially, and a proposed 6-minute task timeout. The app handles retries; lease is five minutes. |
| Firestore | `firebase.json`, `hosted/firestore.rules` and `hosted/firestore.indexes.json` | Browser access is denied. Server IAM is separate; the API checks owner and Firebase user token. |
| Private Cloud Storage | Configure in staging project | Block public access. Use browser CORS for the exact App Hosting origin and test POST upload, GET preview, and media Range. Set an expiry for temporary/orphan attempts only after deciding final draft retention. Active and stale attempt objects share the same prefix: do not expire all attempts while promising indefinite drafts. |

## Gate before provisioning

Firebase App Hosting and hosted media need Blaze. Do not enable it, create billable resources, choose a budget, or start any real YouTube activity without scope approval. Work from an isolated staging project, with paid generation absent, and one owner UID. Provision the hosted backend on a dedicated staging branch; keep `master` and the desktop credentials unchanged.

## Deploy after approval

1. Create the staging Firebase project. Decide billing, region, retention, and staging hostname. Enable Google sign-in, add the App Hosting hostname to authorized Firebase Auth domains, and register the owner's Firebase UID. Signing into the app does not authorize YouTube.
2. Deploy Firestore rules and the composite index to the named staging project, with `firebase deploy --only firestore --project STAGING_PROJECT_ID`. Create the private regional bucket and required CORS/lifecycle settings. Never use console rules that make the bucket or database public.
3. Create separate runtime service accounts. The web runtime needs Cloud Run Invoker **on the API service**; it attaches the IAM ID token in `X-Serverless-Authorization` while forwarding the user Firebase token in `Authorization`. The API needs the scoped Firebase Auth lookup permission for revoke checking, Firestore read/write, object metadata access and `iam.serviceAccounts.signBlob` on the chosen signing identity. The signer needs scoped object creation and preview read permission. The worker needs Firestore read/write and scoped storage source-read and new attempt-write permissions; no signer or YouTube access. The Scheduler identity only invokes the Job. Avoid downloaded keys and broad project-owner IAM.
4. Build with context at repository root: `docker build -f hosted/Dockerfile .`. Push the commit-tagged image to the staging Artifact Registry. Deploy the FastAPI service **with authentication required**, then the Cloud Run Job using the same pinned image and its own service account. Set the environment variables listed above.
5. Create the App Hosting backend from the approved staging branch with root `apps/web`. Configure runtime variables, deploy, then open `/hosted` on the resulting HTTPS domain. Do not make the existing local-only dashboard a public API.
6. Upload an approved sample, trigger the Job manually, and confirm a playable MP4 in the browser. Test another account and an expired preview link. Kill or interrupt a render and verify reclaim after the lease, with one final ready record. Only then enable a coarse Cloud Scheduler interval with one authenticated Job invocation per tick. Verify another draft with the laptop and browser off.
7. Keep scheduling paused if a service or IAM/CORS smoke test fails. Watch job timestamps, failures and actual billing. An App Hosting or API rollback does not delete stored output; keep rollback-compatible state. This slice has no YouTube write path.

## Proof and limits

Run `python -m unittest discover -s tests -p 'test_hosted_pilot.py' -v` and `npm run typecheck && npm run build` in `apps/web`. The Python test uses real FFmpeg with local test doubles for authentication and objects. A separate emulator test is available when `FIRESTORE_EMULATOR_HOST` names a running local emulator. Live IAM signing, browser CORS, Cloud Run container launch, Firebase Auth, live staging URL and scheduled execution must still be verified after provisioning.

The upload form is intentionally small and bounded rather than a resumable upload system for full sessions. A storage generation is pinned at finalization. If the original object is replaced or disappears, the worker will not render the replacement; errors are shown on the run. The renderer is intentionally single-owner and heuristic-free; it doesn't write scripts, identify gameplay events, post, or learn from analytics yet.
