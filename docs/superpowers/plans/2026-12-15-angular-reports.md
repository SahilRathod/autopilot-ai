# Angular Reports Implementation Plan

> For agentic workers: Execute and verify each step before publishing.

**Goal:** Display selected-channel YouTube Analytics totals in the Windows Angular UI without write permissions.
**Architecture:** Use the existing identity-verified YouTube report through the loopback allowlist. Preserve the private Site's explicitly labeled sample reports and existing Materio-styled components.
**Tech stack:** Existing FastAPI, Angular, YouTube Analytics API and Windows DPAPI.

- [x] Before implementation, test scoped report and consent routes with offline fixtures.
- [x] Use a read-only-only guard in the OAuth builder; refuse to upgrade existing write-capable links through this UI. Keep legacy write flows unchanged and unmounted.
- [x] Validate the report identity in the client, clear pending data on profile changes and distinguish nulls from zero. Display the requested reporting interval, timestamp and availability caveat rather than pretending every day is covered.
- [x] Verify Reports API and controller with fixtures for scoped permission, success, empty results, profile switching and upstream errors. Verify no upload routes.
- [ ] Verify rendered Reports in a real browser, including a narrow viewport and settings handoff. No local Chromium available in the build environment.
- [ ] Verify real data on Windows only after the machine is available and the owner completes any new Google consent. No posting or billing as part of this change.
