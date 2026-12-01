# EmoGo: experience sampling on your phone

**Author:** Yuan-Chang Sun (R14946006)

Three times a day, EmoGo asks how you feel. Each check-in collects:

| Data | Type | How it is collected |
|---|---|---|
| **Sentiment** | structured, active | Mood (1–5) and energy (1–5) scales, plus an optional note |
| **Vlog** | unstructured, active | 1-second selfie video recorded with `expo-camera` |
| **GPS** | structured, passive | Latitude and longitude taken automatically with `expo-location` when the check-in is saved |

## Data flow

1. Each check-in is saved to **SQLite on the phone** (`expo-sqlite`).
2. It is then uploaded to the **FastAPI** backend, which stores it in **MongoDB**. Videos are stored in GridFS.
3. If the phone is offline or the server is asleep, records stay queued and are retried when the app opens.
4. Each record carries a UUID (`client_id`), so retries never create duplicates.
5. Times are the phone's own check-in times (`client_time`), not upload times.

```
frontend/   Expo (SDK 58) + expo-router app
  app/(tabs)/index.js      Home: start check-in, today's progress, upload status
  app/checkin.js           questionnaire → 1-second vlog → save (+ GPS)
  app/(tabs)/history.js    every record on the phone and whether it is uploaded
  app/(tabs)/settings.js   participant ID, server URL, reminder times, tests, JSON export
  lib/                     db.js (SQLite) · api.js (upload queue) · notify.js (3 daily reminders)
backend/    FastAPI + MongoDB
  main.py                  upload API, read API, export page and downloads
render.yaml                Render deployment of the backend
```

## Backend endpoints

| Endpoint | What it does |
|---|---|
| `GET /export` | **Data export page**: summary per data type (count, first, last, time span), tables, playable vlogs, download buttons |
| `GET /export/sentiments.csv` · `/export/gps.csv` · `/export/vlogs.zip` · `/export/vlogs.csv` · `/export/all.json` | Downloads |
| `POST /api/sentiments` · `/api/gps` (JSON) · `/api/vlogs` (multipart) | Uploads from the app |
| `GET /api/sentiments` · `/api/gps` · `/api/vlogs` · `/api/summary` | JSON read API |
| `GET /vlogs/{id}` | Stream one video (`?download=true` to save it) |
| `GET /docs` | Interactive API documentation |
| `GET /healthz` | Database check |

## Run

**Backend, locally:**
```bash
cd backend && pip install -r requirements.txt
MONGODB_URI="mongodb+srv://…" uvicorn main:app --reload
```

**Frontend, in Expo Go:**
```bash
cd frontend && npm install
npx expo install expo-camera expo-location expo-notifications expo-sqlite expo-sharing expo-file-system expo-constants expo-status-bar
npx expo start --tunnel
```

**Android preview APK:**
```bash
npm install -g eas-cli && eas login
eas init
eas build -p android --profile preview
```
