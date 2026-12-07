# Sub-Agent Manager

A simple admin system for managing M-Pesa sub-agents: their store and agent numbers, contacts, locations on a map, and documents (agreements and more). Built for one or two admin users.

## What it does

- **Home:** a dashboard with a short written summary of what needs you today, coverage bars (on the map, agreement on file, active), new submissions to review, a sub-agents tile, a storage-left tile, document and database storage meters, a to-do list built from your data (missing pins, missing agreements, links still open) and recently added sub-agents.
- **Alerts:** the bell at the top right shows each private-link submission and a warning when storage passes 75% (and again at 90%). It checks every minute and keeps a count of unseen alerts until you tap *Mark all seen*.
- **Search:** Spotlight-style search at the top of every page (Ctrl K or ⌘ K). It finds sub-agents by store number, agent number, name, area, phone or owner, and documents by title.
- **Sub-agents:** a map of Kenya with grouped pins. Click a number to open a floating panel listing the sub-agents in that area; click a pin for a card with numbers, phone and a link to the profile. Switch to **List** for a table with filters, CSV import and export.
- **Profile:** name, status, location, locked store and agent numbers, contact details, a mini map with directions, and document folders. Click a folder to see its documents, then open, download, upload a new version, or see older versions.
- **Add a sub-agent:** only the **store number** and **agent number** are needed (unique, checked as you type). The shop name is optional; without one the sub-agent shows as "Store 104029" until they fill it in. Press **Save and send link** to create them and get a private link in one step, or open *Add more details yourself* to type contact details, set the location and upload documents now.
- **Edit:** change any detail except the two numbers. Location can come from the phone's GPS, a place search, or clicking or dragging the pin on the map.
- **Delete a sub-agent:** the bin button on their profile. You type the store number to confirm. Their documents and files are deleted too, and the two numbers become free to use again.
- **Settings:** change your own name, email (the one you sign in with) and password (your current password is always needed; a new password signs out your other devices), see how many sub-agents and documents there are, storage used, and **Clear all data** (type DELETE to confirm). It deletes every sub-agent, document, file, link and extra folder; your admin account stays.
- **Documents:** every document across all sub-agents, by category, with search. Only **Agreements** exists at first; add new categories at any time.

- **Private self-update links:** on a profile, *Create private link* gives a one-time link (14 days) to send by WhatsApp or SMS. The sub-agent opens it on their phone (no account), fills in the shop name and contact details, sets the exact shop location by GPS, uploads documents and taps Submit. The profile updates and shows *Updated by the sub-agent*. They cannot change the store number or agent number. Only a fingerprint of each link's key is stored, so a link is shown once; create a new one any time (it cancels the old one).

### Rules the system enforces

- Store number and agent number are **required, unique, and can never be changed**. The database itself refuses a change, so names, owners and phones can change while files stay with the right store.
- Uploads are **5 MB at most** and must be PDF, JPG, PNG, Word or Excel. The file's contents are checked, not only its name.
- Every new upload of a document is kept as a **new version**; nothing is overwritten.
- No deadlines: you update documents whenever you choose.

### A typical day

1. **Add sub-agent** → type the store and agent number → **Save and send link** → send it on WhatsApp or SMS.
2. The sub-agent stands at the shop, opens the link, fills in the shop name and phone, taps **Use my current location**, adds photos of their documents and taps **Submit**.
3. The bell shows the submission and Home lists it under *Needs you*. Open the profile to check it.

## Requirements

- **Node.js 22.5 or newer** (it uses the SQLite built into Node). Running locally needs no `npm install`; the two packages (`pg`, `@vercel/blob`) are only used on Vercel.
- The browser loads the map (Leaflet, OpenStreetMap tiles) and place search (OpenStreetMap Nominatim) from the internet. Both are free; no API keys.

## Two ways to run it

| | On your computer or a server | On Vercel |
| --- | --- | --- |
| Database | SQLite file in `data/` | Neon Postgres (`DATABASE_URL`) |
| Documents | Files in `data/uploads/` | Private Vercel Blob store |
| Uploads | Through the app | Straight from the browser to Blob (Vercel caps requests at 4.5 MB) |

The app picks the mode by itself from the environment variables.

## Deploy on Vercel

1. Import this GitHub repository in Vercel (framework: **Other**). `vercel.json` sets the build, the `public/` folder and the Frankfurt (`fra1`) region.
2. **Storage › Create › Neon** (free plan), region **Frankfurt (eu-central-1)**, and connect it to the project. This adds `DATABASE_URL`. Tables are created on first use.
3. **Storage › Create › Blob**, access **Private**, and connect it to the project. This adds `BLOB_READ_WRITE_TOKEN`.
4. Environment variables: `SETUP_CODE` (a long random code, used once to create the admin account) and `NODEJS_HELPERS=0`.
5. Redeploy, open the site, enter the setup code and create your admin account. Setup switches itself off once an account exists.

**Going live:** after setup, open **Settings › Change name, email or password** and put in the real admin email and a strong password. Then use **Clear all data** to remove any test sub-agents.

To add another user later: `DATABASE_URL="<from Vercel>" npm run create-user -- them@example.com "password" "Name"` on your computer (after `npm install`).

## Run it on your computer

```bash
npm run create-user -- you@example.com "a strong password" "Your Name"
npm start
```

Open http://127.0.0.1:3000 and sign in. To try it with made-up sub-agents first, run `npm run seed:demo` on an empty database, then delete the `data` folder before entering real data.

`npm run create-user` with an existing email resets that user's password.

## Settings (environment variables)

| Variable | Default | What it does |
| --- | --- | --- |
| `PORT` | `3000` | Port to listen on |
| `HOST` | `127.0.0.1` | Address to listen on (keep this behind a web server such as Caddy) |
| `DATA_DIR` | `./data` | Where the database (`app.db`) and uploaded files (`uploads/`) live |
| `COOKIE_SECURE` | `false` | Set to `true` when served over HTTPS (it should be in production) |
| `SESSION_DAYS` | `14` | How long a sign-in lasts |
| `STORAGE_LIMIT_MB` | `1024` | Document storage you have (Vercel Blob Hobby: 1 GB); the storage meter and alerts use it |
| `DB_LIMIT_MB` | `512` | Database size you have (Neon free: 0.5 GB) |

## Put it online (small VPS, e.g. Hetzner)

1. Install Node.js 22 LTS and copy this folder to `/opt/subagent-manager`.
2. Create the first user: `cd /opt/subagent-manager && npm run create-user -- you@example.com "password" "Name"`.
3. Run it as a service, `/etc/systemd/system/subagent-manager.service`:

   ```ini
   [Unit]
   Description=Sub-Agent Manager
   After=network.target

   [Service]
   WorkingDirectory=/opt/subagent-manager
   Environment=PORT=3000 COOKIE_SECURE=true DATA_DIR=/var/lib/subagent-manager
   ExecStart=/usr/bin/node --disable-warning=ExperimentalWarning server.js
   Restart=always
   User=www-data

   [Install]
   WantedBy=multi-user.target
   ```

   Then: `sudo mkdir -p /var/lib/subagent-manager && sudo chown www-data /var/lib/subagent-manager && sudo systemctl enable --now subagent-manager`.
4. HTTPS with Caddy (`/etc/caddy/Caddyfile`), pointing your domain's DNS at the server first:

   ```
   agents.yourdomain.co.ke {
     reverse_proxy 127.0.0.1:3000
     request_body {
       max_size 6MB
     }
   }
   ```

HTTPS matters for more than security: phones only share GPS location with sites served over HTTPS.

## Backups

On Vercel: Neon keeps point-in-time history of the database (see Backup & Restore in the Neon dashboard), and Blob files are stored redundantly by Vercel. For an extra copy, run `pg_dump "$DATABASE_URL" > backup.sql` from your computer.

On your own server:

```bash
npm run backup                          # writes backups/<date>/ with app.db and uploads/
BACKUP_DIR=/mnt/backup BACKUP_KEEP=30 npm run backup
```

It is safe to run while the app is running. Schedule it daily with cron, and copy the backup folder off the server (for example to a storage box or another machine).

To restore: stop the app, put `app.db` and `uploads/` back into `DATA_DIR`, start the app.

## Import from Excel

In Excel choose **File › Save As › CSV**, then **Sub-agents › List › Import CSV**. Required columns: `store_number`, `agent_number`, `name`. Optional: `status`, `owner`, `operator`, `phone`, `alt_phone`, `email`, `id_number`, `area`, `county`, `landmark`, `latitude`, `longitude`. A template is in `public/import-template.csv`. Rows with a missing or duplicate number are skipped and listed so you can fix them.

## Tests

```bash
npm test
```

Runs on SQLite by default. `TEST_PG=1 TEST_PG_ARGS="-h <host> -U <user> -d <db>" npm test` runs the same suite against a real Postgres (needs `psql`). Covers sign-in, unique and locked numbers, uploads and versions, the 5 MB limit, file-type checks, downloads, search, CSV import and cross-site request blocking.

## Notes

- Place search uses OpenStreetMap's free Nominatim service, which asks for light use (about one search a second). That is fine for one or two users.
- Map tiles come from OpenStreetMap (free, no key; fine for light use by one or two people), credited on the map.
- Files are stored on disk under random names and only served to signed-in users.

## Project layout

```
server.js            web server and API (also used by Vercel through api/index.js)
api/index.js         Vercel function entry
vercel.json          Vercel build, region, routing and security headers
lib/db.js            database tables and queries (SQLite or Postgres)
lib/sql.js           small adapter over SQLite and Postgres
lib/auth.js          passwords and sign-in sessions
lib/files.js         upload checks and storage (disk or private Vercel Blob)
lib/config.js        settings
public/              the web app (index.html, app.js, app.css), menu icons and app icon (favicon.svg, apple-touch-icon.png)
scripts/             create-user, backup, seed-demo, build (bundles the Blob uploader)
test/api.test.js     automated tests
```
