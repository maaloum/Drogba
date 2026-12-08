# Drogba Tracker

Mobile-first Arabic single-contract app for tracking a vehicle lease. Node 22.13+ and built-in SQLite. All payment amounts are old ouguiya (MRO).

## Contract schedule and advance credit

The original lease total remains 5,250,000 MRO. The updated rate is 45,000 MRO per calendar week regardless of whether the driver works, collected every two weeks as 90,000 MRO per full payment period. The 117-week schedule includes 58 full two-week payments (5,220,000 MRO) and a final 30,000 MRO installment for the remaining week. Approved payments count once toward the total; payments exceeding installments due remain as prepaid credit. That credit covers scheduled installments while the driver is on vacation or temporarily paused from work. A vacation request records a whole number of weeks and remains pending until the owner approves or rejects it. Only approved breaks appear as driver notifications. Breaks do not pause due dates. For example, two weeks equal 90,000 MRO. The driver remains responsible for the vehicle's maintenance and insurance during leave.

The first payment period is counted after 14 days from the vehicle delivery date. The owner must set the actual delivery date. The 30-month date is shown as the final grace-period milestone. Demo data is marked and should not be confused with real payment history.

Approved break notices appear in the driver's in-app notification panel when a break starts and one day before its scheduled end. The panel updates while the app is open and requires no browser notification permission. Demo seed data includes a prepaid two-week break starting today so the start notice can be tried immediately.

## Run locally

Set distinct `OWNER_PASSWORD` and `DRIVER_PASSWORD` environment variables (at least 12 characters), then run `npm start`. Open http://localhost:3000. Use HTTPS in production.

## Deploy on Render

Push this folder to a private Git repository accessible to Render. Create a Node Web Service, build command `npm install`, start command `npm start`. Use Node 22.13+ (e.g. `NODE_VERSION=22.16.0`), set passwords in environment variables, and attach a persistent disk at `/var/data`, then set `DATA_DIR=/var/data`. Persistent disks may require a paid plan; confirm pricing before provisioning. Do not use an ephemeral filesystem for real records. Use one instance, back up the SQLite database regularly (SQLite backup API or consistent offline copy), and restrict backup access. No secrets are included here. Before real use, review security, add password recovery, audit logging, and more robust rate limiting. Files are stored in SQLite and available only after login. This is an MVP, not a production security certification.
