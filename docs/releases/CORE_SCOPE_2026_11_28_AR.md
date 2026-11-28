# Elhafez Tourism Offline — scope reduction (2026-11-28)

Branch: `feat/erp-core-scope-20261128` (based on `codex/tourism-erp-ux-replacement`; no production merge).

## User-approved product direction
- **Retained in core:** Customers, agents and commissions, suppliers, invoices, payments, receipts, expenses, treasury, financial records and reporting, Umrah bookings/travelers/programs, tourism services.
- **Hidden from default navigation:** Standalone CRM leads/follow-ups, budgets, loans/provisions, fixed assets/depreciation, cheques, multi-branch management, Hajj-only services, detailed trip operations/incidents, duplicate owner/workcenter pages, sell-readiness and quick-guide pages.
- **Still available in data/code for compatibility:** All historic ledgers, master records, journal records and legacy routes. No database migration, no reset, no physical delete.
- **Accountant advanced:** Accrual/deferred revenue appears under the advanced finance group.
- **Single landing summary:** Existing home/workspace dashboards use WorkCenter-derived tasks; standalone WorkCenter and Owner navigation are hidden, not destroyed.

## Implemented safeguards
- Navigation filters also apply to persisted legacy workspace definitions and saved shortcuts.
- CSV export is restricted to supported contact collections and formula-like strings are escaped while retaining numeric amounts.
- New user form defaults cost visibility to disabled unless explicitly granted; presentation now requires explicit grant for non-accounting roles. **This is NOT server-side data segregation**.
- Browser acceptance checks the reduced workspace count, preserved customers/agents, hidden retired modules and financial access restrictions.
- Quotation and purchase-order forms now show the main fields first and fold optional details into a disclosure panel; editing retains old values. An item is required; persistence must complete durably before showing success.
- Daily dashboard omits retired-module tasks and the separate workcenter link; kept up to 30 actionable items in the main dashboard.
- CI upgraded its immutable inventory from 65 to 79 pinned Node tests and 6 to 8 pinned browser tests, without removing existing tests. A standalone UX browser job runs even if historical-diff comparisons are blocked.
- GitHub CI browser runner is fixed at Ubuntu 24.04 for Playwright compatibility.

## Still required before release
1. Server-side cost field projection and write-merge architecture. The current full-state client payload cannot safely be redacted without a design for restoring hidden fields during writes. **Treat access by unauthorized financial viewers as unresolved; do not deploy as a security fix.**
2. Full transactional save/rollback and power interruption tests, two-window conflict tests, real Android APK and Windows device acceptance.
3. Review full purchase-order approval/receipt workflow and Umrah operational subflows with real customer and supplier records. The forms are simplified, but the underlying business processes are unchanged.
4. Inventory usage of retired modules; implement feature flags and archive historic data before physical deletion. Never delete referenced invoices, ledger, agents or booking records.

### CI historical comparison blocker
The original refactor baseline commit `e97fa6d9cb52acb22b676e1b975c1b2332bc9a13` is not available in GitHub's current history. The release gate must report this as environment-blocked (not PASS); no baseline-history check was bypassed.
