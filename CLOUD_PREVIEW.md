# Static cloud demo

From `apps/angular`, run `npm ci`, `npm run build` and `node scripts/cloud-package.mjs`. Serve the contents of `dist/cloud-preview/` at the root of a static host. Do not deploy the live Windows API. The YouTube page uses an Angular CDK disclosure for Windows setup instructions.

## Acceptance

The approved Angular design is reused. Live Windows OAuth uses its original
loopback API; a distinct static cloud build has no provider transport,
credentials, cloud media, paid APIs, or publishing. State is browser-local.
Reference links are metadata only; never ingest YouTube URLs as media.

1. Every route visibly identifies demo data, including mobile.
2. Studio edits local clips and can save any draft. Rights preflight checks
   footage and audio separately. Reference-only or incomplete declarations
   block a demo schedule; a rights check is not a Content ID result.
3. A future date creates a browser-local Kanban item; it can be reopened,
   rescheduled or unscheduled. Nothing uploads at that time.
4. Reports display synthetic metrics and keep sample provenance clear.
5. Test direct routes, refresh, blocked/allowed/reopened schedules, local video,
   phone layout, and zero network publishing. Run the original API suite.
