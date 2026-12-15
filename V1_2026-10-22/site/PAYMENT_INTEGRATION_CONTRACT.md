# Safepay checkout for official heritage trips

## Runtime setup

Official trip reservations support both **Request to book** and paid **Pay & book**. The browser only receives Safepay's hosted checkout URL; Safepay credentials stay server side.

- `PAYMENT_MODE=disabled` keeps the no-payment request flow.
- `PAYMENT_MODE=safepay` enables paid reservations when all three Safepay keys are configured.
- `SAFEPAY_ENV=sandbox` uses the sandbox host; set it to `production` for live payments.
- `SAFEPAY_INTENT` selects `CYBERSOURCE` or `MPGS`; confirm which payment channel is enabled for the merchant account.
- Do not expose `SAFEPAY_SECRET_KEY` or `SAFEPAY_WEBHOOK_SECRET` in client code or Git.

Set `SITE_ORIGIN` to the public site origin. Configure the Safepay webhook endpoint as `https://<your-domain>/api/safepay/webhook`, subscribe to `payment.succeeded` and `payment.failed`, then use that endpoint's shared secret as `SAFEPAY_WEBHOOK_SECRET`.

## Checkout and booking safety

Official trip records store a per-seat PKR price in `commerce.amount`. The server loads the published trip, checks its price, capacity and registration state, reserves seats atomically, then creates a Safepay payment tracker, passport token and hosted checkout URL. It does not accept a client-supplied charge amount.

Checkout holds seats for up to one hour, matching Safepay's passport token lifetime. A return redirect does not count as proof of payment. Booking status is reconciled against Safepay's tracker API, and a verified HMAC webhook at `/api/safepay/webhook` triggers the same reconciliation. The database confirms seats only when the tracker state, amount, currency, booking reference, user/trip details and remaining capacity match. Mismatches are marked for payment review.

No card data or provider secrets are stored by Virsapur. Refunds are not automated; admins must handle refunds in Safepay before changing a paid booking. Existing Stripe columns/IDs remain in place for historical bookings and are not used for new checkout.

## Database migration

After migration `20261203010000_reconcile_stripe_before_releasing_seats.sql` has been applied, apply `backend/supabase/migrations/20261215120000_safepay_official_trip_checkout.sql` in the SQL Editor of the same Supabase project. It adds a unique Safepay tracker field and changes the atomic reconciliation function while preserving legacy booking rows.

## Sandbox to live

Set `PAYMENT_MODE=safepay`, `SAFEPAY_ENV=sandbox`, and sandbox API/webhook credentials in a protected Vercel Preview environment. Configure the Preview endpoint URL and test successful payment, failed attempts, webhook retries, booking status updates and amount/currency mismatch handling. For Production, set `SAFEPAY_ENV=production` and use credentials and webhook shared secret from the live Safepay dashboard. Safepay requires a live account and enabled payment methods before accepting real payments.
