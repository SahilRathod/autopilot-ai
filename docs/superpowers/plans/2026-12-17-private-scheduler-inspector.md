# Scheduler private upload inspector
Approved: B side inspector. Preserve five-stage board. No live provider actions in development.

1. Add scoped capability/status collection GET; on disabled/missing it responds 404. Expose connection readiness and status for up to 100 plans, never a credential or worker freshness claim.
2. Board opens one inspector. Before submit, fetch a new exact, frozen server review; keep approval unchecked until that snapshot is displayed. Changing audience/category invalidates review and confirmation. Check active scope before and after each await. On ambiguous submit, reconcile via status reads without retrying.
3. Show local/not queued, queued, uploading, private provider-confirmed, cancelled, and verify-in-Studio. Keep public release separate and disabled. Only pending can cancel; show latest server state following any conflict. Refresh active pending/uploading states quietly every 15 seconds when shown.
4. Test private API disabled, exact approval, duplicate rejection, changed scope, ambiguous mutation and dynamic states against isolated data. Build Angular and verify Chromium (wide and narrow). No feature flags, upload OAuth, worker, or real posting activated on Windows or hosting.
