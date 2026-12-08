#!/usr/bin/env python3
"""A tiny stand-in for the handful of Supabase endpoints the menu bar app uses.

Not a database: just enough GoTrue + PostgREST behaviour to check request
shapes (headers, query strings, RPC argument names) and token refresh.
It is strict where the real services are: a missing `apikey` is 401, an
expired access token is 401 PGRST301, unknown RPC argument names are 404
PGRST202, a reused refresh token is 400 invalid_grant.

    python3 macos/mock/mock_supabase.py [port]      # default 54329

Debug endpoints: POST /__expire (invalidate the access token),
GET /__log (requests seen, as JSON).
"""
import json
import sys
import threading
import uuid
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qsl, urlsplit

ANON = "mock-anon-key-0123456789abcdef"
EMAIL, PASSWORD = "me@example.test", "mock-password"
ME, MATE, WS = "11111111-1111-1111-1111-111111111111", "22222222-2222-2222-2222-222222222222", "ws-1"

lock = threading.Lock()
log = []
state = {"access": None, "refresh": None, "n": 0}


def now():
    return datetime.now(timezone.utc)


def ts(d):
    return d.isoformat(timespec="microseconds")  # 2026-12-08T02:14:00.123456+00:00


t0 = now()
sessions = [
    {"id": "s-mine-1", "user_id": ME, "started_at": ts(t0 - timedelta(hours=5)), "ended_at": ts(t0 - timedelta(hours=3, minutes=10)), "category": "Coding"},
    {"id": "s-mate-1", "user_id": MATE, "started_at": ts(t0 - timedelta(hours=4)), "ended_at": ts(t0 - timedelta(hours=2)), "category": None},
    {"id": "s-mate-2", "user_id": MATE, "started_at": ts(t0 - timedelta(minutes=42, seconds=17)), "ended_at": None, "category": "Reading"},
]
for s in sessions:
    s.update(workspace_id=WS, note=None, source="timer", created_at=s["started_at"], updated_at=s["started_at"])

workspace = {"id": WS, "name": "Apt 4B", "timezone": "America/New_York", "shared_weekly_goal_minutes": 3000,
             "semester_start": None, "invite_code": "ABCDEF123456", "created_by": ME, "created_at": ts(t0 - timedelta(days=30))}
members = [
    {"workspace_id": WS, "user_id": ME, "role": "admin", "display_name": "Sam", "color": "#A3E635", "daily_goal_minutes": 240,
     "weekly_goal_minutes": 1500, "long_session_minutes": 180, "joined_at": ts(t0 - timedelta(days=30))},
    {"workspace_id": WS, "user_id": MATE, "role": "member", "display_name": "Riya", "color": "#818CF8", "daily_goal_minutes": 240,
     "weekly_goal_minutes": 1500, "long_session_minutes": 180, "joined_at": ts(t0 - timedelta(days=29))},
]
daily_totals = [{"id": "dt-1", "workspace_id": WS, "user_id": ME, "day": t0.astimezone().strftime("%Y-%m-%d"), "seconds": 900,
                 "note": None, "created_at": ts(t0), "updated_at": ts(t0)}]


def issue_tokens():
    state["n"] += 1
    state["access"] = f"access-{state['n']}"
    state["refresh"] = f"refresh-{state['n']}"
    return {"access_token": state["access"], "token_type": "bearer", "expires_in": 3600,
            "expires_at": int(now().timestamp()) + 3600, "refresh_token": state["refresh"],
            "user": {"id": ME, "email": EMAIL, "aud": "authenticated"}}


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *a):
        pass

    def reply(self, status, body=None):
        data = b"" if body is None else json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def body(self):
        n = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(n) if n else b""
        return json.loads(raw) if raw else None

    def handle_any(self, method):
        url = urlsplit(self.path)
        q = parse_qsl(url.query, keep_blank_values=True)
        body = self.body() if method in ("POST", "PATCH") else None
        entry = {"method": method, "path": url.path, "query": q, "body": body if url.path != "/auth/v1/token" else "(redacted)",
                 "apikey": self.headers.get("apikey") == ANON, "auth": self.headers.get("Authorization")}
        with lock:
            log.append(entry)

        if url.path == "/__log":
            return self.reply(200, log)
        if url.path == "/__expire":
            state["access"] = "expired"
            return self.reply(204)
        if self.headers.get("apikey") != ANON:
            return self.reply(401, {"message": "No API key found in request"})

        if url.path == "/auth/v1/token":
            grant = dict(q).get("grant_type")
            if grant == "password":
                if body == {"email": EMAIL, "password": PASSWORD}:
                    return self.reply(200, issue_tokens())
                return self.reply(400, {"code": 400, "error_code": "invalid_credentials", "msg": "Invalid login credentials"})
            if grant == "refresh_token":
                if body and body.get("refresh_token") == state["refresh"]:
                    return self.reply(200, issue_tokens())
                return self.reply(400, {"error": "invalid_grant", "error_description": "Invalid Refresh Token: Already Used"})
            return self.reply(400, {"msg": "unsupported grant"})
        if url.path == "/auth/v1/logout":
            state["access"] = state["refresh"] = None
            return self.reply(204)

        if self.headers.get("Authorization") != f"Bearer {state['access']}" or state["access"] is None:
            return self.reply(401, {"code": "PGRST301", "message": "JWT expired"})

        if url.path.startswith("/rest/v1/rpc/"):
            return self.rpc(url.path.rsplit("/", 1)[1], body or {})
        if method == "GET":
            return self.select(url.path.rsplit("/", 1)[1], q)
        if method == "PATCH" and url.path == "/rest/v1/sessions":
            sid = dict(q).get("id", "").removeprefix("eq.")
            for s in sessions:
                if s["id"] == sid and s["user_id"] == ME:
                    s.update(body or {})
            return self.reply(204)
        return self.reply(404, {"message": "not found"})

    def rpc(self, name, args):
        signatures = {"server_now": set(), "start_session": {"p_workspace", "p_category"}, "stop_session": {"p_ended_at"}}
        if name not in signatures or not set(args) <= signatures[name]:
            return self.reply(404, {"code": "PGRST202", "message": f"Could not find the function public.{name}({', '.join(sorted(args))})"})
        if name == "server_now":
            return self.reply(200, ts(now() + timedelta(seconds=2)))  # server clock 2 s ahead
        if name == "start_session":
            if "p_workspace" not in args:
                return self.reply(404, {"code": "PGRST202", "message": "missing p_workspace"})
            running = [s for s in sessions if s["user_id"] == ME and s["ended_at"] is None]
            if running:
                return self.reply(200, running)
            s = {"id": str(uuid.uuid4()), "workspace_id": args["p_workspace"], "user_id": ME, "started_at": ts(now()),
                 "ended_at": None, "category": args.get("p_category"), "note": None, "source": "timer",
                 "created_at": ts(now()), "updated_at": ts(now())}
            sessions.append(s)
            return self.reply(200, [s])
        if name == "stop_session":
            for s in sessions:
                if s["user_id"] == ME and s["ended_at"] is None:
                    s["ended_at"] = ts(now())
                    return self.reply(200, [s])
            return self.reply(200, [])

    def select(self, table, q):
        filters = dict(q)
        if table == "workspaces":
            rows = [workspace]
        elif table == "members":
            rows = members
        elif table == "sessions":
            if filters.get("or", "").startswith("(ended_at.is.null,ended_at.gte.") is False:
                return self.reply(400, {"code": "PGRST100", "message": "expected the week filter"})
            rows = sessions
        elif table == "daily_totals":
            rows = daily_totals
        else:
            return self.reply(404, {"code": "42P01", "message": f"relation public.{table} does not exist"})
        if "workspace_id" in filters and filters["workspace_id"] != f"eq.{WS}":
            rows = []
        limit = int(filters.get("limit", 1000))
        offset = int(filters.get("offset", 0))
        return self.reply(200, rows[offset:offset + limit])

    def do_GET(self):
        self.handle_any("GET")

    def do_POST(self):
        self.handle_any("POST")

    def do_PATCH(self):
        self.handle_any("PATCH")


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 54329
    print(f"mock supabase on http://127.0.0.1:{port}  anon={ANON}  login={EMAIL}", flush=True)
    ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
