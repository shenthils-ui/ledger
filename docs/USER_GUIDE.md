# Ledger User Guide

## What Ledger is

Ledger shows a two-adult household where its money comes from and goes to,
with as little typing as possible. The primary input is a monthly bank
statement CSV; the app categorizes transactions automatically using rules it
learns from you, and shows monthly income, spending by category, and net. It
replaces a manual budgeting spreadsheet.

**Privacy model:** no cloud, no accounts, no analytics, no network calls at
runtime. Your data lives only on your own devices. Two phones stay in sync by
exchanging text bundles through your own messaging app.

> **Privacy note about syncing.** Because sync reuses the messaging-app share
> channel, transaction data travels inside chat messages and is stored in both
> phones' chat history and any messaging-app backups (encrypted in transit by
> the messaging app). This is a property of the transport, stated so you know.

## Main concepts

- **Account** — a real-world account (checking, savings, joint, cash). Every
  transaction belongs to one. The *owner label* is free text ("me", "partner",
  "joint") used for filtering.
- **Transaction** — one line from a bank statement, a synced entry, or a
  manual entry. Amounts are stored exactly, in cents; negative = money out.
- **Category** — where money went (Groceries, Housing, …) or came from
  (Salary, …). A starter set is seeded; edit freely.
- **Rule** — "payee contains *colruyt* → Groceries". Rules run top-to-bottom,
  first match wins, on every new uncategorized transaction.
- **Import profile** — a saved column mapping for your bank's CSV layout,
  created automatically after your first successful import.
- **Sync bundle** — a text message (`LDGR1:…`) carrying recent transactions,
  categories and rules to the other phone.

## The five screens

**[screenshot placeholder: bottom navigation bar]**

### Overview (home)

Month selector; income / spending / net for the month; spending by category
with bars; actual-vs-target when targets exist; an "uncategorized this month"
shortcut; **Share sync with partner**; a footer showing when you last
exchanged data with each peer device.

**[screenshot placeholder: Overview with a populated month]**

### Register

Every transaction, newest first. Filter by account, owner, category
(including *Uncategorized*), month, and free-text search. 500 rows are shown
at a time — *Show more* extends the list.

- **Categorize**: tap the chip on a row. Keeping *"Always use this category
  when the payee contains…"* ticked creates a rule so it never asks again.
- **Bulk actions**: tick several rows → *Categorize* (one rule offer covers
  them) or *Mark transfer*.
- **Transfers**: money moved between your own accounts should not count as
  income or spending. Tick the outgoing and incoming rows → *Mark transfer*.
- **Manual add** (+ Add): for cash or corrections. If you leave the category
  empty, rules run on it automatically.
- **🧺 basket chips**: appear on Groceries transactions matched to an imported
  Restock basket — tap to see what was in the trolley. Display only; the bank
  amount stays the single source of truth, nothing is double counted.
- **CSV**: exports the register *with the current filters applied*.

**[screenshot placeholder: Register with an expanded basket drill-down]**

### Import

Four tabs:

1. **Bank CSV** — the monthly workflow. Pick a file; a saved profile is
   auto-matched by the file's header line, or you map columns once with a live
   preview of the first rows (parsed date, signed EUR amount, payee,
   description). Rows with problems are highlighted and skipped. Re-importing
   an overlapping statement is safe — the result reads "X new, Y already
   present".
2. **Old sheet** — seed history from your previous budgeting spreadsheet
   (CSV export). Same mapper, plus an optional *Category* column: matching
   category names are reused, unknown ones are created, and each payee→category
   pair becomes a rule, so bank imports inherit your past decisions.
3. **Restock** — import the `restock_purchases` export (file or paste) to get
   grocery basket detail under matching bank transactions.
4. **Sync** — paste a partner's sync message (or arrive here automatically via
   Android share). Preview first, apply in one step.

**[screenshot placeholder: column mapper with live preview]**

### Categories & Rules

Rules (reorder with ↑↓ — first match wins; edit pattern/type/field/category
inline; contains/equals/regex on payee, description, or counterparty account).
Categories (tap to archive/unarchive; add new ones). Monthly targets —
optional per-category spending targets; "every month" or one specific month;
the Overview shows actual vs target with over/under.

### Settings

Device name · accounts · **Share sync** · full backup export/import ·
register CSV export · saved import profiles · reset-all (confirmed).

## Two-phone sync

1. Phone A: **Overview → Share sync with partner** → send via WhatsApp.
2. Phone B: share the message from WhatsApp **to Ledger** (or copy-paste into
   **Import → Sync**). Review the preview ("From Anna's phone: N new, M
   already present") → **Apply**.
3. Do the same in the other direction now and then. Overlap between bundles is
   expected and harmless; everything is de-duplicated by fingerprint.

**What syncs:** transactions from the last 120 days, all categories, all
rules, and the accounts those transactions reference.
**What doesn't:** import profiles, targets, Restock baskets, device settings —
move a full backup if you need those on the other device.
**Conflicts:** if the same transaction is categorized differently on the two
phones, the most recently imported bundle wins *for the category field only*.
Amounts and dates never change after insert.

## Backups

- **Settings → Download full backup (JSON)** — everything, both builds, same
  format.
- **Settings → Import full backup** — replaces ALL data on the device (asks
  for confirmation). The device keeps its own name/identity.
- New phone? On the welcome screen choose *"Restore from a backup file
  instead"* — no need to create a throwaway account first.

## Best practices

- Import monthly; categorize the handful of new payees the same minute.
- Sync after each import so both phones agree.
- Export a backup after big changes (first import of a year of history, etc.).
- Joint account visible on both phones? Import the same statement on both, or
  just sync — fingerprints prevent duplicates either way.

## FAQ

**Does the app ever touch the internet?** The standalone app: only when
installing/updating the app itself from GitHub Pages. Your data: never.

**Why is a brand-new payee not categorized?** Rules are learned. Each payee
costs exactly one tap the first time; after that it's automatic. Coverage
grows quickly because most family spending is recurring.

**Amounts look 100× too big / dates wrong in the preview?** The separator or
date format doesn't match your bank. Fix the format fields until the preview
looks right; wrong rows are flagged and never imported silently.

**Can I undo an import?** Re-importing never duplicates, and a wrong import
can be cleaned up by filtering the Register to that account/month and
recategorizing, or by restoring the backup you exported before the import.
There is no one-tap undo in v1.

**What happens if I lose a phone?** Restore your latest JSON backup on the
replacement, then apply your partner's next sync bundle. Chat history with
past bundles also still exists on the other phone.

## Known limitations (v1, by design)

No live bank connections (PSD2/APIs), no CODA files, no receipt OCR, no
investments, no forecasting, no multi-currency (EUR display), no
notifications, no user accounts, no iOS-specific work (the PWA still runs in
mobile Safari, but the share-target integration is Android Chrome).
