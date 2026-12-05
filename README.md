# Sub-Agent Manager

A simple admin system for managing M-Pesa sub-agents: their store and agent numbers, contacts, locations on a map, and documents (agreements and more). Built for one or two admin users.

## What it does

- **Home:** totals (active, suspended, closed), areas covered, documents stored, quick actions, sub-agents by area and recently added.
- **Search:** Spotlight-style search at the top of every page (Ctrl K or ⌘ K). It finds sub-agents by store number, agent number, name, area, phone or owner, and documents by title.
- **Sub-agents:** a map of Kenya with grouped pins. Click a number to open a floating panel listing the sub-agents in that area; click a pin for a card with numbers, phone and a link to the profile. Switch to **List** for a table with filters, CSV import and export.
- **Profile:** name, status, location, locked store and agent numbers, contact details, a mini map with directions, and document folders. Click a folder to see its documents, then open, download, upload a new version, or see older versions.
- **Add / edit:** store number and agent number are required and must be unique (checked as you type). Location can come from the phone's GPS, a place search, or clicking or dragging the pin on the map.
- **Documents:** every document across all sub-agents, by category, with search. Only **Agreements** exists at first; add new categories at any time.

### Rules the system enforces

- Store number and agent number are **required, unique, and can never be changed**. The database itself refuses a change, so names, owners and phones can change while files stay with the right store.
- Uploads are **5 MB at most** and must be PDF, JPG, PNG, Word or Excel. The file's contents are checked, not only its name.
- Every new upload of a document is kept as a **new version**; nothing is overwritten.
- No alerts or deadlines: you update documents whenever you choose.

## Requirements

- **Node.js 22.5 or newer** (it uses the SQLite built into Node). Nothing else to install: there are no npm packages.
- The browser loads the map (Leaflet, CARTO/OpenStreetMap tiles) and place search (OpenStreetMap Nominatim) from the internet. Both are free; no API keys.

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

Covers sign-in, unique and locked numbers, uploads and versions, the 5 MB limit, file-type checks, downloads, search, CSV import and cross-site request blocking.

## Notes

- Place search uses OpenStreetMap's free Nominatim service, which asks for light use (about one search a second). That is fine for one or two users.
- Map tiles come from CARTO's free basemap, with OpenStreetMap data, credited on the map.
- Files are stored on disk under random names and only served to signed-in users.

## Project layout

```
server.js            web server and API
lib/db.js            database tables and queries
lib/auth.js          passwords and sign-in sessions
lib/files.js         upload checks and storage
lib/config.js        settings
public/              the web app (index.html, app.js, app.css)
scripts/             create-user, backup, seed-demo
test/api.test.js     automated tests
```
