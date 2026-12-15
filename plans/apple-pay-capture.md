# Apple Pay capture + Erste statement import, without duplicates

Problem: Erste Bank Polska has no API we can use, so Apple Pay purchases never
reach MoneyMap until someone types them in.

## Flow

1. **Capture (real time).** iOS Shortcuts automation, trigger "Transaction"
   (fires on every Wallet payment), runs "Get contents of URL":
   `POST /api/ingest/apple-pay` with `Authorization: Bearer mm_…` and
   `{ amount, merchant, card }`. The row lands as `source = 'apple_pay'`,
   `reconciled_at = null` ("pending": the bank hasn't confirmed it yet).
2. **Statement import (weekly-ish).** Upload the Erste export. Every statement
   row either *confirms* a pending Apple Pay row or is inserted as new.

## One payment = one row

Two rules, both enforced by the database rather than by UI code:

- **Re-importing is a no-op.** Every statement row gets an `external_id`:
  `erste:<operation date>:<booking date>:<amount>:<balance after>`. The
  balance after a row is what makes it unique; it doesn't change between
  exports. `unique (wallet_id, external_id)` makes overlapping statements safe.
- **Matching Apple Pay → statement row.** Erste prints the payment day
  ("Data operacji") next to the booking day, so: a pending `apple_pay` row in
  the same wallet, same amount, payment day within ±1 day; closest day wins.
  If found: set its `external_id` and `reconciled_at` (an UPDATE, so the
  balance trigger doesn't count it twice) and keep the user's category and
  description edits. Each Apple Pay row is matched at most once, so two
  identical coffees on one day match two statement rows.
  Soft-deleted Apple Pay rows are matched too, so a payment the user deleted
  doesn't come back from the statement.
- Foreign-currency taps (Apple Pay says 90 UAH, bank books 7.76 zł): Erste
  prints the merchant's amount ("Płatność Kartą 90.00 Uah …"), so they match
  exactly on `original_amount` / `original_currency`. The capture's FX
  estimate is then replaced by the booked amount.

Apple Pay rows still pending after ~7 days are surfaced in the UI so they can
be checked (refunded / never booked).

## Steps

1. Migration: `api_tokens`, `transactions.external_id / reconciled_at /
   original_amount / original_currency`, unique index. Done.
2. `POST /api/tokens` (create, cookie auth) + Settings card to create/revoke a
   token bound to a wallet, with Shortcut setup instructions.
3. `POST /api/ingest/apple-pay` (token auth, service role).
4. Erste PDF parser (lib/services/statement/erste-pdf.ts, read in the browser
   with pdfjs) + matching (reconcile.ts) + Import dialog tab. Done.
5. "Pending" badge on unconfirmed Apple Pay rows, and a nudge for ones still
   pending after ~7 days. Not started.
