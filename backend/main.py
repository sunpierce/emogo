"""
EmoGo backend: FastAPI + MongoDB (Atlas).

Collects the three data types sent by the EmoGo app and lets anyone with the link
browse and download them:
  * sentiments  - structured, active   (questionnaire answers)
  * vlogs       - unstructured, active (1-second videos, stored in MongoDB GridFS)
  * gps         - structured, passive  (lat/lng captured with each check-in)

Environment variables
  MONGODB_URI   mongodb+srv://USER:PASSWORD@cluster.xxxxx.mongodb.net/   (required)
  MONGODB_DB    database name (default "emogo")
  API_KEY       optional; if set, uploads must send the header  X-API-Key: <API_KEY>
  TZ_NAME       time zone for the export page (default "Asia/Taipei")
"""
import csv
import html
import io
import os
import zipfile
from datetime import datetime, timezone
from typing import Optional
from zoneinfo import ZoneInfo

import gridfs
from bson import ObjectId
from fastapi import FastAPI, File, Form, Header, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse, Response, StreamingResponse
from pydantic import BaseModel, Field
from pymongo import ASCENDING, MongoClient
from pymongo.errors import DuplicateKeyError

MONGODB_URI = os.getenv("MONGODB_URI", "mongodb://localhost:27017")
DB_NAME = os.getenv("MONGODB_DB", "emogo")
API_KEY = os.getenv("API_KEY", "")
TZ = ZoneInfo(os.getenv("TZ_NAME", "Asia/Taipei"))
MAX_VLOG_BYTES = 15 * 1024 * 1024

client = MongoClient(MONGODB_URI, serverSelectionTimeoutMS=10000, tz_aware=True)
db = client[DB_NAME]
fs = gridfs.GridFS(db, collection="vlogs")

app = FastAPI(title="EmoGo API", version="1.0",
              description="Experience-sampling backend: sentiments, 1-second vlogs and GPS.")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])


@app.on_event("startup")
def make_indexes():
    try:
        # client_id makes uploads idempotent: the app can safely retry after a network error
        db.sentiments.create_index("client_id", unique=True, sparse=True)
        db.gps.create_index("client_id", unique=True, sparse=True)
        db["vlogs.files"].create_index("metadata.client_id", unique=True, sparse=True)
        for c in ("sentiments", "gps"):
            db[c].create_index([("client_time", ASCENDING)])
    except Exception as e:                       # the app still starts; /healthz will show the problem
        print("index creation failed:", e)


# ---------------------------------------------------------------- helpers
def check_key(key: Optional[str]):
    if API_KEY and key != API_KEY:
        raise HTTPException(401, "Missing or wrong X-API-Key")


def parse_time(s: Optional[str]) -> datetime:
    """ISO-8601 from the phone -> aware UTC datetime (falls back to now)."""
    if not s:
        return datetime.now(timezone.utc)
    try:
        t = datetime.fromisoformat(s.replace("Z", "+00:00"))
    except ValueError:
        raise HTTPException(422, f"client_time must be ISO-8601, got {s!r}")
    if t.tzinfo is None:
        t = t.replace(tzinfo=timezone.utc)
    return t.astimezone(timezone.utc)


def local(t: Optional[datetime]) -> str:
    return t.astimezone(TZ).strftime("%Y-%m-%d %H:%M:%S") if t else ""


def iso(t: Optional[datetime]) -> str:
    return t.astimezone(timezone.utc).isoformat().replace("+00:00", "Z") if t else ""


def insert_once(coll, doc):
    try:
        res = coll.insert_one(doc)
        return {"ok": True, "id": str(res.inserted_id), "duplicate": False}
    except DuplicateKeyError:
        old = coll.find_one({"client_id": doc["client_id"]}, {"_id": 1})
        return {"ok": True, "id": str(old["_id"]), "duplicate": True}


# ---------------------------------------------------------------- upload API
class SentimentIn(BaseModel):
    client_id: str = Field(..., description="UUID generated on the phone (for idempotent retries)")
    participant: str = "anonymous"
    client_time: str = Field(..., description="ISO-8601 time of the check-in on the phone")
    mood: int = Field(..., ge=1, le=5, description="1 = very negative … 5 = very positive")
    energy: Optional[int] = Field(None, ge=1, le=5, description="1 = very tired … 5 = very energetic")
    note: Optional[str] = Field(None, max_length=500)


class GpsIn(BaseModel):
    client_id: str
    participant: str = "anonymous"
    client_time: str
    lat: float = Field(..., ge=-90, le=90)
    lng: float = Field(..., ge=-180, le=180)
    accuracy: Optional[float] = None
    source: Optional[str] = "check-in"


@app.post("/api/sentiments", tags=["upload"])
def add_sentiment(item: SentimentIn, x_api_key: Optional[str] = Header(None)):
    check_key(x_api_key)
    doc = item.model_dump()
    doc["client_time"] = parse_time(item.client_time)
    doc["received_at"] = datetime.now(timezone.utc)
    return insert_once(db.sentiments, doc)


@app.post("/api/gps", tags=["upload"])
def add_gps(item: GpsIn, x_api_key: Optional[str] = Header(None)):
    check_key(x_api_key)
    doc = item.model_dump()
    doc["client_time"] = parse_time(item.client_time)
    doc["received_at"] = datetime.now(timezone.utc)
    return insert_once(db.gps, doc)


@app.post("/api/vlogs", tags=["upload"])
async def add_vlog(file: UploadFile = File(...), client_id: str = Form(...), client_time: str = Form(...),
                   participant: str = Form("anonymous"), duration_s: float = Form(1.0),
                   x_api_key: Optional[str] = Header(None)):
    check_key(x_api_key)
    old = db["vlogs.files"].find_one({"metadata.client_id": client_id}, {"_id": 1})
    if old:
        return {"ok": True, "id": str(old["_id"]), "duplicate": True}
    data = await file.read()
    if not data:
        raise HTTPException(422, "Empty video file")
    if len(data) > MAX_VLOG_BYTES:
        raise HTTPException(413, "Video too large (max 15 MB)")
    ctype = file.content_type or "video/mp4"
    fid = fs.put(data, filename=file.filename or f"{client_id}.mp4", content_type=ctype,
                 metadata={"client_id": client_id, "participant": participant,
                           "client_time": parse_time(client_time), "duration_s": duration_s,
                           "received_at": datetime.now(timezone.utc)})
    return {"ok": True, "id": str(fid), "duplicate": False, "bytes": len(data)}


# ---------------------------------------------------------------- read API
def all_sentiments():
    return list(db.sentiments.find({}, {"_id": 0}).sort("client_time", ASCENDING))


def all_gps():
    return list(db.gps.find({}, {"_id": 0}).sort("client_time", ASCENDING))


def all_vlogs():
    rows = []
    for f in db["vlogs.files"].find({}).sort("metadata.client_time", ASCENDING):
        m = f.get("metadata") or {}
        rows.append({"id": str(f["_id"]), "client_id": m.get("client_id"), "participant": m.get("participant"),
                     "client_time": m.get("client_time"), "duration_s": m.get("duration_s"),
                     "bytes": f.get("length"), "content_type": f.get("contentType") or "video/mp4",
                     "filename": f.get("filename"), "received_at": m.get("received_at")})
    return rows


def jsonable(rows):
    return [{k: (iso(v) if isinstance(v, datetime) else v) for k, v in r.items()} for r in rows]


@app.get("/api/sentiments", tags=["read"])
def list_sentiments():
    return jsonable(all_sentiments())


@app.get("/api/gps", tags=["read"])
def list_gps():
    return jsonable(all_gps())


@app.get("/api/vlogs", tags=["read"])
def list_vlogs():
    rows = jsonable(all_vlogs())
    for r in rows:
        r["url"] = f"/vlogs/{r['id']}"
    return rows


@app.get("/vlogs/{vid}", tags=["read"])
def get_vlog(vid: str, download: bool = False):
    try:
        f = fs.get(ObjectId(vid))
    except Exception:
        raise HTTPException(404, "Vlog not found")
    ext = ".mov" if "quicktime" in (f.content_type or "") else ".mp4"
    disp = "attachment" if download else "inline"
    stamp = local((f.metadata or {}).get("client_time")).replace(" ", "_").replace(":", "")
    return Response(f.read(), media_type=f.content_type or "video/mp4",
                    headers={"Content-Disposition": f'{disp}; filename="vlog_{stamp}_{vid[-6:]}{ext}"'})


# ---------------------------------------------------------------- export / download
def csv_response(rows, cols, name):
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(cols + ["client_time_local"])
    for r in rows:
        w.writerow([iso(r.get(c)) if isinstance(r.get(c), datetime) else r.get(c, "") for c in cols]
                   + [local(r.get("client_time"))])
    return Response(buf.getvalue().encode("utf-8-sig"), media_type="text/csv",
                    headers={"Content-Disposition": f'attachment; filename="{name}"'})


SENT_COLS = ["client_time", "participant", "mood", "energy", "note", "client_id", "received_at"]
GPS_COLS = ["client_time", "participant", "lat", "lng", "accuracy", "source", "client_id", "received_at"]
VLOG_COLS = ["client_time", "participant", "duration_s", "bytes", "content_type", "id", "client_id", "received_at"]


@app.get("/export/sentiments.csv", tags=["export"])
def export_sentiments():
    return csv_response(all_sentiments(), SENT_COLS, "emogo_sentiments.csv")


@app.get("/export/gps.csv", tags=["export"])
def export_gps():
    return csv_response(all_gps(), GPS_COLS, "emogo_gps.csv")


@app.get("/export/vlogs.csv", tags=["export"])
def export_vlogs_index():
    return csv_response(all_vlogs(), VLOG_COLS, "emogo_vlogs_index.csv")


@app.get("/export/vlogs.zip", tags=["export"])
def export_vlogs_zip():
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_STORED) as z:     # videos are already compressed
        for r in all_vlogs():
            f = fs.get(ObjectId(r["id"]))
            ext = ".mov" if "quicktime" in r["content_type"] else ".mp4"
            name = f"vlog_{local(r['client_time']).replace(' ', '_').replace(':', '')}_{r['id'][-6:]}{ext}"
            z.writestr(name, f.read())
    buf.seek(0)
    return StreamingResponse(buf, media_type="application/zip",
                             headers={"Content-Disposition": 'attachment; filename="emogo_vlogs.zip"'})


@app.get("/export/all.json", tags=["export"])
def export_all_json():
    return JSONResponse({"sentiments": jsonable(all_sentiments()), "gps": jsonable(all_gps()),
                         "vlogs": list_vlogs()},
                        headers={"Content-Disposition": 'attachment; filename="emogo_all.json"'})


def summary(rows):
    times = [r["client_time"] for r in rows if r.get("client_time")]
    if not times:
        return {"n": 0, "first": None, "last": None, "span_h": 0.0}
    first, last = min(times), max(times)
    return {"n": len(rows), "first": first, "last": last, "span_h": (last - first).total_seconds() / 3600}


@app.get("/api/summary", tags=["read"])
def api_summary():
    out = {}
    for k, rows in (("sentiments", all_sentiments()), ("vlogs", all_vlogs()), ("gps", all_gps())):
        s = summary(rows)
        out[k] = {"n": s["n"], "first": iso(s["first"]), "last": iso(s["last"]), "span_hours": round(s["span_h"], 2),
                  "meets_requirement": s["n"] >= 3 and s["span_h"] > 12}
    return out


def acc(a):
    return "" if a is None else f"±{a:.0f} m"


MOOD = {1: "😞 very negative", 2: "🙁 negative", 3: "😐 neutral", 4: "🙂 positive", 5: "😄 very positive"}
ENERGY = {1: "very tired", 2: "tired", 3: "okay", 4: "energetic", 5: "very energetic"}


@app.get("/export", response_class=HTMLResponse, tags=["export"])
def export_page():
    S, V, G = all_sentiments(), all_vlogs(), all_gps()
    e = html.escape

    def card(title, rows, links):
        s = summary(rows)
        ok = s["n"] >= 3 and s["span_h"] > 12
        badge = f'<span class="badge {"ok" if ok else "no"}">{"✓" if ok else "✗"} ≥3 records & span &gt; 12 h</span>'
        span = f'{local(s["first"])} → {local(s["last"])}<br><b>{s["span_h"]:.1f} h</b> span' if s["n"] else "no data yet"
        dl = " ".join(f'<a class="btn" href="{u}">{t}</a>' for t, u in links)
        return f'<div class="card"><div class="k">{title}</div><div class="n">{s["n"]}</div><div class="small">{span}</div>{badge}<div class="dl">{dl}</div></div>'

    srows = "".join(
        f'<tr><td>{local(r["client_time"])}</td><td>{e(str(r.get("participant", "")))}</td><td>{MOOD.get(r.get("mood"), r.get("mood"))}</td>'
        f'<td>{ENERGY.get(r.get("energy"), r.get("energy") or "")}</td><td>{e(r.get("note") or "")}</td></tr>' for r in S)
    grows = "".join(
        f'<tr><td>{local(r["client_time"])}</td><td>{e(str(r.get("participant", "")))}</td><td>{r["lat"]:.5f}</td><td>{r["lng"]:.5f}</td>'
        f'<td>{acc(r.get("accuracy"))}</td>'
        f'<td><a href="https://www.openstreetmap.org/?mlat={r["lat"]}&mlon={r["lng"]}#map=16/{r["lat"]}/{r["lng"]}" target="_blank">map ↗</a></td></tr>'
        for r in G)
    vrows = "".join(
        f'<tr><td>{local(r["client_time"])}</td><td>{e(str(r.get("participant", "")))}</td>'
        f'<td><video src="/vlogs/{r["id"]}" controls preload="metadata" playsinline></video></td>'
        f'<td>{(r["bytes"] or 0) / 1024:.0f} KB</td><td><a href="/vlogs/{r["id"]}?download=true">download</a></td></tr>' for r in V)
    empty = '<tr><td colspan="6" class="muted">No records yet.</td></tr>'
    c1 = card("Sentiments (questionnaire)", S, [("CSV", "/export/sentiments.csv")])
    c2 = card("Vlogs (1-second videos)", V, [("ZIP of videos", "/export/vlogs.zip"), ("index CSV", "/export/vlogs.csv")])
    c3 = card("GPS coordinates", G, [("CSV", "/export/gps.csv")])

    page = f"""<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>EmoGo · Data export</title>
<style>
:root{{--bg:#f6f6f8;--card:#fff;--ink:#16171d;--muted:#6b6f7e;--line:#e3e4ea;--accent:#6d4aff;--ok:#127a3a;--no:#b42318}}
@media (prefers-color-scheme:dark){{:root{{--bg:#0f1015;--card:#181a22;--ink:#eceef4;--muted:#9195a8;--line:#2b2d3a;--accent:#a28bff;--ok:#5bd38a;--no:#ff8a80}}}}
body{{margin:0;background:var(--bg);color:var(--ink);font:14px/1.5 system-ui,-apple-system,Segoe UI,sans-serif}}
main{{max-width:1100px;margin:0 auto;padding:24px 16px 48px}}
h1{{margin:0 0 4px;font-size:26px}} h2{{margin:28px 0 10px;font-size:18px}}
.muted,.small{{color:var(--muted)}} .small{{font-size:12.5px}}
.cards{{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px;margin-top:16px}}
.card{{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:14px}}
.k{{font-weight:700;color:var(--muted);text-transform:uppercase;font-size:12px;letter-spacing:.05em}}
.n{{font-size:34px;font-weight:800;line-height:1.2}}
.badge{{display:inline-block;margin:8px 0;padding:2px 8px;border-radius:999px;font-size:12px;font-weight:600}}
.badge.ok{{color:var(--ok);border:1px solid var(--ok)}} .badge.no{{color:var(--no);border:1px solid var(--no)}}
.dl{{display:flex;flex-wrap:wrap;gap:6px}}
.btn{{display:inline-block;padding:5px 10px;border-radius:8px;background:var(--accent);color:#fff;text-decoration:none;font-weight:600;font-size:12.5px}}
.wrap{{overflow-x:auto;background:var(--card);border:1px solid var(--line);border-radius:14px}}
table{{border-collapse:collapse;width:100%}} th,td{{text-align:left;padding:8px 10px;border-bottom:1px solid var(--line);vertical-align:middle}}
th{{font-size:12px;color:var(--muted);text-transform:uppercase}} a{{color:var(--accent)}}
video{{width:120px;max-height:160px;border-radius:8px;background:#000}}
</style></head><body><main>
<h1>EmoGo · collected data</h1>
<div class="muted">Experience-sampling data uploaded by the EmoGo app. Times are shown in {TZ.key}.
Download everything as <a href="/export/all.json">JSON</a> · API docs at <a href="/docs">/docs</a>.</div>
<div class="cards">
{c1}
{c2}
{c3}
</div>
<h2>Sentiments</h2><div class="wrap"><table><tr><th>Time</th><th>Participant</th><th>Mood</th><th>Energy</th><th>Note</th></tr>{srows or empty}</table></div>
<h2>Vlogs</h2><div class="wrap"><table><tr><th>Time</th><th>Participant</th><th>Video</th><th>Size</th><th></th></tr>{vrows or empty}</table></div>
<h2>GPS</h2><div class="wrap"><table><tr><th>Time</th><th>Participant</th><th>Latitude</th><th>Longitude</th><th>Accuracy</th><th></th></tr>{grows or empty}</table></div>
</main></body></html>"""
    return HTMLResponse(page)


@app.get("/", include_in_schema=False)
def root():
    return RedirectResponse("/export")


@app.get("/healthz", tags=["read"])
def healthz():
    try:
        client.admin.command("ping")
        return {"ok": True, "db": DB_NAME}
    except Exception as e:
        return JSONResponse({"ok": False, "error": str(e)}, status_code=503)
