# Drogba Tracker

Mobile-first Arabic single-contract app for tracking a vehicle lease. Local development uses Node 22.13+ and built-in SQLite; Vercel deployments use Neon Postgres. All payment amounts are old ouguiya (MRO).

## Contract schedule and advance credit

The original lease total remains 5,250,000 MRO. The updated rate is 45,000 MRO per calendar week regardless of whether the driver works, collected every two weeks as 90,000 MRO per full payment period. The 117-week schedule includes 58 full two-week payments (5,220,000 MRO) and a final 30,000 MRO installment for the remaining week. Approved payments count once toward the total; payments exceeding installments due remain as prepaid credit. That credit covers scheduled installments while the driver is on vacation or temporarily paused from work. A vacation request records a whole number of weeks and remains pending until the owner approves or rejects it. Only approved breaks appear as driver notifications. Breaks do not pause due dates. For example, two weeks equal 90,000 MRO. The driver remains responsible for the vehicle's maintenance and insurance during leave.

The first payment period is counted after 14 days from the vehicle delivery date. The owner must set the actual delivery date. The 30-month date is shown as the final grace-period milestone. Demo data is marked and should not be confused with real payment history.

Approved break notices appear in the driver's in-app notification panel when a break starts and one day before its scheduled end. The panel updates while the app is open and requires no browser notification permission. Demo seed data includes a prepaid two-week break starting today so the start notice can be tried immediately.

## Run locally

Set distinct `OWNER_PASSWORD` and `DRIVER_PASSWORD` environment variables (at least 12 characters), then run `npm start`. Open http://localhost:3000. Use HTTPS in production.

## Deploy on Vercel

Connect this repository to Vercel and add a Neon Postgres database through Vercel's Storage/Integrations flow. Set `DATABASE_URL`, `OWNER_PASSWORD`, and `DRIVER_PASSWORD` in the Vercel project environment variables for Production. The two passwords must be distinct and at least 12 characters; never commit them. The API initializes its Postgres schema on first request. Use the owner account's demo-seed action only for demo data; the deployed database starts empty and local SQLite data is not uploaded.

Vercel's request-size limit requires payment-proof uploads to be no larger than 3 MB. Back up the Neon database regularly and review the provider's plan limits before using it for real payment records.

## Deploy on Render

The root `render.yaml` defines a free Node Web Service with generated, distinct owner and driver passwords. Create a Blueprint in Render from this repository and apply the configuration. The service uses Node 22.16.0 and stores its SQLite database in `/tmp/drogba-data`.

The free service has ephemeral storage: records can be lost whenever the service restarts or redeploys. Use this free deployment only for a demo, not real payment records. For real use, upgrade to a plan that supports a persistent disk, mount it at `/var/data`, and change `DATA_DIR` to `/var/data`. Back up the SQLite database regularly and restrict backup access. Before real use, review security, add password recovery, audit logging, and more robust rate limiting. Files are stored in SQLite and available only after login. This is an MVP, not a production security certification.
