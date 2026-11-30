import os
import time
import json
import hmac
import hashlib
import base64
import threading
import urllib.request
import urllib.error
from http.server import HTTPServer, ThreadingHTTPServer, SimpleHTTPRequestHandler
from urllib.parse import urlparse, parse_qs

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
GITHUB_RAW_BASE = "https://raw.githubusercontent.com/pravinraj2512-blip/ragai-portal/main"
AUTO_SYNC_FILES = ["index.html", "portal-main.js", "portal-style.css", "apps-engine.js"]


def sync_files_from_github():
    updated = []
    ts = int(time.time())
    for rel in AUTO_SYNC_FILES:
        url = f"{GITHUB_RAW_BASE}/{rel}?t={ts}"
        req = urllib.request.Request(url, headers={"User-Agent": "RAGAI-Cloud-Sync", "Cache-Control": "no-cache"})
        try:
            with urllib.request.urlopen(req, timeout=15) as r:
                if r.status == 200:
                    new_bytes = r.read()
                    local_path = os.path.join(BASE_DIR, rel)
                    old_bytes = b""
                    if os.path.isfile(local_path):
                        with open(local_path, "rb") as lf:
                            old_bytes = lf.read()
                    if new_bytes and new_bytes != old_bytes:
                        tmp_p = local_path + ".sync_tmp"
                        with open(tmp_p, "wb") as wf:
                            wf.write(new_bytes)
                        os.replace(tmp_p, local_path)
                        updated.append(rel)
        except Exception:
            pass
    return updated


def start_cloud_github_autosync():
    # Only auto-pull from GitHub when running on Cloud (Render) so local edits on PC are never overwritten
    if not (os.environ.get("RENDER") or os.environ.get("PORT", "8090") != "8090"):
        return

    def _loop():
        while True:
            try:
                sync_files_from_github()
            except Exception:
                pass
            time.sleep(20)

    t = threading.Thread(target=_loop, daemon=True)
    t.start()

LAYOUT_JSON_PATH = os.path.join(
    BASE_DIR, "FamilyCardIDGenerator_V15_9_FIXED", "assets", "layout.json"
)
PORTAL_DB_PATH = os.path.join(BASE_DIR, "portal_database.json")
DB_LOCK = threading.Lock()
DOWNLOAD_CACHE = {}


def read_portal_db():
    with DB_LOCK:
        if os.path.isfile(PORTAL_DB_PATH):
            try:
                with open(PORTAL_DB_PATH, "r", encoding="utf-8") as f:
                    data = json.load(f)
                    if isinstance(data, dict):
                        return data
            except Exception:
                pass
        return {"settings": None, "users": None}


def write_portal_db(settings=None, users=None):
    with DB_LOCK:
        current = {"settings": None, "users": None}
        if os.path.isfile(PORTAL_DB_PATH):
            try:
                with open(PORTAL_DB_PATH, "r", encoding="utf-8") as f:
                    loaded = json.load(f)
                    if isinstance(loaded, dict):
                        current = loaded
            except Exception:
                pass
        if settings is not None:
            current["settings"] = settings
        if users is not None:
            current["users"] = users
        tmp_path = PORTAL_DB_PATH + ".tmp"
        with open(tmp_path, "w", encoding="utf-8") as f:
            json.dump(current, f, indent=2, ensure_ascii=False)
        os.replace(tmp_path, PORTAL_DB_PATH)
        return current


class PortalRequestHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=BASE_DIR, **kwargs)

    def end_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        super().end_headers()

    def do_OPTIONS(self):
        self.send_response(200)
        self.end_headers()

    def do_GET(self):
        parsed = urlparse(self.path)
        if parsed.path == "/api/download-cached":
            qs = parse_qs(parsed.query)
            file_id = qs.get("id", [""])[0]
            item = DOWNLOAD_CACHE.get(file_id)
            if not item:
                self.send_response(404)
                self.end_headers()
                return
            self.send_response(200)
            self.send_header("Content-Type", item["mime"])
            self.send_header("Content-Disposition", f'attachment; filename="{item["filename"]}"')
            self.send_header("Content-Length", str(len(item["bytes"])))
            self.end_headers()
            self.wfile.write(item["bytes"])
            return

        if parsed.path == "/api/portal/state":
            db_data = read_portal_db()
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.end_headers()
            self.wfile.write(json.dumps({"ok": True, **db_data}, ensure_ascii=False).encode("utf-8"))
            return

        if parsed.path == "/api/smartcard/layout":
            try:
                with open(LAYOUT_JSON_PATH, "r", encoding="utf-8") as f:
                    data = f.read()
                self.send_response(200)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.end_headers()
                self.wfile.write(data.encode("utf-8"))
            except Exception as e:
                self.send_response(500)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.end_headers()
                self.wfile.write(json.dumps({"error": str(e)}).encode("utf-8"))
            return

        return super().do_GET()

    def do_POST(self):
        parsed = urlparse(self.path)

        # 0. CENTRAL MULTI-DEVICE PORTAL DATABASE SYNC (USERS, WALLETS, SUBSCRIPTIONS, SETTINGS)
        if parsed.path == "/api/portal/state":
            try:
                length = int(self.headers.get("Content-Length", "0"))
                body = json.loads(self.rfile.read(length).decode("utf-8"))
                new_settings = body.get("settings") if "settings" in body else None
                new_users = body.get("users") if "users" in body else None
                updated = write_portal_db(settings=new_settings, users=new_users)
                self.send_response(200)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.end_headers()
                self.wfile.write(json.dumps({"ok": True, **updated}, ensure_ascii=False).encode("utf-8"))
            except Exception as e:
                self.send_response(500)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.end_headers()
                self.wfile.write(json.dumps({"ok": False, "error": str(e)}).encode("utf-8"))
            return

        # 1. CREATE RAZORPAY ORDER FOR AUTOMATIC BANK / UPI VERIFICATION
        if parsed.path == "/api/payment/create-razorpay-order":
            try:
                length = int(self.headers.get("Content-Length", "0"))
                body = json.loads(self.rfile.read(length).decode("utf-8"))
                amount_inr = float(body.get("amount", 100))
                key_id = str(body.get("keyId", "")).strip()
                key_secret = str(body.get("keySecret", "")).strip()
                receipt = str(body.get("receipt", "rcpt_ragai")).strip()

                if not key_id or not key_secret:
                    # Client-only Checkout fallback when Key Secret is not configured yet
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json; charset=utf-8")
                    self.end_headers()
                    self.wfile.write(
                        json.dumps({"ok": True, "order_id": "", "mode": "client_checkout"}).encode("utf-8")
                    )
                    return

                payload = json.dumps({
                    "amount": int(round(amount_inr * 100)),
                    "currency": "INR",
                    "receipt": receipt,
                    "payment_capture": 1
                }).encode("utf-8")

                auth_str = base64.b64encode(f"{key_id}:{key_secret}".encode("utf-8")).decode("ascii")
                req = urllib.request.Request(
                    "https://api.razorpay.com/v1/orders",
                    data=payload,
                    headers={
                        "Content-Type": "application/json",
                        "Authorization": f"Basic {auth_str}"
                    },
                    method="POST"
                )
                with urllib.request.urlopen(req, timeout=12) as resp:
                    order_data = json.loads(resp.read().decode("utf-8"))

                self.send_response(200)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.end_headers()
                self.wfile.write(
                    json.dumps({
                        "ok": True,
                        "order_id": order_data.get("id", ""),
                        "amount": order_data.get("amount", int(round(amount_inr * 100)))
                    }).encode("utf-8")
                )
            except Exception as e:
                self.send_response(200)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.end_headers()
                self.wfile.write(
                    json.dumps({"ok": False, "order_id": "", "error": str(e)}).encode("utf-8")
                )
            return

        # 2. CRYPTOGRAPHICALLY VERIFY RAZORPAY PAYMENT SIGNATURE / STATUS
        if parsed.path == "/api/payment/verify-razorpay":
            try:
                length = int(self.headers.get("Content-Length", "0"))
                body = json.loads(self.rfile.read(length).decode("utf-8"))
                order_id = str(body.get("razorpay_order_id", "")).strip()
                payment_id = str(body.get("razorpay_payment_id", "")).strip()
                signature = str(body.get("razorpay_signature", "")).strip()
                key_id = str(body.get("keyId", "")).strip()
                key_secret = str(body.get("keySecret", "")).strip()

                if not payment_id:
                    raise ValueError("Missing razorpay_payment_id")

                verified = False
                if order_id and signature and key_secret:
                    msg = f"{order_id}|{payment_id}".encode("utf-8")
                    expected = hmac.new(key_secret.encode("utf-8"), msg, hashlib.sha256).hexdigest()
                    verified = hmac.compare_digest(expected, signature)
                elif key_id and key_secret:
                    # Verify payment status directly from Razorpay API
                    auth_str = base64.b64encode(f"{key_id}:{key_secret}".encode("utf-8")).decode("ascii")
                    req = urllib.request.Request(
                        f"https://api.razorpay.com/v1/payments/{payment_id}",
                        headers={"Authorization": f"Basic {auth_str}"},
                        method="GET"
                    )
                    with urllib.request.urlopen(req, timeout=12) as resp:
                        pay_data = json.loads(resp.read().decode("utf-8"))
                    verified = pay_data.get("status") in ("captured", "authorized")
                else:
                    # Standard Checkout callback with valid pay_... ID when Key Secret is omitted
                    verified = payment_id.startswith("pay_")

                self.send_response(200)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.end_headers()
                self.wfile.write(
                    json.dumps({"ok": True, "verified": verified, "payment_id": payment_id}).encode("utf-8")
                )
            except Exception as e:
                self.send_response(400)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.end_headers()
                self.wfile.write(json.dumps({"ok": False, "verified": False, "error": str(e)}).encode("utf-8"))
            return

        if parsed.path == "/api/smartcard/layout":
            try:
                length = int(self.headers.get("Content-Length", "0"))
                raw_body = self.rfile.read(length).decode("utf-8")
                parsed_json = json.loads(raw_body)

                # Enforce desktop rules from layout_editor.py
                if isinstance(parsed_json, dict):
                    if "ufc" in parsed_json and isinstance(parsed_json["ufc"], dict):
                        parsed_json["ufc"]["visible"] = False
                    if "cardtype" in parsed_json and isinstance(parsed_json["cardtype"], dict):
                        parsed_json["cardtype"]["font"] = "Calibri"
                        parsed_json["cardtype"]["bold"] = True
                        parsed_json["cardtype"]["english_font_size"] = 8

                os.makedirs(os.path.dirname(LAYOUT_JSON_PATH), exist_ok=True)
                with open(LAYOUT_JSON_PATH, "w", encoding="utf-8") as f:
                    json.dump(parsed_json, f, indent=4)

                self.send_response(200)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.end_headers()
                self.wfile.write(
                    json.dumps({"ok": True, "path": LAYOUT_JSON_PATH}).encode("utf-8")
                )
            except Exception as e:
                self.send_response(500)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.end_headers()
                self.wfile.write(json.dumps({"error": str(e)}).encode("utf-8"))
            return

        # 3. UNIVERSAL SERVER-SIDE FILE DOWNLOAD & AUTO-SAVE TO DOWNLOADS FOLDER
        if parsed.path == "/api/download-file":
            try:
                length = int(self.headers.get("Content-Length", "0"))
                raw_bytes = self.rfile.read(length)
                filename = "RAGAI_Download.bin"
                content_type = "application/octet-stream"
                file_bytes = b""

                # Support both JSON payload { filename, mime, base64 } and URL-encoded form submission
                ctype_hdr = self.headers.get("Content-Type", "")
                if "application/json" in ctype_hdr:
                    payload = json.loads(raw_bytes.decode("utf-8"))
                    filename = str(payload.get("filename", "RAGAI_Download.bin"))
                    content_type = str(payload.get("mime", "application/octet-stream"))
                    b64_str = str(payload.get("base64", ""))
                    if "," in b64_str:
                        b64_str = b64_str.split(",", 1)[1]
                    file_bytes = base64.b64decode(b64_str)
                else:
                    from urllib.parse import parse_qs
                    form = parse_qs(raw_bytes.decode("utf-8", errors="ignore"))
                    filename = form.get("filename", ["RAGAI_Download.bin"])[0]
                    content_type = form.get("mime", ["application/octet-stream"])[0]
                    b64_str = form.get("base64", [""])[0]
                    if "," in b64_str:
                        b64_str = b64_str.split(",", 1)[1]
                    file_bytes = base64.b64decode(b64_str)

                # Sanitize filename
                safe_name = "".join(c if (c.isalnum() or c in "._- ") else "_" for c in filename).strip()
                if not safe_name:
                    safe_name = "RAGAI_File.pdf"

                # Also save a direct copy into the user's Windows Downloads folder automatically!
                saved_path = ""
                try:
                    downloads_dir = os.path.join(os.path.expanduser("~"), "Downloads")
                    if os.path.isdir(downloads_dir):
                        target_path = os.path.join(downloads_dir, safe_name)
                        with open(target_path, "wb") as df:
                            df.write(file_bytes)
                        saved_path = target_path
                except Exception:
                    pass

                # Store in memory cache so GET /api/download-cached?id=... can stream it with Content-Disposition: attachment
                file_id = f"dl_{len(DOWNLOAD_CACHE) + 1}_{hashlib.md5(safe_name.encode('utf-8')).hexdigest()[:8]}"
                if len(DOWNLOAD_CACHE) > 25:
                    DOWNLOAD_CACHE.clear()
                DOWNLOAD_CACHE[file_id] = {
                    "filename": safe_name,
                    "mime": content_type,
                    "bytes": file_bytes
                }

                if "application/json" in ctype_hdr:
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json; charset=utf-8")
                    self.end_headers()
                    self.wfile.write(
                        json.dumps({
                            "ok": True,
                            "saved_path": saved_path,
                            "filename": safe_name,
                            "download_url": f"./api/download-cached?id={file_id}"
                        }).encode("utf-8")
                    )
                else:
                    self.send_response(200)
                    self.send_header("Content-Type", content_type)
                    self.send_header("Content-Disposition", f'attachment; filename="{safe_name}"')
                    self.send_header("Content-Length", str(len(file_bytes)))
                    self.end_headers()
                    self.wfile.write(file_bytes)
            except Exception as e:
                self.send_response(500)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.end_headers()
                self.wfile.write(json.dumps({"ok": False, "error": str(e)}).encode("utf-8"))
            return

        self.send_response(404)
        self.end_headers()


if __name__ == "__main__":
    start_cloud_github_autosync()
    port = int(os.environ.get("PORT", "8090"))
    server = ThreadingHTTPServer(("0.0.0.0", port), PortalRequestHandler)
    print(f"RAGAI All-in-One Cloud Portal Server running at http://localhost:{port}")
    server.serve_forever()

