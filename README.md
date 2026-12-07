# Hotel Management System

A generic, multi-brand hotel management system. Any hotel brand and any number of
properties can be managed from one installation. The first brand configured is
**Kanon Hotels**, with two locations:

- **Kanon Hotel Khartoum** — Street 15, Al-Amarat, Khartoum, Sudan (SDG)
- **Kanon Hotel Makkah** — Makkah, Saudi Arabia (SAR)

## Two applications in one

| URL | Who it's for |
|---|---|
| `/` | **Marketing home page** — Kanon Hotels showcase: both hotels, rate card, corporate stays, halls, dining. Its search bar hands off to `/book`. |
| `/book` | **Guests** — booking website: check live availability and book online. Bookings appear instantly at the front desk. Accepts `?hotel=&check_in=&check_out=&guests=` from the home page. |
| `/staff` | **Staff login** — branded back-office sign-in; on success it opens `/admin`. |
| `/admin` | **Staff** — front-desk system: dashboard, reservations, check-in/out, rooms, guests, rates, payments. Requires sign-in. |

## Features

- **Multi-brand / multi-property** — brands → properties → room types → rooms
- **Reservations** — create, assign rooms, check in, check out, cancel; overlap
  detection prevents double-booking a room
- **Availability search** — free rooms for any date range
- **Guests** — shared guest directory across all properties, with search
- **Room types & rates** — per-property rate card in the property's currency
- **Housekeeping** — clean / dirty / inspected room states; checkout marks rooms dirty
- **Payments** — record payments per reservation and track the outstanding balance
- **Dashboard** — occupancy, today's arrivals and departures, rooms to clean
- **Users & roles** — admin / manager / staff with token-based sign-in
- **Website requests inbox** — room, delegation, hall and table requests appear under
  **Requests** when the website runs from this server; requests that arrived on WhatsApp
  (from the GitHub Pages website) are added with **Paste from WhatsApp**. A room request
  becomes a reservation in one click.
- **Guest registration card** — the bilingual Kanon "Reg. No." check-in form online:
  filled from the reservation, saved with a sequential registration number, printable
  on one A4 page (`/admin/registration.html?id=…`); a blank card prints for walk-ins

## Tech stack

| Layer    | Choice                              |
|----------|-------------------------------------|
| Backend  | Node.js + Express                   |
| Database | SQLite (better-sqlite3, zero-config)|
| Frontend | Vanilla HTML/CSS/JS single-page app (no build step) |

## Getting started

```bash
npm install
npm start
```

Then open:

- **Home page:** <http://localhost:3000>
- **Guest booking site:** <http://localhost:3000/book>
- **Staff login:** <http://localhost:3000/staff>
- **Staff front desk:** <http://localhost:3000/admin>

**Admin password:** copy `.env.example` to a new file named `.env` (same folder as
`server.js`) and write your password after `ADMIN_PASSWORD=`. Restart with `npm start`.
`.env` stays on your computer and is never uploaded to GitHub.
Without a `.env`, the development login is `admin@kanon.example` / `admin123`.

**Staff passwords:** sign in to `/admin` as admin → **Settings** → **Add staff account**
(name, email, password, role: staff / manager / admin). Each person can change their own
password under **Settings → Change my password**.

**WhatsApp number on the website:** change it in one place, `public/contact.js`.

**Production:** this repository is public, so never rely on the default password.
Set an environment variable `ADMIN_PASSWORD` (10+ characters) on the host (e.g. Render →
Environment). On every start the server sets the admin password to that value. Staff can
also change their own password under **Settings** in `/admin`.

The database is created automatically at `data/hms.sqlite` on first run and
seeded with the Kanon Hotels brand, both properties, sample room types, and a
starter block of rooms for Khartoum.

> **Note:** Khartoum room types and USD rates follow the official Kanon rate
> card. A starter inventory of 75 rooms is seeded using the real numbering
> pattern; extend to the full 124 from the Rooms screen.

## API overview

All endpoints require `Authorization: Bearer <token>` except login.

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/public/properties` | (public) Hotels list |
| GET | `/api/public/properties/:id/availability?check_in=&check_out=` | (public) Availability by room type |
| POST | `/api/public/bookings` | (public) Create an online booking |
| POST | `/api/auth/login` | Sign in, returns token |
| GET | `/api/properties` | List properties |
| POST | `/api/properties` | Add property (admin) |
| GET | `/api/properties/:id/room-types` | Rate card |
| GET | `/api/properties/:id/rooms` | Room inventory |
| GET | `/api/properties/:id/availability?check_in=&check_out=` | Free rooms |
| GET/POST | `/api/properties/:id/reservations` | List / create reservations |
| POST | `/api/reservations/:id/check-in` | Check in (assigns room) |
| POST | `/api/reservations/:id/check-out` | Check out (room → dirty) |
| POST | `/api/reservations/:id/cancel` | Cancel |
| GET/POST | `/api/reservations/:id/payments` | Payments & balance |
| GET | `/api/guests?q=` | Search guests |
| GET | `/api/properties/:id/dashboard` | Occupancy, arrivals, departures |

## Project structure

```
server.js                  Express entry point
src/db.js                  Schema, seed data, password hashing
src/auth.js                Sessions, login, users
src/core-routes.js         Brands, properties, room types, rooms, guests
src/reservation-routes.js  Reservations, availability, payments, dashboard
public/index.html          Marketing home page (home.css, home.js)
public/book.html           Guest booking website (booking.css, booking.js)
public/staff/              Staff login page (→ /admin)
public/admin/              Staff front-desk single-page app
src/public-routes.js       Public booking API (no login)
data/                      SQLite database (created at runtime, git-ignored)
```

## Database: Supabase (online) or local file

The system runs on **PostgreSQL** (for example a free **Supabase** project) when the
`DATABASE_URL` environment variable is set, and on a local SQLite file otherwise.
Tables are created automatically on first start. Step-by-step free online setup
(Supabase + Render): **[SETUP-ONLINE.md](SETUP-ONLINE.md)**.

## Demo for management review (free)

Set `DEMO_MODE=1` when you create the Render service (see SETUP-ONLINE.md) and the system loads fictional sample guests and bookings and two demo logins
(`manager@kanon.demo`, `frontdesk@kanon.demo`, password `KanonDemo2026`). Use a separate Supabase project for a
demo so sample data never mixes with real bookings. Share
`https://<demo-address>/demo.html`: a guide with what to try and feedback questions.

## Going live

**Now (free):** the public website runs on GitHub Pages and takes **booking requests**:
`public/request.html` collects dates, room type, guests, the guest's WhatsApp number,
optional email and other arrangements (airport transfer, early check-in…), then opens
WhatsApp with the request written out to reservations on **+249 91 239 0666**
(`HOTEL_WHATSAPP` in `public/request.js`). Staff confirm on WhatsApp and enter the
booking in the back office. No server is needed for this.

**Later (live online booking):** the system has two halves:

| Where | What | Address |
|---|---|---|
| **GitHub Pages** | The public website (home page + booking pages) | `https://mohamed-d1602.github.io/hotel-management-system/` |
| **Render** | The hotel server: booking API, database, staff back office | `https://<your-service>.onrender.com` |

The website on GitHub Pages calls the server for live availability and bookings,
so bookings land straight in the front desk.

1. **Create the server on Render:** Render → **New → Blueprint** → choose this repository.
   Render reads `render.yaml` (Starter plan + 1 GB disk for the database) and asks you
   for `ADMIN_PASSWORD`. Type a strong password there (10+ characters).
2. **Connect the website:** when Render shows the service address, put it in
   `public/config.js` (`RENDER_URL`) and commit. GitHub Pages rebuilds in a minute or two.
3. **Staff** sign in at `https://<your-service>.onrender.com/staff` (the website's
   *Staff login* button takes them there).

`PUBLIC_ORIGINS` (set in `render.yaml`) lists the websites allowed to use the public
booking API from another address.

## Pushing to GitHub

From inside this folder:

```bash
git init
git add .
git commit -m "Initial hotel management system"
git branch -M main
git remote add origin https://github.com/Mohamed-D1602/hotel-management-system.git
git push -u origin main
```

## Roadmap ideas

- Settings screen (change password, manage users from the UI)
- Invoices / folio printing
- Night audit and reporting (revenue by period, ADR, RevPAR)
- Housekeeping task assignments
- Arabic interface (RTL) alongside English
- Online booking widget for the Kanon Group website
