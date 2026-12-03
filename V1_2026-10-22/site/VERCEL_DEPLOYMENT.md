# Vercel deployment

## What this deployment contains

The configured Vercel build publishes the static public site from `dist-production`. All 33 `/api/...` route paths dispatch through one catch-all Vercel Function, keeping the project below the Hobby plan's 12-function limit while preserving the API URLs. The Node 24 handlers support hosted signup/login/profile, wishlist and visited places, saved trips, saved articles, member custom-trip requests, admin quote/booking review, official trip seat reservations, and Stripe Checkout/webhook confirmation. These functions use Supabase Auth and service-role database calls; no member state is kept in browser storage.

Hosted flows remain deliberately disabled until the required migrations, content migration, secrets, Supabase Auth settings, and test steps below are complete. Enabling flags alone is not sufficient, and local SQLite data does not move to Vercel automatically.

## Vercel project settings

Import this `site` directory as the project root. Use these settings (the tracked `vercel.json` also declares the build and output):

| Setting | Value |
| --- | --- |
| Framework preset | Other |
| Build command | `npm run build:production` |
| Output directory | `dist-production` |
| Install command | `npm install` (Vercel default is also fine) |
| Node.js version | 24.x |

Deploy a Preview first and inspect the build log, public routes, images, map assets, sitemap, and `robots.txt`. Add the production custom domain in Vercel, then deploy Production after setting `SITE_ORIGIN` to that exact HTTPS origin (for example, `https://www.example.com`, without a path or trailing slash). This value is embedded in canonical URLs and sitemap links at build time, so changing it requires a new deployment.

## Initial public-site deployment

Set these in Vercel for Preview and Production as appropriate:

| Variable | Initial value |
| --- | --- |
| `SITE_ORIGIN` | The environment's public HTTPS origin; use the production custom domain for Production. |
| `PRODUCTION_CMS_ENABLED` | `false` |
| `CMS_DATA_MODE` | `local` |
| `STUDIO_DATA_MODE` | `local` |
| `PAYMENT_MODE` | `disabled` |
| `TRIP_BOOKINGS_ENABLED` | `false` |
| `CUSTOM_TOUR_QUOTES_ENABLED` | `false` |

Do not copy the local `.env` file into Vercel. Never set local SQLite paths or put secrets in `SITE_ORIGIN`, source files, or browser code. Secrets are only needed when activating hosted integrations.

## Activate hosted member accounts, CMS, custom requests and bookings

1. Create a Supabase project and configure its Auth Site URL and allowed redirect URLs for your Vercel Preview and production HTTPS domains. Choose whether signup requires email confirmation; the site supports either confirmation-required or immediate sessions.
2. Apply `backend/supabase/migrations/001_production_cms.sql` through `006_hosted_member_data.sql` in numeric order. Keep the service role key server-only. The migrations install strict RLS, hosted member tables, quote metadata and atomic capacity checks. They do not import your local data.
3. Use the documented CMS migration process to transfer reviewed/published content from `content/data/` into Supabase, then verify that the expected public CMS snapshots exist. The source currently has no published stories, so publish story records before expecting public article bookmarks to have options.
4. Add Vercel environment variables for Preview and Production: `PRODUCTION_CMS_ENABLED=true`, `CMS_DATA_MODE=production`, `STUDIO_DATA_MODE=production`, `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, and `SITE_ORIGIN`. The `SUPABASE_SECRET_KEY` must be the server-side service-role/secret key. For Studio staged publishing, also configure `VERCEL_API_TOKEN`, `VERCEL_PROJECT_ID`, `VERCEL_PROJECT_NAME`, and `VERCEL_GIT_REF` (plus `VERCEL_TEAM_ID` when applicable). The linked repository ID can come from Vercel's system variable as described below.
5. Deploy a Preview and test signup, email confirmation (if enabled), login/logout, profile edits, wishlist, visited places, saved articles, custom itineraries, Admin request decisions, and trip schedule edits using test accounts.
6. Enable `CUSTOM_TOUR_QUOTES_ENABLED=true` after verifying the quote migration and Admin inbox. Enable `TRIP_BOOKINGS_ENABLED=true` only after verifying seat availability and approval flows. The database transaction rejects over-capacity reservations and counts pending/confirmed seats.

For the hosted Admin inboxes, add both flags as **Production** environment variables in the Vercel project, then create a new Production deployment. A 404 from `/api/admin-custom-tour-quotes` or `/api/admin/trip-bookings` means the corresponding flag is still off in that deployment. The Admin Trip Bookings view is always available in the menu and explains when the flag is off. These requests are stored in Supabase; the local Studio's separate request stores do not contain hosted submissions.

## Publish a new Studio record

Apply `backend/supabase/migrations/20261201152323_fix_published_candidate_status.sql`, followed by `backend/supabase/migrations/20261201162407_use_builtin_sha256_for_publication.sql`, in the Supabase SQL Editor before using staged publishing. The first gives a draft or review record a published status in its immutable candidate while keeping the editable source unchanged until promotion. The second uses PostgreSQL's built-in SHA-256 for the publication version, independent of where Supabase installed `pgcrypto`.

For Studio's **Publish** action, set `VERCEL_API_TOKEN`, `VERCEL_PROJECT_ID`, `VERCEL_PROJECT_NAME`, `VERCEL_GIT_REF`, and `SITE_ORIGIN` in the Production environment. Enable Vercel's **Automatically expose System Environment Variables** so its `VERCEL_GIT_REPO_ID` supplies the linked repository ID; alternatively set `VERCEL_GIT_REPOSITORY_ID` explicitly. Set `VERCEL_TEAM_ID` if the project belongs to a team. In Vercel **Project Settings → Environments → Production → Branch Tracking**, turn off **Auto-assign Custom Production Domains** before staged publishing. This also means later Git deployments need an explicit promotion.

In Production Admin, create the record and **Save** it as Draft or Review. Then choose **Publish** to build a candidate. Wait for the top status indicator to say **Verified**, review the candidate, and choose **Promote Live**. A new unsaved record cannot be published. Saving a working draft does not change the public site.

The Production Admin trip list distinguishes the editable working status from the live CMS snapshot. A working record marked `published` without a live snapshot will not appear on the public website. The public What’s On and Tours lists show trips through the end of their scheduled end date; past schedules stay hidden. If a trip is current but the list says there is no live snapshot, save and publish that trip through the candidate flow. If a live snapshot exists but the deployed site is older, promote a new Production build using the current CMS data.

When the hosted CMS is enabled, the Vercel build always reads Supabase production content, even if a stale `CMS_DATA_MODE=local` setting remains. A live snapshot is the publication decision: older snapshots whose JSON retained `status: draft` are rendered as published, including the booking availability lookup. A staged official trip build fails unless its trip page and current What’s On card are actually present. Promotion also checks that the matching snapshot was written. A working trip with **no** live snapshot still requires **Publish changes → Verified → Promote Live**; a regular Git deployment cannot publish a working draft by itself.

The hosted build reads the candidate's publication ID from its Vercel deployment metadata. Keep `VERCEL_API_TOKEN` in the Production environment and enable **Automatically expose System Environment Variables** so `VERCEL_DEPLOYMENT_ID` is present during the build. Studio now checks the candidate's exact content-version marker before calling it Verified or offering promotion.

If Studio says **Promotion uncertain**, use the status indicator's recheck action as an owner. It verifies the exact candidate and Production domain before retrying that deployment. If the candidate lacks its version marker and is not assigned to the Production domain, the recheck clears the failed job; publish the saved record again. If the unversioned candidate is assigned to Production, first restore a known-good deployment in Vercel, then recheck. Do not manually change `cms_publication_versions` or `cms_publish_jobs` states without confirming which deployment Production serves.

## Enable Stripe Checkout

After migration 006, apply `backend/supabase/migrations/20261202210000_repair_live_trip_reservations.sql` in the Supabase SQL Editor. It makes the atomic reservation function accept a trip already present in `cms_live_snapshots` even when an older snapshot's JSON still says `draft`; it retains the registration, date, seat-capacity, and payment-hold checks. A public trip with open seats can otherwise appear on What’s On while Request to book fails.

Before deploying Stripe booking reconciliation, apply `backend/supabase/migrations/20261203010000_reconcile_stripe_before_releasing_seats.sql` in the Supabase SQL Editor. A local hold timer no longer cancels a booking by itself. The server retrieves the Checkout Session from Stripe, then uses a transaction to release verified expired holds or confirm paid bookings without overselling seats. A previously cancelled/expired booking can be repaired when Stripe reports it paid. If the payment cannot safely be matched or capacity has since filled, the booking shows **Payment under review**; investigate the Stripe payment and refund or arrange a seat before telling the traveler it is confirmed. Deploy the matching server code after the SQL succeeds.

Set `PAYMENT_MODE=stripe`, `STRIPE_SECRET_KEY` to a Stripe test secret, and `STRIPE_WEBHOOK_SECRET` to the signing secret for the deployed endpoint. In Stripe, add a webhook endpoint at `https://<your-domain>/api/stripe/webhook` subscribed to `checkout.session.completed`, `checkout.session.expired`, and `checkout.session.async_payment_failed` (and `checkout.session.async_payment_succeeded` if delayed payment methods are enabled). Stripe sends events directly to the deployed endpoint; the local `stripe listen` command is only for local testing. Test checkout, payment success, expiration, webhook retry, admin approval, and declined/refund handling before switching to live keys.

The trip availability API returns `paymentRequired:false` until `PAYMENT_MODE=stripe` is set for **Production** and a new Production deployment is created; the Pay & book button remains hidden until that mode, both Stripe secrets, and a valid PKR seat price are present. A 403 from the separate `/api/publish-status` Admin poll does not diagnose a `/api/trip-bookings` failure.

Optional local confirmation email requires `SMTP_SERVICE`, `SMTP_USER`, `SMTP_PASS`, and `SMTP_FROM`. Hosted paid bookings are confirmed after the server verifies the Checkout Session through a signed webhook or a fresh Stripe API lookup when the member opens bookings. Their status cannot be changed in Studio; handle refunds and any manual reconciliation separately in Stripe and the booking database.

## Build verification

Run these locally before pushing a deployment:

```powershell
npm ci
npm test
npm run qa:production
npm run qa:security
```

The Vercel build command runs the production build, route QA, and security QA. Security QA checks that hosted Admin routes redirect to login and unauthenticated admin APIs are denied when the CMS is enabled. Complete a live Preview test against your own Supabase and Stripe test environments before using Production; these external credentials are not present in this checkout.
