# Human checklist

Only tasks delegated to the human appear here. These are acceptance checks and future product decisions; no coding work is delegated.

## Supabase and ChatGPT acceptance

- [ ] In a second ChatGPT account, add a new custom MCP server with Dynamic Client Registration. Approve it using the matching FinTrack login and compare the read-only results with that account’s ledger.

- [x] Provided Microsoft 365 SMTP settings in the ignored .env.local file.
- [ ] When ready, confirm delivery to an inbox you control and verify a new account opens its own empty ledger. The initial direct SMTP attempt timed out. Further tests deferred at the owner's request.

- [x] The owner created the Fayez / Fintech project and authorized the existing fin-track Vercel project. Production HTTP checks passed on 2026-12-21.
- [x] Created a confirmed private account and registered the confidential OAuth client. Supabase verified both on 2026-12-21.
- [x] Completed the personal ChatGPT OAuth connection on 2026-12-21. The Fintech plugin card and an active Supabase grant and session were verified.
- [ ] Save an original backup, check the destination email and incoming amounts, and approve the import of your own records. Verify the totals on a second device.
- [ ] In a new chat select @Fintech. Compare a month with the app, check transaction note visibility and verify revocation. Confirm the reporting time zone matches your devices.
- [ ] If you want writes, enable changes in Backup & data, review a real receipt preview and confirm the total, time, category and account before posting. Review an allocation change and verify a second confirmation cannot post the same change twice.

- [ ] Apply migration 004 and deploy; refresh the plugin tools, then review and confirm an expense correction and check the original transaction ID and totals.

## Phase 1 device acceptance

- [ ] Run `bun run build` then `bun run preview`, open the printed localhost URL in your browser, and check the overview, spending/income forms, edit/delete, search, and backup import/export. The agent checked selected workflows and a production offline simulation; complete broader acceptance with your own test records.
- [ ] Install the production app on your actual Android/desktop browser using its Install/Add to Home Screen action. On iPhone/iPad use Safari → Share → Add to Home Screen. Initial access must use HTTPS or localhost; a phone accessing a PC’s plain HTTP LAN address cannot install this PWA.
- [ ] Verify saved changes after signing in on a second device. In airplane mode confirm the app cannot save or open a fresh ledger.
- [ ] Download a JSON backup and store it outside the browser. Import a copy and confirm your real records and timestamps look correct.
- [ ] Confirm EGP and device-local dates/time are right for your daily use. Check records close to midnight.

## Phase 2 acceptance

- [ ] Open **Plan & accounts** and review the default 55/5/15/15 percentages plus 10% unallocated. Edit them if needed. Default policy is monthly budget reset with actual account balances carrying forward; allocation plans recommend amounts, and transfers are explicit.
- [ ] Enter your real starting funds only for money held before tracked income/spending. Avoid double counting money already recorded; use zero if no opening funds are needed.
- [ ] Review old expenses marked **Needs budget review** and select their budget buckets. Their original categories and timestamps are preserved.
- [ ] On a production build, verify a transfer changes the two account balances equally without changing money-in/money-out totals. Check edit/delete confirmation and a later month’s carried balance using test records you control.
- [ ] Export a current backup and verify it restores plans, starting funds and transfers on a separate test browser/origin. Keep a copy of your original backup before any replacement.
- [ ] Verify the plan/account screens on your phone and installed PWA while online. Browser emulation passed for selected screens; actual device acceptance remains pending.

## Monthly spending acceptance

- [ ] Using disposable records, add a monthly installment with an end date and due day, link it to a custom allocation, record salary and complete one payment. Check that the expense and bucket totals agree, the next month is pending, and no task appears after the end date.
- [ ] Add a new schedule after the previous one ends. Check editing/undoing a payment and deleting a schedule, then export and restore a current backup on a separate test origin. Verify the same workflows on your phone and installed PWA.
- [ ] Create a schedule without an end date and confirm it continues in later months; add and remove an end date on an existing schedule.
- [ ] Enter an optional remaining amount, record and correct a payment, then undo it; check the balance and a backup restore on the phone.

## Allocation update acceptance

- [ ] After deploying the update, keep a backup and check Plan & accounts on the affected phone. Confirm mixed percentage/fixed EGP allocations and their over-allocation warning. If it still fails, capture the displayed error and phone/browser version; device-local data is not available to the agent.

## Dark-theme acceptance

- [ ] Review overview, activity, plans/accounts, backup and dialogs on your phone. Confirm the near-black/gold/burgundy palette and Arial/Helvetica-style font are a good match to your reference, including while your device is set to light mode.
- [ ] Reopen the production PWA online after a release, check that the update applies automatically, and verify the dark startup screen and cached sign-in screen. Installed icons may refresh on the browser’s own schedule.

## Phase 3 acceptance

- [ ] Open **Trends** on a production build. Compare daily/category/monthly totals with your own records, use the data tables and category/day/description filters, and check the charts on your phone with reduced motion enabled.
- [ ] Add expected income for a missing month, then enter actual income for that month. Verify the estimate is labeled superseded and does not add to actual income or real account balances.
- [ ] Add/reorder wishlist goals and review the cumulative savings reservations. Check actual starting savings and the expense/income assumptions before relying on an estimate. Only savings should fund affordability.
- [ ] Review the forecast’s insufficient-data/conditional labels, monthly source table, and target-month results. Adjust temporary income/expense assumptions as needed; these overrides are not saved.
- [ ] Export a current backup and restore it on a separate test browser/origin; confirm expected income and wishlist goals survive with earlier financial records.
- [ ] Confirm Trends and Wishlist load online and that reloading offline never displays a cached financial ledger.

## Phase 4 and production release acceptance

- [ ] In **Investments** (mobile: **More**), verify your interpretation using disposable test records: 20 cost/0 returned = -20; cost20/extra loss20 = -40; cost20/returned20 = break-even; cost20/returned40 = +20. Close positions to see realized ROI.
- [ ] Link an already-recorded investment transaction and confirm no duplicate cash entry appears. Edit its event, try a manual valuation, and review the keep-cash versus delete-cash confirmation choices.
- [ ] Export a current backup and restore it on a separate test origin/browser; confirm investments, cash links and earlier financial/planning records survive.
- [x] Deployed the local workspace to the existing Vercel project on 2026-12-21. Hosted GitHub CI remains unverified.
- [ ] Export records from previous origins and confirm each merge into the chosen account.
- [ ] On that final deployment verify actual HTTP cache/security headers, no CSP errors, phone layout/navigation/forms, installation, offline warning and online reconnection, and automatic updates. These runtime/device checks remain unverified by the agent.

- [ ] After deployment, sign in on Android, refresh the same tab and verify the ledger loads without another login; sign out, refresh again and verify the login page appears.
