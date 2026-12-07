# Put the Kanon hotel system online (free): Supabase + Render

About 15 minutes. Everything here is on free plans.

## 1. Create the database on Supabase

1. Go to **https://supabase.com** → **Start your project** → sign in with **GitHub**.
2. **New project**
   - Name: `kanon-hotels`
   - Database password: click **Generate a password**, then **copy it somewhere safe**
     (you need it in step 2, and Supabase won't show it again).
   - Region: the closest to Khartoum, e.g. **Frankfurt (eu-central-1)**.
   - Plan: **Free**.
3. Wait until the project is ready (about 2 minutes).
4. Click **Connect** (top of the project page) → choose **Session pooler** → copy the URI.
   It looks like:
   `postgresql://postgres.abcdefghijk:[YOUR-PASSWORD]@aws-0-eu-central-1.pooler.supabase.com:5432/postgres`
5. Replace `[YOUR-PASSWORD]` (including the brackets) with your database password.
   This full line is your **DATABASE_URL**. Keep it private.

You don't need to create any tables: the system creates them itself on first start.

## 2. Put the server on Render

1. Go to **https://dashboard.render.com** → sign in with **GitHub**.
2. **New → Blueprint** → choose the `hotel-management-system` repository.
3. Render asks for three values:
   - **DATABASE_URL**: paste the line from step 1.5.
   - **ADMIN_PASSWORD**: your admin password (10+ characters).
   - **DEMO_MODE**: type `1` for sample data (management demo), or leave empty.
4. Click **Apply** and wait for **Live** (3–5 minutes). Render shows your address,
   e.g. `https://kanon-hotels.onrender.com`.

## 3. Sign in

- Back office: `https://<your-render-address>/staff` → `admin@kanon.example` + your ADMIN_PASSWORD.
- Add staff: **Settings → Add staff account**.
- Website: `https://<your-render-address>/` (the requests from it land in **Requests** automatically).

## 4. Connect the GitHub Pages website (optional)

So requests sent from `mohamed-d1602.github.io` also land in **Requests** automatically:
open `public/config.js` and set `RENDER_URL` to your Render address (no slash at the end).

## Using the same database from the hotel computer

In the computer copy, add this line to the `.env` file and restart:

```
DATABASE_URL=postgresql://postgres.xxxx:your-password@aws-0-eu-central-1.pooler.supabase.com:5432/postgres
```

The computer copy then shows the same data as the online system. Without `DATABASE_URL`
it uses its own local file instead.

## Good to know

- Free Render sleeps after 15 minutes without visitors; the first visit then takes about a minute.
- Supabase's free plan pauses a project after about a week with very little database activity.
  Daily hotel use keeps it active. If it does pause, open the Supabase dashboard and click
  **Resume project**: the data is kept.
- The free plan keeps **no automatic backups**. Export your tables regularly
  (Supabase → Table Editor → a table → Export to CSV), or upgrade later for daily backups.
