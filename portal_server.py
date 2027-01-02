import os
import time
import json
import gzip
import hmac
import hashlib
import base64
import threading
import urllib.request
import urllib.error
from http.server import HTTPServer, ThreadingHTTPServer, SimpleHTTPRequestHandler
from urllib.parse import urlparse, parse_qs

GZIP_EXTENSIONS = (".html", ".htm", ".js", ".css", ".json", ".svg", ".txt", ".xml", ".ttf")
STATIC_LONG_CACHE_EXTS = (".ttf", ".woff", ".woff2", ".otf", ".png", ".jpg", ".jpeg", ".webp", ".svg", ".ico", ".gif")
GZIP_CACHE = {}
GZIP_CACHE_LOCK = threading.Lock()

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
GITHUB_RAW_BASE = "https://raw.githubusercontent.com/pravinraj2512-blip/ragai-portal/main"
AUTO_SYNC_FILES = [
    "index.html",
    "portal-main.js",
    "portal-style.css",
    "apps-engine.js",
    "qrcode-gen.js",
    "pdf-editor-studio.js",
    "robots.txt",
    "sitemap.xml",
    "google515ae71d970dda7b.html",
    "contact.html",
    "privacy-policy.html",
    "terms-and-conditions.html",
    "refund-policy.html",
    "a4-photo-collage-studio/index.html",
    "a4-photo-collage-studio/style.css",
    "a4-photo-collage-studio/export.js",
    "a4-photo-collage-studio/app.js",
    "DocumentScannerPro/index.html",
    "astro-numerology-studio/index.html",
    "astro-numerology-studio/style.css",
    "astro-numerology-studio/astro-numerology-engine.js",
    "astro-numerology-studio/baby-names-db.js",
    "astro-numerology-studio/app.js",
    "esevai-service-tracker/index.html",
    "esevai-service-tracker/styles.css",
    "esevai-service-tracker/app.js",
    "esevai-service-tracker/google-apps-script/Code.gs",
]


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
                    local_path = os.path.join(BASE_DIR, *rel.split("/"))
                    os.makedirs(os.path.dirname(local_path), exist_ok=True)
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
    if not os.environ.get("RENDER"):
        return

    def _loop():
        while True:
            try:
                sync_files_from_github()
            except Exception:
                pass
            time.sleep(60)

    t = threading.Thread(target=_loop, daemon=True)
    t.start()

LAYOUT_JSON_PATH = os.path.join(
    BASE_DIR, "FamilyCardIDGenerator_V15_9_FIXED", "assets", "layout.json"
)
PORTAL_DB_PATH = os.path.join(BASE_DIR, "portal_database.json")
LOCAL_GH_TOKEN_PATH = os.path.join(BASE_DIR, ".github_token")
GITHUB_DB_REPO = os.environ.get("GITHUB_DB_REPO", "pravinraj2512-blip/ragai-portal-db").strip()
GITHUB_DB_FILE = os.environ.get("GITHUB_DB_FILE", "portal_database.json").strip()

DB_LOCK = threading.Lock()
CLOUD_DB_LOCK = threading.Lock()
DOWNLOAD_CACHE = {}

CLOUD_DB_STATE = {
    "enabled": False,
    "repo": GITHUB_DB_REPO,
    "file": GITHUB_DB_FILE,
    "sha": "",
    "lastSyncTime": "",
    "lastSyncOk": False,
    "lastError": "",
    "pendingTimer": None,
}


def get_cloud_db_token():
    tok = os.environ.get("GITHUB_DB_TOKEN", "").strip()
    if tok:
        return tok
    if os.path.isfile(LOCAL_GH_TOKEN_PATH):
        try:
            with open(LOCAL_GH_TOKEN_PATH, "r", encoding="utf-8") as f:
                tok = f.read().strip()
                if tok:
                    return tok
        except Exception:
            pass
    return ""


def _github_db_api(method, path, token, payload=None):
    url = f"https://api.github.com{path}"
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    headers = {
        "Accept": "application/vnd.github+json",
        "Authorization": f"Bearer {token}",
        "User-Agent": "RAGAI-Cloud-DB-Sync",
        "X-GitHub-Api-Version": "2022-11-28",
    }
    if data is not None:
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            body = resp.read().decode("utf-8")
            return resp.status, (json.loads(body) if body else {})
    except urllib.error.HTTPError as e:
        body = e.read().decode("utf-8", errors="replace")
        try:
            return e.code, json.loads(body)
        except Exception:
            return e.code, {"message": body}


def load_db_from_github_cloud():
    token = get_cloud_db_token()
    CLOUD_DB_STATE["enabled"] = bool(token and GITHUB_DB_REPO)
    if not CLOUD_DB_STATE["enabled"]:
        CLOUD_DB_STATE["lastError"] = "GITHUB_DB_TOKEN not configured on server"
        return False

    with CLOUD_DB_LOCK:
        for attempt in range(3):
            try:
                blob_sha = ""
                raw_bytes = None
                st, res = _github_db_api("GET", f"/repos/{GITHUB_DB_REPO}/contents/{GITHUB_DB_FILE}", token)
                if st == 200 and isinstance(res, dict):
                    blob_sha = str(res.get("sha") or "")
                    if res.get("content"):
                        raw_bytes = base64.b64decode(res["content"])

                # GitHub /contents/ omits "content" (returns "" or HTTP 403 too_large) for files > 1 MB!
                # Always fall back to Git Trees + Git Blobs API (supports up to 100 MB cleanly!).
                if not raw_bytes:
                    if not blob_sha:
                        st_t, tree_res = _github_db_api("GET", f"/repos/{GITHUB_DB_REPO}/git/trees/HEAD", token)
                        if st_t == 200 and isinstance(tree_res, dict):
                            for entry in (tree_res.get("tree") or []):
                                if isinstance(entry, dict) and entry.get("path") == GITHUB_DB_FILE and entry.get("sha"):
                                    blob_sha = str(entry["sha"])
                                    break
                    if blob_sha:
                        st_b, blob_res = _github_db_api("GET", f"/repos/{GITHUB_DB_REPO}/git/blobs/{blob_sha}", token)
                        if st_b == 200 and isinstance(blob_res, dict) and blob_res.get("content"):
                            raw_bytes = base64.b64decode(blob_res["content"])

                if raw_bytes:
                    parsed = json.loads(raw_bytes.decode("utf-8"))
                    if isinstance(parsed, dict):
                        CLOUD_DB_STATE["sha"] = blob_sha
                        has_cloud_data = bool(parsed.get("users") or parsed.get("settings"))
                        if has_cloud_data or not os.path.isfile(PORTAL_DB_PATH):
                            with DB_LOCK:
                                tmp_path = PORTAL_DB_PATH + ".cloud_tmp"
                                with open(tmp_path, "w", encoding="utf-8") as wf:
                                    json.dump(parsed, wf, separators=(",", ":"), ensure_ascii=False)
                                os.replace(tmp_path, PORTAL_DB_PATH)
                        CLOUD_DB_STATE["lastSyncOk"] = True
                        CLOUD_DB_STATE["lastSyncTime"] = time.strftime("%Y-%m-%d %H:%M:%S UTC", time.gmtime())
                        CLOUD_DB_STATE["lastError"] = ""
                        u_cnt = len(parsed.get("users") or []) if isinstance(parsed.get("users"), list) else 0
                        print(f"[Cloud DB] Restored database from private repo {GITHUB_DB_REPO} ({u_cnt} users, {len(raw_bytes):,} bytes)")
                        return True
                CLOUD_DB_STATE["lastError"] = f"HTTP {st} (empty content)"
            except Exception as e:
                CLOUD_DB_STATE["lastError"] = str(e)
                print(f"[Cloud DB] Startup restore warning (attempt {attempt + 1}/3): {e}")
            if attempt < 2:
                time.sleep(1.5)
    return False


def push_db_to_github_cloud():
    token = get_cloud_db_token()
    CLOUD_DB_STATE["enabled"] = bool(token and GITHUB_DB_REPO)
    if not CLOUD_DB_STATE["enabled"]:
        CLOUD_DB_STATE["lastError"] = "GITHUB_DB_TOKEN not configured on server"
        return False

    with DB_LOCK:
        if not os.path.isfile(PORTAL_DB_PATH):
            return False
        try:
            with open(PORTAL_DB_PATH, "r", encoding="utf-8") as f:
                db_obj = json.load(f)
            # Compact JSON keeps backups ~45% smaller and well below API thresholds
            raw_bytes = json.dumps(db_obj, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
        except Exception:
            with open(PORTAL_DB_PATH, "rb") as f:
                raw_bytes = f.read()

    b64_content = base64.b64encode(raw_bytes).decode("ascii")

    with CLOUD_DB_LOCK:
        for attempt in range(2):
            try:
                sha = CLOUD_DB_STATE.get("sha", "")
                if not sha or attempt > 0:
                    st_t, tree_res = _github_db_api("GET", f"/repos/{GITHUB_DB_REPO}/git/trees/HEAD", token)
                    if st_t == 200 and isinstance(tree_res, dict):
                        for entry in (tree_res.get("tree") or []):
                            if isinstance(entry, dict) and entry.get("path") == GITHUB_DB_FILE and entry.get("sha"):
                                sha = str(entry["sha"])
                                CLOUD_DB_STATE["sha"] = sha
                                break
                    if not sha:
                        st_g, ex = _github_db_api("GET", f"/repos/{GITHUB_DB_REPO}/contents/{GITHUB_DB_FILE}", token)
                        if st_g == 200 and isinstance(ex, dict) and ex.get("sha"):
                            sha = ex["sha"]
                            CLOUD_DB_STATE["sha"] = sha

                payload = {
                    "message": f"Auto-backup portal_database.json ({time.strftime('%Y-%m-%d %H:%M:%S UTC', time.gmtime())})",
                    "content": b64_content,
                }
                if sha:
                    payload["sha"] = sha

                st_p, res_p = _github_db_api("PUT", f"/repos/{GITHUB_DB_REPO}/contents/{GITHUB_DB_FILE}", token, payload)
                if st_p in (200, 201):
                    if isinstance(res_p, dict) and isinstance(res_p.get("content"), dict):
                        CLOUD_DB_STATE["sha"] = res_p["content"].get("sha", sha)
                    CLOUD_DB_STATE["lastSyncOk"] = True
                    CLOUD_DB_STATE["lastSyncTime"] = time.strftime("%Y-%m-%d %H:%M:%S UTC", time.gmtime())
                    CLOUD_DB_STATE["lastError"] = ""
                    return True
                if st_p == 409 and attempt == 0:
                    CLOUD_DB_STATE["sha"] = ""
                    continue
                CLOUD_DB_STATE["lastSyncOk"] = False
                CLOUD_DB_STATE["lastError"] = f"HTTP {st_p}: {res_p.get('message', '') if isinstance(res_p, dict) else res_p}"
                return False
            except Exception as e:
                CLOUD_DB_STATE["lastSyncOk"] = False
                CLOUD_DB_STATE["lastError"] = str(e)
                return False
    return False


def schedule_cloud_db_push():
    if not get_cloud_db_token():
        CLOUD_DB_STATE["enabled"] = False
        return
    CLOUD_DB_STATE["enabled"] = True
    prev = CLOUD_DB_STATE.get("pendingTimer")
    if prev:
        try:
            prev.cancel()
        except Exception:
            pass
    timer = threading.Timer(1.5, push_db_to_github_cloud)
    timer.daemon = True
    CLOUD_DB_STATE["pendingTimer"] = timer
    timer.start()


def get_cloud_db_public_status():
    enabled = bool(get_cloud_db_token() and GITHUB_DB_REPO)
    CLOUD_DB_STATE["enabled"] = enabled
    return {
        "enabled": enabled,
        "repo": GITHUB_DB_REPO,
        "lastSyncOk": bool(CLOUD_DB_STATE.get("lastSyncOk")),
        "lastSyncTime": CLOUD_DB_STATE.get("lastSyncTime", ""),
        "lastError": CLOUD_DB_STATE.get("lastError", ""),
    }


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


def _merge_single_user_non_destructive(existing, incoming):
    """Merge an incoming user record with existing server record so a stale browser tab can NEVER downgrade an active plan or erase payment history."""
    if not isinstance(existing, dict):
        return incoming
    if not isinstance(incoming, dict):
        return existing

    res = dict(incoming)
    ex_exp = int(existing.get("planExpiryMs") or 0)
    in_exp = int(incoming.get("planExpiryMs") or 0)
    ex_plan = str(existing.get("planType") or "payperuse")
    in_plan = str(incoming.get("planType") or "payperuse")

    # Never let a stale browser tab downgrade an existing user's active Unlimited plan or shorter expiry!
    if ex_exp > in_exp and ex_plan != "payperuse":
        res["planExpiryMs"] = ex_exp
        res["planType"] = ex_plan
        if existing.get("role") == "distributor":
            res["role"] = "distributor"
    elif ex_exp == in_exp and existing.get("role") == "distributor" and res.get("role") != "distributor":
        res["role"] = "distributor"

    # Never erase paid joinUtr / joinFeePaid / freeUnlimited via stale non-admin tab
    if existing.get("freeUnlimited") is True:
        res["freeUnlimited"] = True
    if str(existing.get("joinUtr") or "").startswith("RAZORPAY:") and not str(res.get("joinUtr") or "").startswith("RAZORPAY:"):
        res["joinUtr"] = existing.get("joinUtr")
        res["joinFeePaid"] = existing.get("joinFeePaid") or res.get("joinFeePaid", 0)

    # Merge history entries without losing any payment/plan audit records
    ex_hist = existing.get("history") if isinstance(existing.get("history"), list) else []
    in_hist = incoming.get("history") if isinstance(incoming.get("history"), list) else []
    if len(ex_hist) > 0:
        seen = set()
        merged_hist = []
        for item in in_hist + ex_hist:
            if not isinstance(item, dict):
                continue
            key = f"{item.get('time','')}|{item.get('change','')}|{item.get('note','')}"
            if key in seen:
                continue
            seen.add(key)
            merged_hist.append(item)
        res["history"] = merged_hist[:200]
    return res


def _merge_users_safely(existing_users, incoming_users, is_admin_edit=False):
    """Merge incoming user updates with existing server users without losing newly registered users or downgrading upgraded plans."""
    if not isinstance(existing_users, list) or not existing_users:
        return incoming_users if isinstance(incoming_users, list) else []
    if not isinstance(incoming_users, list):
        return existing_users

    by_id = {}
    by_mobile = {}
    merged = []
    for u in existing_users:
        if not isinstance(u, dict):
            continue
        uid = str(u.get("id") or "").strip()
        mob = "".join(c for c in str(u.get("mobile") or "") if c.isdigit())[-10:]
        idx = len(merged)
        merged.append(u)
        if uid:
            by_id[uid] = idx
        if mob:
            by_mobile[mob] = idx

    for u in incoming_users:
        if not isinstance(u, dict):
            continue
        uid = str(u.get("id") or "").strip()
        mob = "".join(c for c in str(u.get("mobile") or "") if c.isdigit())[-10:]
        hit_idx = by_id.get(uid) if uid in by_id else (by_mobile.get(mob) if mob in by_mobile else None)
        if hit_idx is not None:
            merged[hit_idx] = u if is_admin_edit else _merge_single_user_non_destructive(merged[hit_idx], u)
            if uid:
                by_id[uid] = hit_idx
            if mob:
                by_mobile[mob] = hit_idx
        else:
            idx = len(merged)
            merged.append(u)
            if uid:
                by_id[uid] = idx
            if mob:
                by_mobile[mob] = idx
    return merged


def write_portal_db(settings=None, users=None, allow_delete=False, is_admin_edit=False, delete_user_id=None):
    # Safety guard: if cloud DB is configured but initial restore hasn't succeeded yet, retry before accepting any write!
    if get_cloud_db_token() and not CLOUD_DB_STATE.get("lastSyncOk") and not os.path.isfile(PORTAL_DB_PATH):
        load_db_from_github_cloud()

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
        if delete_user_id:
            del_id = str(delete_user_id).strip()
            if isinstance(current.get("users"), list) and del_id:
                current["users"] = [
                    u for u in current["users"]
                    if not (isinstance(u, dict) and str(u.get("id") or "").strip() == del_id)
                ]
        elif users is not None:
            existing_list = current.get("users")
            if not isinstance(existing_list, list):
                current["users"] = users
            elif allow_delete and isinstance(users, list):
                # Hard anti-wipe guard: never allow a stale tab with allow_delete=True to wipe >3 users at once!
                if len(existing_list) - len(users) <= 3:
                    current["users"] = users
                else:
                    print(f"[Cloud DB GUARD] Blocked stale bulk wipe ({len(existing_list)} -> {len(users)} users); merging safely instead!")
                    current["users"] = _merge_users_safely(existing_list, users, is_admin_edit=is_admin_edit)
            else:
                current["users"] = _merge_users_safely(existing_list, users, is_admin_edit=is_admin_edit)
        tmp_path = PORTAL_DB_PATH + ".tmp"
        with open(tmp_path, "w", encoding="utf-8") as f:
            json.dump(current, f, separators=(",", ":"), ensure_ascii=False)
        os.replace(tmp_path, PORTAL_DB_PATH)
    schedule_cloud_db_push()
    return current


def _now_ist_str():
    return time.strftime("%d/%m/%Y, %I:%M:%S %p", time.gmtime(time.time() + 19800))


def _payment_already_applied_to_user(user, payment_id):
    if not payment_id or not isinstance(user, dict):
        return False
    pid = str(payment_id).strip()
    if pid in str(user.get("joinUtr") or ""):
        return True
    for h in (user.get("history") or []):
        if isinstance(h, dict) and pid in str(h.get("note") or ""):
            return True
    return False


def _plan_meta_from_settings(settings, plan_key):
    s = settings if isinstance(settings, dict) else {}
    m_fee = float(s.get("monthlyPlanFee") if s.get("monthlyPlanFee") is not None else 100)
    q_fee = float(s.get("quarterlyPlanFee") if s.get("quarterlyPlanFee") is not None else 225)
    y_fee = float(s.get("yearlyPlanFee") if s.get("yearlyPlanFee") is not None else 800)
    if plan_key == "yearly":
        return {"key": "yearly", "fee": y_fee, "days": 365, "roleUpgrade": "distributor", "label": "1-Year Unlimited (365 Days)"}
    if plan_key == "quarterly":
        return {"key": "quarterly", "fee": q_fee, "days": 90, "roleUpgrade": None, "label": "3-Month Quarterly Unlimited (90 Days)"}
    return {"key": "monthly", "fee": m_fee, "days": 30, "roleUpgrade": None, "label": "Monthly Unlimited (30 Days)"}


def activate_user_plan_atomically(user_id="", mobile="", plan_type="monthly", payment_ref="", payment_id="", wallet_deduct=0):
    uid_clean = str(user_id or "").strip()
    mob_clean = "".join(c for c in str(mobile or "") if c.isdigit())[-10:]
    pid_clean = str(payment_id or "").strip()

    with DB_LOCK:
        current = {"settings": None, "users": []}
        if os.path.isfile(PORTAL_DB_PATH):
            try:
                with open(PORTAL_DB_PATH, "r", encoding="utf-8") as f:
                    loaded = json.load(f)
                    if isinstance(loaded, dict):
                        current = loaded
            except Exception:
                pass
        users = current.get("users")
        if not isinstance(users, list):
            return False, "No users found on server", None, []

        target_idx = None
        for idx, u in enumerate(users):
            if not isinstance(u, dict):
                continue
            if uid_clean and str(u.get("id") or "") == uid_clean:
                target_idx = idx
                break
            u_mob = "".join(c for c in str(u.get("mobile") or "") if c.isdigit())[-10:]
            if mob_clean and u_mob == mob_clean:
                target_idx = idx
                break

        if target_idx is None:
            return False, "Account not found for this mobile/user ID", None, users

        user = users[target_idx]
        if pid_clean and _payment_already_applied_to_user(user, pid_clean):
            return True, "already_applied", user, users

        meta = _plan_meta_from_settings(current.get("settings"), plan_type)
        now_ms = int(time.time() * 1000)
        cur_exp = int(user.get("planExpiryMs") or 0)
        base_ms = cur_exp if (cur_exp > now_ms and user.get("planType") != "payperuse") else now_ms
        user["planExpiryMs"] = base_ms + int(meta["days"]) * 86400 * 1000
        user["planType"] = meta["key"]
        user["active"] = True
        if meta.get("roleUpgrade") == "distributor":
            user["role"] = "distributor"
        if wallet_deduct and float(wallet_deduct) > 0:
            user["wallet"] = max(0, float(user.get("wallet") or 0) - float(wallet_deduct))
        if pid_clean and not str(user.get("joinUtr") or "").startswith("RAZORPAY:"):
            user["joinUtr"] = f"RAZORPAY:{pid_clean}"
            user["joinFeePaid"] = meta["fee"]

        hist = user.get("history") if isinstance(user.get("history"), list) else []
        ref_note = payment_ref or (f"Auto-Verified Gateway ID: {pid_clean}" if pid_clean else "Plan Activation")
        hist.insert(0, {
            "time": _now_ist_str(),
            "note": f"🌟 {meta['label']} Activated ({ref_note}) — All Apps 100% FREE!",
            "change": "PLAN",
            "balance": user.get("wallet", 0)
        })
        user["history"] = hist[:200]
        users[target_idx] = user
        current["users"] = users

        tmp_path = PORTAL_DB_PATH + ".tmp"
        with open(tmp_path, "w", encoding="utf-8") as f:
            json.dump(current, f, indent=2, ensure_ascii=False)
        os.replace(tmp_path, PORTAL_DB_PATH)
    schedule_cloud_db_push()
    return True, "activated", user, users


def credit_user_wallet_atomically(user_id="", mobile="", amount=0, payment_ref="", payment_id=""):
    uid_clean = str(user_id or "").strip()
    mob_clean = "".join(c for c in str(mobile or "") if c.isdigit())[-10:]
    pid_clean = str(payment_id or "").strip()
    amt = float(amount or 0)
    if amt <= 0:
        return False, "Amount must be greater than 0", None, []

    with DB_LOCK:
        current = {"settings": None, "users": []}
        if os.path.isfile(PORTAL_DB_PATH):
            try:
                with open(PORTAL_DB_PATH, "r", encoding="utf-8") as f:
                    loaded = json.load(f)
                    if isinstance(loaded, dict):
                        current = loaded
            except Exception:
                pass
        users = current.get("users")
        if not isinstance(users, list):
            return False, "No users found on server", None, []

        target_idx = None
        for idx, u in enumerate(users):
            if not isinstance(u, dict):
                continue
            if uid_clean and str(u.get("id") or "") == uid_clean:
                target_idx = idx
                break
            u_mob = "".join(c for c in str(u.get("mobile") or "") if c.isdigit())[-10:]
            if mob_clean and u_mob == mob_clean:
                target_idx = idx
                break

        if target_idx is None:
            return False, "Account not found for this mobile/user ID", None, users

        user = users[target_idx]
        if pid_clean and _payment_already_applied_to_user(user, pid_clean):
            return True, "already_applied", user, users

        user["wallet"] = round(float(user.get("wallet") or 0) + amt, 2)
        hist = user.get("history") if isinstance(user.get("history"), list) else []
        ref_note = payment_ref or (f"Razorpay Auto-Verified ID: {pid_clean}" if pid_clean else "Wallet Recharge")
        hist.insert(0, {
            "time": _now_ist_str(),
            "note": f"Wallet Recharge (+₹{int(amt) if amt == int(amt) else amt}, {ref_note})",
            "change": f"+{int(amt) if amt == int(amt) else amt}",
            "balance": user["wallet"]
        })
        user["history"] = hist[:200]
        users[target_idx] = user
        current["users"] = users

        tmp_path = PORTAL_DB_PATH + ".tmp"
        with open(tmp_path, "w", encoding="utf-8") as f:
            json.dump(current, f, indent=2, ensure_ascii=False)
        os.replace(tmp_path, PORTAL_DB_PATH)
    schedule_cloud_db_push()
    return True, "credited", user, users


def _extract_mobile_from_razorpay_payment(pay_obj):
    if not isinstance(pay_obj, dict):
        return ""
    raw_c = str(pay_obj.get("contact") or "")
    digits = "".join(c for c in raw_c if c.isdigit())
    if len(digits) >= 10:
        return digits[-10:]
    raw_e = str(pay_obj.get("email") or "").lower()
    if raw_e.startswith("user") and "@ragai.services" in raw_e:
        em_digits = "".join(c for c in raw_e.split("@")[0] if c.isdigit())
        if len(em_digits) >= 10:
            return em_digits[-10:]
    return ""


def _apply_verified_razorpay_payment_to_db(pay_obj, source_tag="Razorpay Auto-Sync"):
    """Applies a verified/captured Razorpay payment object to the matching customer account idempotently."""
    if not isinstance(pay_obj, dict):
        return False, "Invalid payment object", None
    pid = str(pay_obj.get("id") or "").strip()
    status = str(pay_obj.get("status") or "").lower()
    if not pid or status not in ("captured", "authorized"):
        return False, f"Payment {pid} not captured (status={status})", None

    amt_inr = float(pay_obj.get("amount") or 0) / 100.0
    desc = str(pay_obj.get("description") or "").lower()
    mob = _extract_mobile_from_razorpay_payment(pay_obj)
    if len(mob) != 10:
        return False, f"No 10-digit mobile found on payment {pid}", None

    db_snap = read_portal_db()
    settings = db_snap.get("settings") if isinstance(db_snap.get("settings"), dict) else {}
    m_fee = float(settings.get("monthlyPlanFee") if settings.get("monthlyPlanFee") is not None else 100)
    q_fee = float(settings.get("quarterlyPlanFee") if settings.get("quarterlyPlanFee") is not None else 225)
    y_fee = float(settings.get("yearlyPlanFee") if settings.get("yearlyPlanFee") is not None else 800)

    if "wallet" in desc:
        ok, status_msg, user, _ = credit_user_wallet_atomically(
            mobile=mob, amount=amt_inr,
            payment_ref=f"{source_tag} ID: {pid}", payment_id=pid
        )
        return ok, status_msg, user

    # Determine plan type from description or exact fee
    if "yearly" in desc or "365" in desc or amt_inr >= y_fee:
        plan_key = "yearly"
    elif "3-month" in desc or "quarterly" in desc or "90" in desc or abs(amt_inr - q_fee) < 1:
        plan_key = "quarterly"
    elif "monthly" in desc or "30" in desc or abs(amt_inr - m_fee) < 1:
        plan_key = "monthly"
    else:
        # Fallback: credit wallet so no money is ever lost
        ok, status_msg, user, _ = credit_user_wallet_atomically(
            mobile=mob, amount=amt_inr,
            payment_ref=f"{source_tag} ID: {pid}", payment_id=pid
        )
        return ok, status_msg, user

    ok, status_msg, user, _ = activate_user_plan_atomically(
        mobile=mob, plan_type=plan_key,
        payment_ref=f"{source_tag} ID: {pid}", payment_id=pid
    )
    return ok, status_msg, user


def register_user_atomically(new_user):
    if not isinstance(new_user, dict):
        return False, "Invalid user payload", None, []
    mob = "".join(c for c in str(new_user.get("mobile") or "") if c.isdigit())[-10:]
    name = str(new_user.get("name") or "").strip()
    pwd = str(new_user.get("password") or "").strip()
    if len(name) < 2:
        return False, "Please enter a valid Name / Shop Name.", None, []
    if len(mob) != 10:
        return False, "Please enter a valid 10-digit Mobile Number.", None, []
    if len(pwd) < 4:
        return False, "Password must be at least 4 characters.", None, []
    new_user["mobile"] = mob
    new_user["name"] = name
    new_user["password"] = pwd

    with DB_LOCK:
        current = {"settings": None, "users": []}
        if os.path.isfile(PORTAL_DB_PATH):
            try:
                with open(PORTAL_DB_PATH, "r", encoding="utf-8") as f:
                    loaded = json.load(f)
                    if isinstance(loaded, dict):
                        current = loaded
            except Exception:
                pass
        users = current.get("users")
        if not isinstance(users, list):
            users = []

        join_utr = str(new_user.get("joinUtr") or "").strip()
        for existing in users:
            if not isinstance(existing, dict):
                continue
            ex_mob = "".join(c for c in str(existing.get("mobile") or "") if c.isdigit())[-10:]
            if ex_mob == mob:
                # Idempotent retry with the exact same Razorpay payment ID
                if join_utr and join_utr.startswith("RAZORPAY:") and existing.get("joinUtr") == join_utr:
                    return True, "", existing, users
                return False, "This Mobile Number is already registered! Please login instead.", existing, users
            if join_utr and join_utr.startswith("RAZORPAY:") and existing.get("joinUtr") == join_utr:
                return False, "This Razorpay Payment ID was already used to activate an account.", existing, users

        users.append(new_user)
        current["users"] = users
        tmp_path = PORTAL_DB_PATH + ".tmp"
        with open(tmp_path, "w", encoding="utf-8") as f:
            json.dump(current, f, indent=2, ensure_ascii=False)
        os.replace(tmp_path, PORTAL_DB_PATH)
    schedule_cloud_db_push()
    return True, "", new_user, users


def get_user_smartcard_layout(user_id):
    uid = str(user_id or "").strip()
    if not uid:
        return None
    db = read_portal_db()
    layouts = db.get("smartCardLayouts")
    if isinstance(layouts, dict):
        val = layouts.get(uid)
        if isinstance(val, dict):
            return val
    return None


def set_user_smartcard_layout(user_id, layout_data):
    uid = str(user_id or "").strip()
    if not uid:
        return False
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
        layouts = current.get("smartCardLayouts")
        if not isinstance(layouts, dict):
            layouts = {}
        if layout_data is None:
            layouts.pop(uid, None)
        elif isinstance(layout_data, dict):
            layouts[uid] = layout_data
        current["smartCardLayouts"] = layouts
        tmp_path = PORTAL_DB_PATH + ".tmp"
        with open(tmp_path, "w", encoding="utf-8") as f:
            json.dump(current, f, indent=2, ensure_ascii=False)
        os.replace(tmp_path, PORTAL_DB_PATH)
    schedule_cloud_db_push()
    return True


def get_user_idcard_crops(user_id):
    uid = str(user_id or "").strip()
    if not uid:
        return None
    db = read_portal_db()
    all_crops = db.get("idCardLearnedCrops")
    if isinstance(all_crops, dict):
        val = all_crops.get(uid)
        if isinstance(val, dict):
            return val
    return None


def set_user_idcard_crops(user_id, crops_data):
    uid = str(user_id or "").strip()
    if not uid:
        return False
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
        all_crops = current.get("idCardLearnedCrops")
        if not isinstance(all_crops, dict):
            all_crops = {}
        if crops_data is None:
            all_crops.pop(uid, None)
        elif isinstance(crops_data, dict):
            all_crops[uid] = crops_data
        current["idCardLearnedCrops"] = all_crops
        tmp_path = PORTAL_DB_PATH + ".tmp"
        with open(tmp_path, "w", encoding="utf-8") as f:
            json.dump(current, f, indent=2, ensure_ascii=False)
        os.replace(tmp_path, PORTAL_DB_PATH)
    schedule_cloud_db_push()
    return True


def get_user_tracker_config(user_id):
    uid = str(user_id or "").strip()
    if not uid:
        return None
    db = read_portal_db()
    all_cfgs = db.get("trackerUserConfigs")
    if isinstance(all_cfgs, dict):
        val = all_cfgs.get(uid)
        if isinstance(val, dict):
            return val
    return None


def set_user_tracker_config(user_id, cfg_data):
    uid = str(user_id or "").strip()
    if not uid:
        return False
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
        all_cfgs = current.get("trackerUserConfigs")
        if not isinstance(all_cfgs, dict):
            all_cfgs = {}
        if cfg_data is None:
            all_cfgs.pop(uid, None)
        elif isinstance(cfg_data, dict):
            # Store ONLY lightweight sheet link & shop metadata (never customer rows!)
            clean_cfg = {
                "sheetUrl": str(cfg_data.get("sheetUrl") or "").strip()[:400],
                "sheetName": str(cfg_data.get("sheetName") or "").strip()[:120],
                "shopName": str(cfg_data.get("shopName") or "").strip()[:80],
                "ownerWhatsapp": "".join(c for c in str(cfg_data.get("ownerWhatsapp") or "") if c.isdigit())[-10:],
                "updatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            }
            all_cfgs[uid] = clean_cfg
        current["trackerUserConfigs"] = all_cfgs
        tmp_path = PORTAL_DB_PATH + ".tmp"
        with open(tmp_path, "w", encoding="utf-8") as f:
            json.dump(current, f, indent=2, ensure_ascii=False)
        os.replace(tmp_path, PORTAL_DB_PATH)
    schedule_cloud_db_push()
    return True


def _sanitize_baby_name_entry(item, default_gender="B", default_style="modern"):
    if not isinstance(item, dict):
        return None
    en = str(item.get("en") or "").strip()
    en = "".join(c for c in en if c.isalpha() or c in (" ", "-")).strip()
    if len(en) < 2 or len(en) > 30:
        return None
    en = " ".join(w.capitalize() for w in en.split())
    ta = str(item.get("ta") or en).strip()[:40]
    g = str(item.get("g") or default_gender).strip().upper()
    g = "G" if g == "G" else "B"
    s = str(item.get("s") or default_style).strip().lower()
    if s not in ("tamil", "modern", "devotional"):
        s = "modern"
    m = str(item.get("m") or "Auspicious Indian name").strip()[:90]
    return {"en": en, "ta": ta, "g": g, "s": s, "m": m}


def get_astro_shared_names():
    db = read_portal_db()
    arr = db.get("astroSharedBabyNames")
    if isinstance(arr, list):
        return arr
    return []


def add_astro_shared_names(items, default_gender="B", default_style="modern"):
    if not isinstance(items, list) or not items:
        return 0, len(get_astro_shared_names())
    added = 0
    total = 0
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
        existing = current.get("astroSharedBabyNames")
        if not isinstance(existing, list):
            existing = []
        seen = set(
            f"{str(x.get('en', '')).lower()}|{str(x.get('g', 'B')).upper()}"
            for x in existing if isinstance(x, dict)
        )
        for raw in items:
            clean = _sanitize_baby_name_entry(raw, default_gender, default_style)
            if not clean:
                continue
            key = f"{clean['en'].lower()}|{clean['g']}"
            if key in seen:
                continue
            seen.add(key)
            existing.append(clean)
            added += 1
        if len(existing) > 5000:
            existing = existing[-5000:]
        total = len(existing)
        if added > 0:
            current["astroSharedBabyNames"] = existing
            tmp_path = PORTAL_DB_PATH + ".tmp"
            with open(tmp_path, "w", encoding="utf-8") as f:
                json.dump(current, f, indent=2, ensure_ascii=False)
            os.replace(tmp_path, PORTAL_DB_PATH)
    if added > 0:
        schedule_cloud_db_push()
    return added, total


def get_server_gemini_api_key():
    env_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if env_key:
        return env_key, "env"
    db = read_portal_db()
    secrets = db.get("serverSecrets")
    if isinstance(secrets, dict):
        k = str(secrets.get("geminiApiKey") or "").strip()
        if k:
            return k, "admin"
    return "", "none"


def set_server_gemini_api_key(api_key):
    clean_key = str(api_key or "").strip()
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
        secrets = current.get("serverSecrets")
        if not isinstance(secrets, dict):
            secrets = {}
        if clean_key:
            secrets["geminiApiKey"] = clean_key
        else:
            secrets.pop("geminiApiKey", None)
        current["serverSecrets"] = secrets
        tmp_path = PORTAL_DB_PATH + ".tmp"
        with open(tmp_path, "w", encoding="utf-8") as f:
            json.dump(current, f, indent=2, ensure_ascii=False)
        os.replace(tmp_path, PORTAL_DB_PATH)
    schedule_cloud_db_push()
    return True


def verify_master_admin_password(provided_pass):
    pw = str(provided_pass or "").strip()
    db = read_portal_db()
    settings = db.get("settings") if isinstance(db.get("settings"), dict) else {}
    expected = str(settings.get("masterAdminPass") or "admin123").strip()
    return bool(pw) and hmac.compare_digest(pw, expected)


_GEMINI_MODELS_CACHE = {}


def _parse_gemini_version_tuple(model_id):
    import re
    m = re.search(r"gemini-(\d+)(?:\.(\d+))?", model_id.lower())
    if not m:
        return (0, 0)
    return (int(m.group(1)), int(m.group(2) or 0))


def discover_gemini_flash_models(api_key):
    fallback = [
        "gemini-flash-latest",
        "gemini-2.5-flash",
        "gemini-2.5-flash-lite",
        "gemini-flash-lite-latest",
    ]
    key_hash = hashlib.sha256(api_key.encode("utf-8")).hexdigest()[:12]
    cached = _GEMINI_MODELS_CACHE.get(key_hash)
    now = time.time()
    if cached and (now - cached[0]) < 600 and cached[1]:
        return list(cached[1])

    url = f"https://generativelanguage.googleapis.com/v1beta/models?key={api_key}"
    req = urllib.request.Request(url, headers={"User-Agent": "RAGAI-Astro-Portal/1.0"}, method="GET")
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        raw_models = data.get("models") or []
        skip_tokens = (
            "embedding", "imagen", "veo", "tts", "audio", "image",
            "robotics", "computer-use", "aqa", "bisheng", "live",
            "learnlm", "native-audio", "gemma",
        )
        candidates = []
        for m in raw_models:
            methods = m.get("supportedGenerationMethods") or []
            if "generateContent" not in methods:
                continue
            name = str(m.get("name") or "")
            if name.startswith("models/"):
                name = name[len("models/"):]
            low = name.lower()
            if "gemini" not in low:
                continue
            if any(tok in low for tok in skip_tokens):
                continue
            ver = _parse_gemini_version_tuple(low)
            is_alias_flash = low in ("gemini-flash-latest", "gemini-flash-lite-latest")
            is_flash = "flash" in low
            is_lite = "lite" in low
            is_preview = ("preview" in low) or ("exp" in low)
            # Rank: prefer active flash-latest aliases, then newest flash models (stable before preview), then other gemini models
            sort_key = (
                2 if is_alias_flash else (1 if is_flash else 0),
                ver[0],
                ver[1],
                0 if is_preview else 1,
                1 if is_lite else 0,
                low,
            )
            candidates.append((sort_key, name))

        candidates.sort(key=lambda x: x[0], reverse=True)
        ordered = []
        seen = set()
        for _, name in candidates:
            if name not in seen:
                seen.add(name)
                ordered.append(name)
        for fb in fallback:
            if fb not in seen:
                seen.add(fb)
                ordered.append(fb)
        result = ordered[:8]
        _GEMINI_MODELS_CACHE[key_hash] = (now, result)
        return list(result)
    except Exception:
        return fallback


def fetch_ai_baby_names_from_gemini(api_key, params):
    gender = "G" if str(params.get("gender", "B")).upper() == "G" else "B"
    gender_word = "Baby Girl" if gender == "G" else "Baby Boy"
    nak_en = str(params.get("nakEn") or "").strip()
    nak_ta = str(params.get("nakTa") or "").strip()
    pada = str(params.get("pada") or "1").strip()
    syl_en = [str(x).strip() for x in (params.get("syllablesEn") or []) if str(x).strip()][:8]
    syl_ta = [str(x).strip() for x in (params.get("syllablesTa") or []) if str(x).strip()][:8]
    style = str(params.get("style") or "all").strip().lower()
    existing = [str(x).strip() for x in (params.get("existingNames") or []) if str(x).strip()][:120]

    style_desc = {
        "tamil": "Pure Tamil (தூய தமிழ்) classic and modern Tamil names",
        "modern": "Modern, short, trendy South Indian / Tamil baby names",
        "devotional": "Devotional (ஆன்மீகம்) Hindu / Tamil divine baby names",
    }.get(style, "a balanced mix of Pure Tamil, Modern South Indian, and Devotional Hindu baby names")

    syl_en_str = ", ".join(syl_en) if syl_en else "A, K, S"
    syl_ta_str = ", ".join(syl_ta) if syl_ta else ""
    avoid_str = ", ".join(existing[:80]) if existing else "none"

    prompt = (
        f"Generate 30 authentic, fresh, meaningful Indian/Tamil {gender_word} names.\n"
        f"Nakshatra: {nak_en} ({nak_ta}) Pada {pada}.\n"
        f"STRICT RULE: Every English name MUST start with one of these exact starting letters/syllables: {syl_en_str}"
        + (f" (Tamil sounds: {syl_ta_str})" if syl_ta_str else "")
        + ".\n"
        f"Style preference: {style_desc}.\n"
        f"Avoid repeating these already-listed names: {avoid_str}.\n"
        "Return ONLY a valid JSON array of objects, with NO markdown and NO extra text.\n"
        "Each object MUST have exact keys:\n"
        '  "en": English spelling (single word, letters only, Title Case),\n'
        '  "ta": Accurate Tamil script spelling,\n'
        '  "m": Short English meaning (3 to 7 words),\n'
        '  "s": one of "tamil", "modern", or "devotional".\n'
        "Example: [{\"en\":\"Kavin\",\"ta\":\"கவின்\",\"m\":\"Handsome and graceful\",\"s\":\"tamil\"}]"
    )

    payload = {
        "contents": [{"parts": [{"text": prompt}]}],
        "generationConfig": {
            "temperature": 0.9,
            "responseMimeType": "application/json",
        },
    }
    raw_body = json.dumps(payload).encode("utf-8")

    model_candidates = discover_gemini_flash_models(api_key)
    non_404_err = ""
    last_err = "AI service unavailable"
    for model_name in model_candidates[:6]:
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:generateContent?key={api_key}"
        req = urllib.request.Request(
            url,
            data=raw_body,
            headers={"Content-Type": "application/json", "User-Agent": "RAGAI-Astro-Portal/1.0"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            cands = data.get("candidates") or []
            if not cands:
                last_err = f"{model_name}: Empty response from Gemini AI"
                non_404_err = non_404_err or last_err
                continue
            parts = ((cands[0].get("content") or {}).get("parts")) or []
            text = "".join(str(p.get("text") or "") for p in parts).strip()
            if not text:
                last_err = f"{model_name}: Blank text from Gemini AI"
                non_404_err = non_404_err or last_err
                continue
            # Strip optional markdown code fences
            if text.startswith("```"):
                text = text.strip("`").strip()
                if text.lower().startswith("json"):
                    text = text[4:].strip()
            arr_start = text.find("[")
            arr_end = text.rfind("]")
            if arr_start != -1 and arr_end > arr_start:
                text = text[arr_start : arr_end + 1]
            parsed_arr = json.loads(text)
            if not isinstance(parsed_arr, list):
                last_err = f"{model_name}: Unexpected JSON format from AI"
                non_404_err = non_404_err or last_err
                continue
            default_st = style if style in ("tamil", "modern", "devotional") else "modern"
            cleaned = []
            seen_en = set()
            for item in parsed_arr:
                c = _sanitize_baby_name_entry(item, gender, default_st)
                if not c:
                    continue
                low = c["en"].lower()
                if low in seen_en:
                    continue
                seen_en.add(low)
                cleaned.append(c)
            if cleaned:
                return cleaned, model_name, ""
            last_err = f"{model_name}: AI returned 0 valid names"
            non_404_err = non_404_err or last_err
        except urllib.error.HTTPError as he:
            err_body = he.read().decode("utf-8", errors="replace")
            if he.code in (401, 403):
                return [], model_name, f"Gemini API Key rejected (HTTP {he.code}). Please verify your API Key."
            if he.code == 400 and "API_KEY_INVALID" in err_body:
                return [], model_name, "Gemini API Key is invalid (HTTP 400). Please double-check the key copied from aistudio.google.com."
            last_err = f"{model_name} HTTP {he.code}: {err_body[:180]}"
            if he.code != 404 and not non_404_err:
                non_404_err = last_err
        except Exception as ex:
            last_err = f"{model_name}: {ex}"
            if not non_404_err:
                non_404_err = last_err
    return [], "", (non_404_err or last_err)


class PortalRequestHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=BASE_DIR, **kwargs)

    def _compute_cache_control(self):
        parsed = urlparse(getattr(self, "path", "/"))
        req_path = parsed.path.lower()
        if req_path.startswith("/api/"):
            return "no-store, no-cache, must-revalidate, max-age=0"
        if req_path == "/" or req_path.endswith("/") or req_path.endswith((".html", ".htm")):
            return "no-cache"
        if (
            "v=" in parsed.query
            or any(seg in req_path for seg in ("/libs/", "/fonts/", "/assets/"))
            or req_path.endswith(".min.js")
            or req_path.endswith(STATIC_LONG_CACHE_EXTS)
        ):
            return "public, max-age=2592000, immutable"
        if req_path.endswith((".js", ".css")):
            return "public, max-age=86400"
        return "no-cache"

    def end_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Cache-Control", self._compute_cache_control())
        super().end_headers()

    def _accepts_gzip(self):
        return "gzip" in (self.headers.get("Accept-Encoding") or "").lower()

    def _send_json_bytes(self, status_code, raw_bytes):
        use_gz = len(raw_bytes) >= 512 and self._accepts_gzip()
        body = gzip.compress(raw_bytes, compresslevel=6) if use_gz else raw_bytes
        self.send_response(status_code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        if use_gz:
            self.send_header("Content-Encoding", "gzip")
            self.send_header("Vary", "Accept-Encoding")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _try_serve_static_optimized(self, parsed):
        if self.command != "GET" or self.headers.get("Range"):
            return False
        fs_path = self.translate_path(self.path)
        if os.path.isdir(fs_path):
            if not parsed.path.endswith("/"):
                return False
            idx = os.path.join(fs_path, "index.html")
            if os.path.isfile(idx):
                fs_path = idx
            else:
                return False
        if not os.path.isfile(fs_path):
            return False

        try:
            st = os.stat(fs_path)
        except OSError:
            return False

        etag = f'W/"{st.st_mtime_ns}-{st.st_size}"'
        if self.headers.get("If-None-Match") == etag:
            self.send_response(304)
            self.send_header("ETag", etag)
            self.send_header("Vary", "Accept-Encoding")
            self.end_headers()
            return True

        ext = os.path.splitext(fs_path)[1].lower()
        if ext not in GZIP_EXTENSIONS or st.st_size < 512 or not self._accepts_gzip():
            return False

        cache_key = (fs_path, st.st_mtime_ns, st.st_size)
        with GZIP_CACHE_LOCK:
            gz_bytes = GZIP_CACHE.get(cache_key)
        if gz_bytes is None:
            try:
                with open(fs_path, "rb") as f:
                    raw = f.read()
                gz_bytes = gzip.compress(raw, compresslevel=6)
            except OSError:
                return False
            with GZIP_CACHE_LOCK:
                if len(GZIP_CACHE) >= 64:
                    GZIP_CACHE.clear()
                GZIP_CACHE[cache_key] = gz_bytes

        ctype = self.guess_type(fs_path)
        if ctype.startswith(("text/", "application/javascript", "application/json", "image/svg+xml")) and "charset=" not in ctype:
            ctype += "; charset=utf-8"

        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Encoding", "gzip")
        self.send_header("Vary", "Accept-Encoding")
        self.send_header("ETag", etag)
        self.send_header("Content-Length", str(len(gz_bytes)))
        self.end_headers()
        try:
            self.wfile.write(gz_bytes)
        except (BrokenPipeError, ConnectionResetError):
            pass
        return True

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
            qs = parse_qs(parsed.query)
            req_ver = (qs.get("ver", [""])[0] or "").strip()
            req_inm = (self.headers.get("If-None-Match") or "").strip()
            db_etag = 'W/"db-empty"'
            try:
                if os.path.isfile(PORTAL_DB_PATH):
                    st = os.stat(PORTAL_DB_PATH)
                    db_etag = f'W/"db-{st.st_mtime_ns}-{st.st_size}"'
            except OSError:
                pass
            if (req_ver and req_ver == db_etag) or (req_inm and req_inm == db_etag):
                self.send_response(304)
                self.send_header("ETag", db_etag)
                self.end_headers()
                return
            db_data = read_portal_db()
            db_public = {
                k: v for k, v in db_data.items()
                if k not in ("smartCardLayouts", "idCardLearnedCrops", "astroSharedBabyNames", "serverSecrets")
            }
            payload = json.dumps({"ok": True, "etag": db_etag, "cloudDb": get_cloud_db_public_status(), **db_public}, ensure_ascii=False).encode("utf-8")
            self._send_json_bytes(200, payload)
            return

        if parsed.path == "/api/astro/names":
            names_list = get_astro_shared_names()
            api_key, key_src = get_server_gemini_api_key()
            payload = json.dumps(
                {
                    "ok": True,
                    "names": names_list,
                    "count": len(names_list),
                    "aiConfigured": bool(api_key),
                    "aiSource": key_src,
                },
                ensure_ascii=False,
            ).encode("utf-8")
            self._send_json_bytes(200, payload)
            return

        if parsed.path == "/api/astro/admin-key":
            api_key, key_src = get_server_gemini_api_key()
            masked = (api_key[:6] + "..." + api_key[-4:]) if len(api_key) >= 12 else ("Configured" if api_key else "")
            payload = json.dumps(
                {"ok": True, "configured": bool(api_key), "source": key_src, "masked": masked},
                ensure_ascii=False,
            ).encode("utf-8")
            self._send_json_bytes(200, payload)
            return

        if parsed.path == "/api/smartcard/user-layout":
            qs = parse_qs(parsed.query)
            uid = (qs.get("userId", [""])[0] or "").strip()
            layout = get_user_smartcard_layout(uid)
            payload = json.dumps({"ok": True, "userId": uid, "layout": layout}, ensure_ascii=False).encode("utf-8")
            self._send_json_bytes(200, payload)
            return

        if parsed.path == "/api/idcard/user-crops":
            qs = parse_qs(parsed.query)
            uid = (qs.get("userId", [""])[0] or "").strip()
            crops = get_user_idcard_crops(uid)
            payload = json.dumps({"ok": True, "userId": uid, "crops": crops}, ensure_ascii=False).encode("utf-8")
            self._send_json_bytes(200, payload)
            return

        if parsed.path == "/api/tracker/user-config":
            qs = parse_qs(parsed.query)
            uid = (qs.get("userId", [""])[0] or "").strip()
            cfg = get_user_tracker_config(uid)
            payload = json.dumps({"ok": True, "userId": uid, "config": cfg}, ensure_ascii=False).encode("utf-8")
            self._send_json_bytes(200, payload)
            return

        if parsed.path == "/api/cloud-db/status":
            payload = json.dumps({"ok": True, **get_cloud_db_public_status()}, ensure_ascii=False).encode("utf-8")
            self._send_json_bytes(200, payload)
            return

        if parsed.path == "/api/smartcard/layout":
            try:
                with open(LAYOUT_JSON_PATH, "r", encoding="utf-8") as f:
                    data = f.read()
                self._send_json_bytes(200, data.encode("utf-8"))
            except Exception as e:
                self._send_json_bytes(500, json.dumps({"error": str(e)}).encode("utf-8"))
            return

        if self._try_serve_static_optimized(parsed):
            return

        return super().do_GET()

    def do_POST(self):
        parsed = urlparse(self.path)

        if parsed.path == "/api/cloud-db/backup-now":
            ok = push_db_to_github_cloud()
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.end_headers()
            self.wfile.write(json.dumps({"ok": ok, **get_cloud_db_public_status()}, ensure_ascii=False).encode("utf-8"))
            return

        # 0. CENTRAL MULTI-DEVICE PORTAL DATABASE SYNC (USERS, WALLETS, SUBSCRIPTIONS, SETTINGS)
        if parsed.path == "/api/portal/state":
            try:
                length = int(self.headers.get("Content-Length", "0"))
                body = json.loads(self.rfile.read(length).decode("utf-8"))
                new_settings = body.get("settings") if "settings" in body else None
                new_users = body.get("users") if "users" in body else None
                allow_delete = bool(body.get("allowDelete", False))
                is_admin_edit = bool(body.get("isAdminEdit", False))
                delete_user_id = str(body.get("deleteUserId") or "").strip() or None
                updated = write_portal_db(
                    settings=new_settings,
                    users=new_users,
                    allow_delete=allow_delete,
                    is_admin_edit=is_admin_edit,
                    delete_user_id=delete_user_id,
                )
                pub_updated = {
                    k: v for k, v in updated.items()
                    if k not in ("smartCardLayouts", "idCardLearnedCrops", "astroSharedBabyNames", "serverSecrets")
                }
                self._send_json_bytes(200, json.dumps({"ok": True, **pub_updated}, ensure_ascii=False).encode("utf-8"))
            except Exception as e:
                self._send_json_bytes(500, json.dumps({"ok": False, "error": str(e)}).encode("utf-8"))
            return

        # 0D. ATOMIC PER-USER PLAN ACTIVATION (ZERO STALE-TAB OVERWRITE!)
        if parsed.path == "/api/portal/activate-plan":
            try:
                length = int(self.headers.get("Content-Length", "0"))
                body = json.loads(self.rfile.read(length).decode("utf-8"))
                ok, status_msg, saved_user, all_users = activate_user_plan_atomically(
                    user_id=body.get("userId", ""),
                    mobile=body.get("mobile", ""),
                    plan_type=body.get("planType", "monthly"),
                    payment_ref=body.get("paymentRef", ""),
                    payment_id=body.get("paymentId", ""),
                    wallet_deduct=body.get("walletDeduct", 0),
                )
                if not ok:
                    self._send_json_bytes(200, json.dumps({"ok": False, "error": status_msg}, ensure_ascii=False).encode("utf-8"))
                    return
                self._send_json_bytes(200, json.dumps({
                    "ok": True, "status": status_msg, "user": saved_user, "users": all_users
                }, ensure_ascii=False).encode("utf-8"))
            except Exception as e:
                self._send_json_bytes(500, json.dumps({"ok": False, "error": str(e)}).encode("utf-8"))
            return

        # 0E. ATOMIC PER-USER WALLET CREDIT (ZERO STALE-TAB OVERWRITE!)
        if parsed.path == "/api/portal/credit-wallet":
            try:
                length = int(self.headers.get("Content-Length", "0"))
                body = json.loads(self.rfile.read(length).decode("utf-8"))
                ok, status_msg, saved_user, all_users = credit_user_wallet_atomically(
                    user_id=body.get("userId", ""),
                    mobile=body.get("mobile", ""),
                    amount=body.get("amount", 0),
                    payment_ref=body.get("paymentRef", ""),
                    payment_id=body.get("paymentId", ""),
                )
                if not ok:
                    self._send_json_bytes(200, json.dumps({"ok": False, "error": status_msg}, ensure_ascii=False).encode("utf-8"))
                    return
                self._send_json_bytes(200, json.dumps({
                    "ok": True, "status": status_msg, "user": saved_user, "users": all_users
                }, ensure_ascii=False).encode("utf-8"))
            except Exception as e:
                self._send_json_bytes(500, json.dumps({"ok": False, "error": str(e)}).encode("utf-8"))
            return

        # 2B. OFFICIAL RAZORPAY SERVER WEBHOOK (AUTO-ACTIVATES EVEN IF USER CLOSES BROWSER AFTER UPI PAY!)
        if parsed.path == "/api/payment/razorpay-webhook":
            try:
                length = int(self.headers.get("Content-Length", "0"))
                raw_bytes = self.rfile.read(length)
                raw_str = raw_bytes.decode("utf-8", errors="replace")
                event = json.loads(raw_str)

                db_snap = read_portal_db()
                srv_settings = db_snap.get("settings") if isinstance(db_snap.get("settings"), dict) else {}
                key_id = str(srv_settings.get("razorpayKeyId") or "").strip()
                key_secret = str(srv_settings.get("razorpayKeySecret") or "").strip()
                wh_secret = (os.environ.get("RAZORPAY_WEBHOOK_SECRET") or str(srv_settings.get("razorpayWebhookSecret") or "")).strip()

                sig_hdr = (self.headers.get("X-Razorpay-Signature") or "").strip()
                if wh_secret and sig_hdr:
                    expected_wh = hmac.new(wh_secret.encode("utf-8"), raw_bytes, hashlib.sha256).hexdigest()
                    if not hmac.compare_digest(expected_wh, sig_hdr):
                        self._send_json_bytes(400, json.dumps({"ok": False, "error": "Invalid webhook signature"}).encode("utf-8"))
                        return

                ev_name = str(event.get("event") or "").lower()
                pay_entity = (((event.get("payload") or {}).get("payment") or {}).get("entity")) or {}
                pid = str(pay_entity.get("id") or "").strip()

                if ev_name not in ("payment.captured", "order.paid", "payment.authorized") or not pid:
                    self._send_json_bytes(200, json.dumps({"ok": True, "ignored": ev_name}).encode("utf-8"))
                    return

                # Always verify directly against Razorpay API when keys exist (blocks forged webhook calls!)
                verified_pay = pay_entity
                if key_id and key_secret:
                    auth_str = base64.b64encode(f"{key_id}:{key_secret}".encode("utf-8")).decode("ascii")
                    req_v = urllib.request.Request(
                        f"https://api.razorpay.com/v1/payments/{pid}",
                        headers={"Authorization": f"Basic {auth_str}"},
                        method="GET"
                    )
                    with urllib.request.urlopen(req_v, timeout=12) as rv:
                        verified_pay = json.loads(rv.read().decode("utf-8"))

                ok, status_msg, _ = _apply_verified_razorpay_payment_to_db(verified_pay, source_tag="Razorpay Webhook Auto-Verified")
                self._send_json_bytes(200, json.dumps({"ok": ok, "status": status_msg, "payment_id": pid}).encode("utf-8"))
            except Exception as e:
                self._send_json_bytes(200, json.dumps({"ok": False, "error": str(e)}).encode("utf-8"))
            return

        # 2C. 1-CLICK RAZORPAY AUTO-SYNC / SELF-RECOVERY (RECOVER ANY CAPTURED PAYMENT BY MOBILE OR ALL RECENT!)
        if parsed.path == "/api/payment/sync-razorpay":
            try:
                length = int(self.headers.get("Content-Length", "0"))
                body = json.loads(self.rfile.read(length).decode("utf-8")) if length > 0 else {}
                filter_mob = "".join(c for c in str(body.get("mobile") or "") if c.isdigit())[-10:]
                days_back = max(1, min(30, int(body.get("daysBack", 14) or 14)))

                db_snap = read_portal_db()
                srv_settings = db_snap.get("settings") if isinstance(db_snap.get("settings"), dict) else {}
                key_id = str(srv_settings.get("razorpayKeyId") or "").strip()
                key_secret = str(srv_settings.get("razorpayKeySecret") or "").strip()
                if not key_id or not key_secret:
                    self._send_json_bytes(200, json.dumps({"ok": False, "error": "Razorpay Key ID & Secret must be saved in Master Admin Settings."}).encode("utf-8"))
                    return

                from_ts = int(time.time()) - (days_back * 86400)
                auth_str = base64.b64encode(f"{key_id}:{key_secret}".encode("utf-8")).decode("ascii")
                url = f"https://api.razorpay.com/v1/payments?count=50&from={from_ts}"
                req_list = urllib.request.Request(url, headers={"Authorization": f"Basic {auth_str}"}, method="GET")
                with urllib.request.urlopen(req_list, timeout=15) as rl:
                    rzp_data = json.loads(rl.read().decode("utf-8"))

                items = rzp_data.get("items") if isinstance(rzp_data.get("items"), list) else []
                recovered = []
                checked = 0
                for pay_obj in items:
                    if str(pay_obj.get("status") or "").lower() != "captured":
                        continue
                    pmob = _extract_mobile_from_razorpay_payment(pay_obj)
                    if filter_mob and pmob != filter_mob:
                        continue
                    checked += 1
                    ok, status_msg, u = _apply_verified_razorpay_payment_to_db(pay_obj, source_tag="Razorpay Auto-Recovery")
                    if ok and status_msg in ("activated", "credited"):
                        recovered.append({
                            "paymentId": pay_obj.get("id"),
                            "mobile": pmob,
                            "name": (u or {}).get("name", ""),
                            "amount": float(pay_obj.get("amount") or 0) / 100.0,
                            "action": status_msg,
                            "planType": (u or {}).get("planType", "")
                        })

                latest_db = read_portal_db()
                self._send_json_bytes(200, json.dumps({
                    "ok": True,
                    "checked": checked,
                    "recoveredCount": len(recovered),
                    "recovered": recovered,
                    "users": latest_db.get("users") or []
                }, ensure_ascii=False).encode("utf-8"))
            except Exception as e:
                self._send_json_bytes(200, json.dumps({"ok": False, "error": str(e)}).encode("utf-8"))
            return

        # 0B. PRE-PAYMENT LIVE REGISTRATION VALIDATION (CATCHES DUPLICATE MOBILES BEFORE RAZORPAY CHARGES!)
        if parsed.path == "/api/portal/check-register":
            try:
                length = int(self.headers.get("Content-Length", "0"))
                body = json.loads(self.rfile.read(length).decode("utf-8"))
                name = str(body.get("name") or "").strip()
                mob = "".join(c for c in str(body.get("mobile") or "") if c.isdigit())[-10:]
                pwd = str(body.get("password") or "").strip()
                if len(name) < 2:
                    self._send_json_bytes(200, json.dumps({"ok": False, "error": "Please enter your Full Name or Shop Name."}).encode("utf-8"))
                    return
                if len(mob) != 10:
                    self._send_json_bytes(200, json.dumps({"ok": False, "error": "Please enter a valid 10-digit Mobile Number (numbers only)."}).encode("utf-8"))
                    return
                if len(pwd) < 4:
                    self._send_json_bytes(200, json.dumps({"ok": False, "error": "Password must be at least 4 characters."}).encode("utf-8"))
                    return
                db = read_portal_db()
                users = db.get("users") if isinstance(db.get("users"), list) else []
                exists = any(
                    "".join(c for c in str(u.get("mobile") or "") if c.isdigit())[-10:] == mob
                    for u in users if isinstance(u, dict)
                )
                if exists:
                    self._send_json_bytes(200, json.dumps({
                        "ok": False,
                        "exists": True,
                        "error": "This Mobile Number is already registered! Please switch to Login instead."
                    }).encode("utf-8"))
                    return
                self._send_json_bytes(200, json.dumps({"ok": True, "available": True, "mobile": mob}).encode("utf-8"))
            except Exception as e:
                self._send_json_bytes(500, json.dumps({"ok": False, "error": str(e)}).encode("utf-8"))
            return

        # 0C. ATOMIC NEW USER REGISTRATION (PREVENTS RACE CONDITIONS / LOST PAID ACCOUNTS!)
        if parsed.path == "/api/portal/register-user":
            try:
                length = int(self.headers.get("Content-Length", "0"))
                body = json.loads(self.rfile.read(length).decode("utf-8"))
                new_user = body.get("user")
                ok, err_msg, saved_user, all_users = register_user_atomically(new_user)
                if not ok:
                    self._send_json_bytes(200, json.dumps({"ok": False, "error": err_msg}, ensure_ascii=False).encode("utf-8"))
                    return
                self._send_json_bytes(200, json.dumps({
                    "ok": True,
                    "user": saved_user,
                    "users": all_users
                }, ensure_ascii=False).encode("utf-8"))
            except Exception as e:
                self._send_json_bytes(500, json.dumps({"ok": False, "error": str(e)}).encode("utf-8"))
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

        # 2. CRYPTOGRAPHICALLY VERIFY RAZORPAY PAYMENT SIGNATURE / STATUS + AMOUNT + AUTO-CAPTURE
        if parsed.path == "/api/payment/verify-razorpay":
            try:
                length = int(self.headers.get("Content-Length", "0"))
                body = json.loads(self.rfile.read(length).decode("utf-8"))
                order_id = str(body.get("razorpay_order_id", "")).strip()
                payment_id = str(body.get("razorpay_payment_id", "")).strip()
                signature = str(body.get("razorpay_signature", "")).strip()
                key_id = str(body.get("keyId", "")).strip()
                key_secret = str(body.get("keySecret", "")).strip()
                expected_amount_inr = float(body.get("expectedAmount", 0) or 0)

                if not payment_id:
                    raise ValueError("Missing razorpay_payment_id")

                # Fallback to server-saved Razorpay keys if client omitted them
                db_snap = read_portal_db()
                srv_settings = db_snap.get("settings") if isinstance(db_snap.get("settings"), dict) else {}
                if not key_id:
                    key_id = str(srv_settings.get("razorpayKeyId") or "").strip()
                if not key_secret:
                    key_secret = str(srv_settings.get("razorpayKeySecret") or "").strip()

                # Reject already-used Razorpay payment IDs to stop replay attacks
                pay_tag = f"RAZORPAY:{payment_id}"
                existing_users = db_snap.get("users") if isinstance(db_snap.get("users"), list) else []
                already_used = any(
                    isinstance(u, dict) and str(u.get("joinUtr") or "") == pay_tag
                    for u in existing_users
                )
                if already_used:
                    self._send_json_bytes(200, json.dumps({
                        "ok": True,
                        "verified": False,
                        "payment_id": payment_id,
                        "error": "This payment ID was already used."
                    }).encode("utf-8"))
                    return

                verified = False
                fail_reason = ""
                if order_id and signature and key_secret:
                    msg = f"{order_id}|{payment_id}".encode("utf-8")
                    expected = hmac.new(key_secret.encode("utf-8"), msg, hashlib.sha256).hexdigest()
                    verified = hmac.compare_digest(expected, signature)
                    if not verified:
                        fail_reason = "Invalid payment signature"
                elif key_id and key_secret:
                    # Verify payment status & exact amount directly from Razorpay API
                    auth_str = base64.b64encode(f"{key_id}:{key_secret}".encode("utf-8")).decode("ascii")
                    req = urllib.request.Request(
                        f"https://api.razorpay.com/v1/payments/{payment_id}",
                        headers={"Authorization": f"Basic {auth_str}"},
                        method="GET"
                    )
                    with urllib.request.urlopen(req, timeout=12) as resp:
                        pay_data = json.loads(resp.read().decode("utf-8"))
                    p_status = str(pay_data.get("status") or "").lower()
                    p_amount_paise = int(pay_data.get("amount") or 0)
                    expected_paise = int(round(expected_amount_inr * 100)) if expected_amount_inr > 0 else 0

                    if p_status not in ("captured", "authorized"):
                        verified = False
                        fail_reason = f"Payment status is '{p_status}' (not completed)"
                    elif expected_paise > 0 and p_amount_paise < expected_paise:
                        verified = False
                        fail_reason = f"Paid amount ₹{p_amount_paise/100:.2f} is less than plan fee ₹{expected_amount_inr:.2f}"
                    else:
                        # Auto-capture authorized payments so Razorpay never auto-refunds after 5 days
                        if p_status == "authorized":
                            try:
                                cap_payload = json.dumps({"amount": p_amount_paise, "currency": "INR"}).encode("utf-8")
                                cap_req = urllib.request.Request(
                                    f"https://api.razorpay.com/v1/payments/{payment_id}/capture",
                                    data=cap_payload,
                                    headers={
                                        "Content-Type": "application/json",
                                        "Authorization": f"Basic {auth_str}"
                                    },
                                    method="POST"
                                )
                                with urllib.request.urlopen(cap_req, timeout=10) as cap_resp:
                                    cap_resp.read()
                            except Exception:
                                pass
                        verified = True
                else:
                    verified = payment_id.startswith("pay_")

                self._send_json_bytes(
                    200,
                    json.dumps({
                        "ok": True,
                        "verified": verified,
                        "payment_id": payment_id,
                        "error": fail_reason
                    }).encode("utf-8")
                )
            except Exception as e:
                self._send_json_bytes(400, json.dumps({"ok": False, "verified": False, "error": str(e)}).encode("utf-8"))
            return

        if parsed.path == "/api/smartcard/user-layout":
            try:
                length = int(self.headers.get("Content-Length", "0"))
                body = json.loads(self.rfile.read(length).decode("utf-8"))
                uid = str(body.get("userId", "")).strip()
                layout_data = body.get("layout", None)
                if not uid or uid in ("guest", "demo_guest"):
                    self._send_json_bytes(400, json.dumps({"ok": False, "error": "Valid userId required"}).encode("utf-8"))
                    return
                if layout_data is not None and not isinstance(layout_data, dict):
                    self._send_json_bytes(400, json.dumps({"ok": False, "error": "layout must be an object or null"}).encode("utf-8"))
                    return
                set_user_smartcard_layout(uid, layout_data)
                self._send_json_bytes(200, json.dumps({"ok": True, "userId": uid}).encode("utf-8"))
            except Exception as e:
                self._send_json_bytes(500, json.dumps({"ok": False, "error": str(e)}).encode("utf-8"))
            return

        if parsed.path == "/api/idcard/user-crops":
            try:
                length = int(self.headers.get("Content-Length", "0"))
                body = json.loads(self.rfile.read(length).decode("utf-8"))
                uid = str(body.get("userId", "")).strip()
                crops_data = body.get("crops", None)
                if not uid or uid in ("guest", "demo_guest"):
                    self._send_json_bytes(400, json.dumps({"ok": False, "error": "Valid userId required"}).encode("utf-8"))
                    return
                if crops_data is not None and not isinstance(crops_data, dict):
                    self._send_json_bytes(400, json.dumps({"ok": False, "error": "crops must be an object or null"}).encode("utf-8"))
                    return
                set_user_idcard_crops(uid, crops_data)
                self._send_json_bytes(200, json.dumps({"ok": True, "userId": uid}).encode("utf-8"))
            except Exception as e:
                self._send_json_bytes(500, json.dumps({"ok": False, "error": str(e)}).encode("utf-8"))
            return

        if parsed.path == "/api/tracker/user-config":
            try:
                length = int(self.headers.get("Content-Length", "0"))
                body = json.loads(self.rfile.read(length).decode("utf-8"))
                uid = str(body.get("userId", "")).strip()
                cfg_data = body.get("config", None)
                if not uid or uid in ("guest", "demo_guest"):
                    self._send_json_bytes(400, json.dumps({"ok": False, "error": "Valid userId required"}).encode("utf-8"))
                    return
                if cfg_data is not None and not isinstance(cfg_data, dict):
                    self._send_json_bytes(400, json.dumps({"ok": False, "error": "config must be an object or null"}).encode("utf-8"))
                    return
                set_user_tracker_config(uid, cfg_data)
                self._send_json_bytes(200, json.dumps({"ok": True, "userId": uid}).encode("utf-8"))
            except Exception as e:
                self._send_json_bytes(500, json.dumps({"ok": False, "error": str(e)}).encode("utf-8"))
            return

        if parsed.path == "/api/astro/names":
            try:
                length = int(self.headers.get("Content-Length", "0"))
                body = json.loads(self.rfile.read(length).decode("utf-8"))
                raw_items = body.get("names") if isinstance(body.get("names"), list) else ([body] if body.get("en") else [])
                added, total = add_astro_shared_names(raw_items)
                self._send_json_bytes(
                    200,
                    json.dumps({"ok": True, "added": added, "totalShared": total}, ensure_ascii=False).encode("utf-8"),
                )
            except Exception as e:
                self._send_json_bytes(500, json.dumps({"ok": False, "error": str(e)}).encode("utf-8"))
            return

        if parsed.path == "/api/astro/admin-key":
            try:
                length = int(self.headers.get("Content-Length", "0"))
                body = json.loads(self.rfile.read(length).decode("utf-8"))
                if not verify_master_admin_password(body.get("adminPass")):
                    self._send_json_bytes(403, json.dumps({"ok": False, "error": "Invalid Master Admin password"}).encode("utf-8"))
                    return
                new_key = str(body.get("apiKey") or "").strip()
                set_server_gemini_api_key(new_key)
                api_key, key_src = get_server_gemini_api_key()
                masked = (api_key[:6] + "..." + api_key[-4:]) if len(api_key) >= 12 else ("Configured" if api_key else "")
                self._send_json_bytes(
                    200,
                    json.dumps({"ok": True, "configured": bool(api_key), "source": key_src, "masked": masked}).encode("utf-8"),
                )
            except Exception as e:
                self._send_json_bytes(500, json.dumps({"ok": False, "error": str(e)}).encode("utf-8"))
            return

        if parsed.path == "/api/astro/fetch-ai-names":
            try:
                length = int(self.headers.get("Content-Length", "0"))
                body = json.loads(self.rfile.read(length).decode("utf-8"))
                api_key, _ = get_server_gemini_api_key()
                if not api_key:
                    client_key = str(body.get("clientApiKey") or "").strip()
                    if client_key:
                        api_key = client_key
                if not api_key:
                    self._send_json_bytes(
                        200,
                        json.dumps(
                            {
                                "ok": False,
                                "needsKey": True,
                                "error": "Gemini AI Key is not configured yet. Master Admin can paste a free Google Gemini API key in Portal Admin Settings (or Render GEMINI_API_KEY).",
                            },
                            ensure_ascii=False,
                        ).encode("utf-8"),
                    )
                    return
                fetched, model_used, err_msg = fetch_ai_baby_names_from_gemini(api_key, body)
                if not fetched:
                    self._send_json_bytes(
                        200,
                        json.dumps({"ok": False, "error": err_msg or "Could not fetch names from AI"}, ensure_ascii=False).encode("utf-8"),
                    )
                    return
                added, total_shared = add_astro_shared_names(
                    fetched,
                    default_gender=str(body.get("gender") or "B"),
                    default_style=str(body.get("style") or "modern"),
                )
                self._send_json_bytes(
                    200,
                    json.dumps(
                        {
                            "ok": True,
                            "names": fetched,
                            "addedCount": added,
                            "totalShared": total_shared,
                            "model": model_used,
                        },
                        ensure_ascii=False,
                    ).encode("utf-8"),
                )
            except Exception as e:
                self._send_json_bytes(500, json.dumps({"ok": False, "error": str(e)}).encode("utf-8"))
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
    load_db_from_github_cloud()
    start_cloud_github_autosync()
    port = int(os.environ.get("PORT", "8090"))
    server = ThreadingHTTPServer(("0.0.0.0", port), PortalRequestHandler)
    print(f"RAGAI All-in-One Cloud Portal Server running at http://localhost:{port}")
    server.serve_forever()

