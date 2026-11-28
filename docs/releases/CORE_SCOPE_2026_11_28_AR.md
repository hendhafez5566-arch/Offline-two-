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

## Still required before release
1. Server-side cost field projection and write-merge architecture. The current full-state client payload cannot safely be redacted without a design for restoring hidden fields during writes. **Treat access by unauthorized financial viewers as unresolved; do not deploy as a security fix.**
2. Full transactional save/rollback and power interruption tests, two-window conflict tests, real Android APK and Windows device acceptance.
3. Simplify quotation and purchase order forms and Umrah operational workflows; current change reduces exposed navigation only and does not remove underlying business complexity.
4. Inventory usage of retired modules; implement feature flags and archive historic data before physical deletion. Never delete referenced invoices, ledger, agents or booking records.
