"""Start-up rules, the health check, cross-origin access and the rate limiter."""
import os
import sqlite3
import subprocess
import sys

import pytest

import rate_limiter
import usage
from app import create_app
from models import db, User

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


# ── Health and cross-origin ───────────────────────────────────────────────────

def test_health_reports_ok(client):
    r = client.get("/health")
    assert r.status_code == 200
    assert r.json["status"] == "ok" and r.json["db"] == "ok"


@pytest.mark.parametrize("origin, allowed", [
    ("https://symbi-ai-7ng5.vercel.app", True),
    ("http://localhost:3000",            True),
    ("https://evil.example",             False),
    ("http://localhost:4000",            False),
])
def test_only_known_websites_may_call_the_api(client, origin, allowed):
    r = client.get("/health", headers={"Origin": origin})
    assert (r.headers.get("Access-Control-Allow-Origin") == origin) is allowed


# ── Start-up rules ────────────────────────────────────────────────────────────

def test_the_app_refuses_to_start_on_render_without_a_database(monkeypatch):
    monkeypatch.setenv("RENDER", "true")
    monkeypatch.delenv("DATABASE_URL")
    with pytest.raises(RuntimeError, match="DATABASE_URL is not set"):
        create_app()


def test_the_app_refuses_to_start_on_render_with_an_empty_database_setting(monkeypatch):
    monkeypatch.setenv("RENDER", "true")
    monkeypatch.setenv("DATABASE_URL", "")
    with pytest.raises(RuntimeError, match="DATABASE_URL is not set"):
        create_app()


def _import_auth(env_changes):
    """Import auth.py in a clean process, with no .env file in reach."""
    env = {k: v for k, v in os.environ.items() if k not in ("JWT_SECRET_KEY", "RENDER")}
    env.update(env_changes)
    return subprocess.run([sys.executable, "-c", "import auth; print(len(auth.JWT_SECRET_KEY))"],
                          cwd=BACKEND_DIR, env=env, capture_output=True, text=True)


def test_there_is_no_built_in_jwt_secret_on_render():
    result = _import_auth({"RENDER": "true"})
    assert result.returncode != 0
    assert "JWT_SECRET_KEY is not set" in result.stderr


def test_a_temporary_random_secret_is_used_locally():
    first, second = _import_auth({}), _import_auth({})
    assert first.returncode == 0 and first.stdout.strip() == "64"
    assert "fallback_dev_secret" not in open(os.path.join(BACKEND_DIR, "auth.py"), encoding="utf-8").read()
    assert second.returncode == 0


def test_missing_columns_are_added_to_an_older_database(tmp_path, monkeypatch):
    # A users table as it was before avatar_url, extra_sessions and auth_valid_from existed.
    path = tmp_path / "old.db"
    old = sqlite3.connect(path)
    old.execute("create table users (username varchar(30) primary key, email varchar(254) not null unique, "
                "password varchar(255) not null, created_at float not null, bio varchar(300))")
    old.execute("insert into users values ('veteran', 'veteran@example.com', 'x', 1.0, 'hello')")
    old.commit(); old.close()

    monkeypatch.setenv("DATABASE_URL", "sqlite:///" + str(path).replace("\\", "/"))
    for _ in range(2):                       # safe to run on every start
        application = create_app()
        with application.app_context():
            user = User.query.one()
            assert (user.username, user.bio) == ("veteran", "hello")
            assert user.avatar_url is None and user.auth_valid_from is None
            db.session.remove()
            db.engine.dispose()

    columns = [row[1] for row in sqlite3.connect(path).execute("pragma table_info(users)")]
    assert {"avatar_url", "extra_sessions", "auth_valid_from"} <= set(columns)


def test_postgres_addresses_are_pointed_at_the_installed_driver(monkeypatch):
    seen = {}

    def fake_init_app(app):
        seen["uri"]     = app.config["SQLALCHEMY_DATABASE_URI"]
        seen["options"] = app.config["SQLALCHEMY_ENGINE_OPTIONS"]
        raise RuntimeError("stop before connecting")

    monkeypatch.setattr(db, "init_app", fake_init_app)
    for given in ("postgres://u:p@host/db", "postgresql://u:p@host/db?sslmode=require",
                  "postgresql+psycopg2://u:p@host/db"):
        monkeypatch.setenv("DATABASE_URL", given)
        with pytest.raises(RuntimeError, match="stop before connecting"):
            create_app()
        assert seen["uri"].startswith("postgresql+psycopg2://u:p@host/db")
        assert seen["options"] == {"pool_pre_ping": True}


# ── Rate limiter ──────────────────────────────────────────────────────────────

def test_the_rate_limiter_allows_up_to_the_limit_then_blocks():
    for _ in range(3):
        assert rate_limiter.check_rate_limit("1.2.3.4", 3, 60) == (False, 0)
    limited, wait = rate_limiter.check_rate_limit("1.2.3.4", 3, 60)
    assert limited is True and 0 < wait <= 61


def test_the_rate_limiter_counts_each_address_separately():
    for _ in range(3):
        rate_limiter.check_rate_limit("1.1.1.1", 3, 60)
    assert rate_limiter.check_rate_limit("2.2.2.2", 3, 60) == (False, 0)


def test_each_kind_of_limit_has_its_own_count():
    # Ten hint requests must not use up the ten login attempts.
    for _ in range(rate_limiter.HINT_LIMIT):
        rate_limiter.check_rate_limit("5.5.5.5", rate_limiter.HINT_LIMIT, rate_limiter.HINT_WINDOW)
    assert rate_limiter.check_rate_limit("5.5.5.5", rate_limiter.HINT_LIMIT, rate_limiter.HINT_WINDOW)[0] is True
    assert rate_limiter.check_rate_limit("5.5.5.5", rate_limiter.LOGIN_LIMIT, rate_limiter.LOGIN_WINDOW) == (False, 0)
    assert rate_limiter.check_rate_limit("5.5.5.5", rate_limiter.REGISTER_LIMIT, rate_limiter.REGISTER_WINDOW) == (False, 0)


def test_the_rate_limiter_forgets_old_requests(monkeypatch):
    now = [1000.0]
    monkeypatch.setattr(rate_limiter.time, "time", lambda: now[0])
    for _ in range(3):
        rate_limiter.check_rate_limit("9.9.9.9", 3, 60)
    assert rate_limiter.check_rate_limit("9.9.9.9", 3, 60)[0] is True
    now[0] += 61
    assert rate_limiter.check_rate_limit("9.9.9.9", 3, 60) == (False, 0)


# ── Limits as numbers ─────────────────────────────────────────────────────────

def test_the_agreed_limits():
    assert usage.FREE_SESSIONS == 2
    assert usage.FREE_WINDOW_HOURS == 4
    assert usage.SESSION_TOKEN_CAP == 4000
    assert usage.CODE_MAX_CHARS == 2000
