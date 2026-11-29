# Chef iQ Temperature Monitor

A self-hosted web application for real-time temperature monitoring of Chef iQ Bluetooth probes. Built with Python/FastAPI backend and React/TypeScript frontend.

## Features

- **Real-time Temperature Monitoring**: WebSocket-based live updates (1-2 second latency)
- **Multi-Probe Support**: Automatically discovers and tracks multiple Chef iQ probes
- **9 Sensors Per Probe**: Food temp, ambient temp, 4 probe tips, battery, SoC temp, signal strength
- **True core estimate**: Finds the coldest point along the probe from the 4 tip sensors (can lie between sensors), ignoring sensors that are out of the meat; drives the display, predictions and notifications
- **Cooks**: A cook holds one or more probes, each with its own placement (e.g. Breast / Thigh), preset, target and carryover; probes can be added or removed mid-cook. Templates such as Turkey pre-fill several probes
- **Cook-time prediction**: Heat-curve (Newton's law) ETA per probe, with confidence and stall detection; the cook is ready when its slowest probe is
- **Food safety**: Tracks the Salmonella log reduction of each probe's core using the USDA FSIS lethality tables (meat 6.5-log, chicken and turkey 7-log by fat %). A probe is only "ready" once it has reached its pull temperature *and* its log reduction, so lower targets like 150°F chicken work when held long enough
- **Cook notifications**: Toast, chime and desktop notification 10°F before the pull temp and when it's reached
- **Cook history**: Past cooks with stats, full chart and editable notes
- **Historical Data**: SQLite stores every reading taken during a cook (nothing is saved outside cooks)
- **Named Probes**: Assign friendly names to your probes
- **Modern UI**: Clean, responsive React dashboard with dark mode support

## Architecture

- **Backend**: FastAPI (Python 3.15)
  - BLE scanning with `bleak` library
  - Chef iQ protocol parsing via `chefiq-ble`
  - SQLite database with SQLAlchemy ORM
  - WebSocket for real-time updates
  - REST API for historical data

- **Frontend**: React + TypeScript + Vite
  - Zustand for state management
  - Tailwind CSS for styling
  - Recharts for historical graphs (future)
  - React Hot Toast for notifications

## Prerequisites

### For Local Development (Windows)
- Python 3.15 (`py -3.15 -m venv venv`)
- Node.js 24+
- Bluetooth adapter

### For Docker Deployment (Linux/Proxmox)
- Docker and Docker Compose
- USB Bluetooth adapter
- BlueZ Bluetooth stack (Linux only)

## Quick Start (Local Development on Windows)

### 1. Backend Setup

```bash
# Navigate to backend directory
cd backend

# Create virtual environment
python -m venv venv

# Activate virtual environment
venv\Scripts\activate

# Install dependencies
pip install -r requirements.txt

# Run the backend
uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```

The backend will be available at `http://localhost:8000`
- API documentation: `http://localhost:8000/docs`
- Health check: `http://localhost:8000/health`

### 2. Frontend Setup

```bash
# Navigate to frontend directory (in a new terminal)
cd frontend

# Install dependencies
npm install

# Run development server
npm run dev
```

The frontend will be available at `http://localhost:5173`

### 3. Wake Up Your Probes

- Take your Chef iQ probes off their charging dock
- They should start broadcasting within a few seconds
- Probes will appear in the dashboard automatically

## Docker Deployment (Proxmox / Linux)

The app runs as two containers: the backend (Bluetooth scanner + API) and nginx (the
dashboard). nginx also forwards `/api` and `/ws` to the backend, so the browser only ever
talks to `http://<server-ip>/`: there's no IP address to configure, and the API isn't
exposed separately on the network.

### 1. Give the server Bluetooth

Use a **VM** (Debian 12/13 or Ubuntu 24.04), not an LXC container; Bluetooth passthrough
to LXC is much harder. Plug a USB Bluetooth adapter into the Proxmox host, then in the
Proxmox UI open the VM → **Hardware → Add → USB Device → Use USB Vendor/Device ID**, pick
the adapter, and reboot the VM. Inside the VM:

```bash
sudo apt update && sudo apt install -y bluez curl ca-certificates git
sudo systemctl enable --now bluetooth
bluetoothctl show          # should list a controller with "Powered: yes"
```

The probes have roughly 30–50 ft of Bluetooth range, so the adapter needs to be near
where you cook. A USB extension cable helps if the server is far from the kitchen.

### 2. Install Docker

```bash
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER   # then log out and back in
```

### 3. Get the code and start it

```bash
git clone https://github.com/michaelvitucci1/chef-iq.git
cd chef-iq
docker compose up -d --build
```

Open `http://<vm-ip>/` from any device on your network. Port 80 must be free on the VM.
Optionally set your time zone for log timestamps: `TZ=America/New_York docker compose up -d`.

### 4. Check it

```bash
docker compose ps                       # both running; backend "healthy"
docker compose logs -f backend          # "BLE scanner started" and probe readings
```

### Updating

```bash
git pull && docker compose up -d --build
```

Cook history lives in `./data/chefiq.db` on the VM and survives rebuilds.

### Docker notes

- `network_mode: host` and `privileged: true` let the backend scan Bluetooth through the
  host's BlueZ service (via the mounted `/var/run/dbus` socket).
- The backend listens only on `127.0.0.1:8000`; everything goes through nginx on port 80.
- There's **no login**: keep it on your home network, or use a VPN (e.g. Tailscale) for
  remote access rather than forwarding port 80 to the internet.
- On **Windows**, Docker Desktop can't pass Bluetooth through; use local development instead.

## Project Structure

```
chef-iq/
├── backend/
│   ├── app/
│   │   ├── main.py                 # FastAPI app entry point
│   │   ├── database.py             # SQLAlchemy setup
│   │   ├── models.py               # Database models
│   │   ├── schemas.py              # Pydantic schemas
│   │   ├── api/                    # REST API endpoints
│   │   │   ├── probes.py
│   │   │   ├── readings.py
│   │   │   ├── cooks.py
│   │   │   └── websocket.py
│   │   └── services/               # Business logic
│   │       ├── ble_scanner.py      # BLE scanning (refactored from chefiq_logger.py)
│   │       ├── websocket_manager.py
│   │       ├── cook_service.py     # Active-cook notifications
│   │       ├── core.py             # True-core estimate from tip sensors
│   │       ├── food_safety.py      # FSIS lethality tables + log-reduction math
│   │       ├── prediction.py       # Cook-time prediction model
│   │       └── history.py          # Time-bucketed reading series
│   ├── requirements.txt
│   └── Dockerfile
│
├── frontend/
│   ├── src/
│   │   ├── App.tsx                 # Main app component
│   │   ├── types/                  # TypeScript types
│   │   ├── store/                  # Zustand state management
│   │   ├── services/               # API client
│   │   ├── hooks/                  # React hooks (WebSocket)
│   │   └── components/
│   │       └── Dashboard/          # Dashboard UI
│   ├── package.json
│   ├── Dockerfile
│   └── nginx.conf
│
├── data/                           # SQLite database (created automatically)
├── docker-compose.yml
├── .env.example
└── README.md
```

## API Endpoints

### Probes
- `GET /api/v1/probes` - List all probes
- `GET /api/v1/probes/{id}` - Get probe details
- `PATCH /api/v1/probes/{id}` - Update probe (name, color)
- `DELETE /api/v1/probes/{id}` - Soft delete probe

### Readings
- `GET /api/v1/readings?probe_id=1&sensor_type=food_temperature` - Get historical readings
- `GET /api/v1/readings/latest?probe_id=1` - Most recent value of each sensor (any age)
- `GET /api/v1/readings/history?probe_id=1&hours=4&sensors=food_temperature,ambient_temperature` - Downsampled history for charts (`max_points` controls resolution)
- `GET /api/v1/readings/stats?probe_id=1&sensor_type=food_temperature&hours=24` - Get statistics

### Cooks
A cook has one or more probes (`probes`), each with its own `label`, `protein`, `target_temp` and `carryover`.
A probe can only be in one running cook at a time.
- `GET /api/v1/cooks` - Cook history, newest first (`probe_id` filters to cooks that used a probe)
- `GET /api/v1/cooks/active` - Running cooks, with a live prediction per probe
- `POST /api/v1/cooks` - Start a cook: `{"name", "notes", "probes": [{"probe_id", "label", "protein", "target_temp", "carryover"}]}`
- `GET /api/v1/cooks/{id}` - Cook details
- `PATCH /api/v1/cooks/{id}` - Rename or edit notes
- `POST /api/v1/cooks/{id}/stop` - Stop the cook and record final stats for each probe
- `DELETE /api/v1/cooks/{id}` - Delete a cook (readings are kept)
- `POST /api/v1/cooks/{id}/probes` - Add a probe to a running cook
- `PATCH /api/v1/cooks/{id}/probes/{cook_probe_id}` - Change a probe's label or targets (re-arms its notifications)
- `DELETE /api/v1/cooks/{id}/probes/{cook_probe_id}` - Take a probe out of a running cook (kept in history)

`GET /api/v1/readings/history` also accepts `cook_probe_id` to chart a probe's time in a cook.

### Food safety
- `GET /api/v1/safety/standards` - The FSIS time-temperature tables used for lethality

Each probe in a cook can set `safety_standard` (`meat`, `chicken`, `turkey` or null) and, for poultry, `fat_pct` (1–12; null means unknown, which uses the 12% column).

### WebSocket
- `ws://localhost:8000/ws/live` - Real-time updates

## WebSocket Messages

### Reading Update
```json
{
  "type": "reading_update",
  "probe_id": 1,
  "mac_address": "E1:E6:08:92:A5:ED",
  "readings": [
    {"sensor": "food_temperature", "value": 165.2},
    {"sensor": "ambient_temperature", "value": 350.0},
    ...
  ],
  "timestamp": "2026-11-28T12:00:00Z"
}
```

### Cook Event
```json
{
  "type": "cook_event",
  "event": "approaching",
  "cook_id": 3,
  "cook_probe_id": 7,
  "probe_id": 1,
  "name": "Turkey · Thigh",
  "core_temp": 166.2,
  "pull_temp": 175.0,
  "all_done": false,
  "message": "Turkey · Thigh: almost there, core is 166°F (pull at 175°F)",
  "timestamp": "2026-11-28T12:00:00Z"
}
```
`event` is `approaching` (10°F before the pull temp) or `done`; each fires once per probe in a cook. `all_done` is true on the `done` event that completes the last probe.

## Core Temperature Estimate

The CQ60 reports four tip sensors along the shaft (tip 1 at the point, tip 4 nearest the
handle) and its own "food" value, which is simply the coldest of tips 1–3. For every
temperature packet, `services/core.py` estimates the true core instead:

1. **Out-of-meat sensors are dropped.** Sensors at the handle end that read close to ambient,
   while deeper ones don't, are treated as being in air (probe not fully inserted).
2. **A curve is fitted** through the remaining sensors (temperature vs. position, assuming
   even spacing). If its lowest point falls between sensors, as it does when the probe passes
   through the centre, that point is the core, capped at 5°F below the coldest sensor so
   noise can't extrapolate.
3. **Direction:** while heating the core is the *coldest* point. Only when ambient is clearly
   below every sensor (resting, or cooling) is the core the *hottest* point. Ambiguous cases
   use the coldest point, so the estimate can understate doneness but never overstate it.

The result is stored as `core_temperature` (plus `core_position`, 1.0–4.0) alongside the raw
readings. After changing the algorithm, recompute stored values with
`venv/Scripts/python scripts/backfill_core.py --recompute` (from `backend/`).

## Food Safety (Salmonella Lethality)

Source: USDA FSIS, *Cooking Guideline for Meat and Poultry Products (Revised Appendix A)*,
December 2021. Table 2 (meat, 6.5-log), Table 3 (chicken, 7-log, by fat %) and Table 4
(turkey, 7-log, by fat %) give the dwell time needed at each internal temperature. FSIS treats
"hold" or "rest" time as dwell time, so lethality keeps counting through the rest for as long as
the probe stays in the cook.

**How it's calculated:** each interval at core temperature *T* adds `dt / dwell(T)` of the
required reduction, and the target is met when the total reaches 1. That's "cumulative or
integrated lethality", which goes beyond what the FSIS tables themselves credit, so every other
choice is conservative:
- temperatures are rounded **down** to the whole-degree table row;
- nothing counts below the lowest row (130°F meat, 136°F poultry);
- the lower of two consecutive readings is used, and gaps over 30 s get no credit;
- unknown poultry fat uses the 12% column, as FSIS directs;
- the core estimate itself is the conservative coldest-point value.

**Readiness:** a probe with a standard is "ready" only when its pull temperature *and* its log
reduction have both been reached. Reaching pull temperature first triggers a "hold for food
safety" notification with the time still needed at the current temperature.

**Danger zone:** FSIS recommends keeping the total time between 50 and 130°F while heating to 6
hours or less. The app warns when a probe exceeds that.

**Defaults:** poultry, ground meat, roasts, brisket, pork shoulder and chops track a standard.
Intact steaks and lamb don't by default, because their contamination is on the surface, but any
probe can turn tracking on.

**Limits:** relative humidity and come-up time are also FSIS critical parameters, and a probe
can't measure them. This is a guide for home cooking, not a validated HACCP process.

## Cook-Time Prediction

Food heats at a rate proportional to the gap between the cooking temperature and the food
(Newton's law of heating): `dT/dt = k · (T_ambient − T_food)`. Every request to
`/cooks/active` fits `k` to the last 30 minutes of core and ambient readings and solves for
the time to reach the pull temperature (`target − carryover`), assuming the cooking temperature
holds at its recent average. Because the gap shrinks as the food warms, the estimate slows
down near the end the way real cooks do. A plateau (such as the brisket stall), or a
cooking temperature below the pull temperature, is reported instead of an ETA.

## Troubleshooting

### Probes Not Appearing

1. **Check if probes are awake**
   - Remove probes from charging dock
   - Wait 5-10 seconds for them to start broadcasting

2. **Check BLE scanner logs**
   ```bash
   # Local development
   # Watch the backend terminal for "Listening for Chef iQ probes..."

   # Docker
   docker logs chefiq-backend
   ```

3. **Verify Bluetooth adapter**
   ```bash
   # Linux/Proxmox
   hciconfig
   # Should show your Bluetooth adapter

   # Windows
   # Check Device Manager for Bluetooth adapter
   ```

### WebSocket Not Connecting

1. Check the browser console for errors
2. Verify the backend is running: `curl http://localhost:8000/health` (on the server)
3. Docker: the dashboard must be opened through nginx (`http://<server-ip>/`), which forwards `/ws`

### Docker Container Can't Access Bluetooth

1. Verify USB passthrough in Proxmox
2. Check D-Bus socket is shared: `ls -la /var/run/dbus`
3. Ensure container has `privileged: true` and `network_mode: host`

## Database

The SQLite database is stored at `./data/chefiq.db` and contains:

- **probes**: Discovered probes with metadata
- **readings**: Time-series temperature data, recorded **only while a probe is in a running cook**. Outside a cook, readings are still broadcast live (and the latest value per probe is kept in memory for `/readings/latest`), but nothing is written
- **cooks**: Cook sessions (name, notes, start/end)
- **cook_probes**: Each probe's part in a cook: placement, targets, timing, summary stats and food-safety progress (`safety_standard`, `fat_pct`, `lethality`, `safe_at`, `danger_zone_seconds`). `log_reduction` readings are stored for charting

### Backup Database

```bash
# Copy the database file
cp ./data/chefiq.db ./data/chefiq_backup_$(date +%Y%m%d).db

# Or use SQLite backup command
sqlite3 ./data/chefiq.db ".backup ./data/chefiq_backup.db"
```

## Development

### Adding New Features

1. **Backend**: Add endpoints in `backend/app/api/`
2. **Frontend**: Add components in `frontend/src/components/`
3. **Database**: Update models in `backend/app/models.py`

### Code Style

- **Backend**: Follow PEP 8
- **Frontend**: Use ESLint + Prettier (configured in Vite)

## Future Enhancements

- Email/SMS/push cook notifications
- Multi-user accounts
- Mobile app (React Native)
- Data export (CSV/JSON)
- Learn prediction from past cooks of the same protein

## Credits

- Built using the [`chefiq-ble`](https://pypi.org/project/chefiq-ble/) library for Chef iQ protocol parsing
- Original BLE logger concept from `chefiq_logger.py`
- Developed with Claude Code

## License

MIT License - feel free to use and modify for your own projects!

## Support

For issues or questions:
1. Check the troubleshooting section above
2. Review backend logs: `docker logs chefiq-backend`
3. Check browser console for frontend errors
4. Verify probe is within Bluetooth range (~30-50 feet)
