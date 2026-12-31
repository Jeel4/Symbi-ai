"""Free-tier limits, requests for more sessions, admin grants and Groq capacity."""
import time
import pytest

import ai.chain as chain
import usage
from models import db, User, Hint, Session, AccessRequest


def get_usage(client, header):
    return client.get("/api/usage", headers=header).json


def use_up_free_sessions(ask, header, prefix="used"):
    for i in range(usage.FREE_SESSIONS):
        assert ask(header, f"{prefix}{i}").status_code == 200


# ── Sessions per window ───────────────────────────────────────────────────────

def test_a_new_user_starts_with_the_full_allowance(client, alice):
    u = get_usage(client, alice)
    assert u["free_sessions"] == 2 and u["free_window_hours"] == 4
    assert u["free_used"] == 0 and u["free_left"] == 2 and u["sessions_left"] == 2
    assert u["session_token_cap"] == 4000 and u["code_max_chars"] == 2000
    assert u["extra_sessions"] == 0 and u["recent_sessions"] == [] and u["open_request"] is None
    assert u["is_admin"] is False


def test_starting_a_session_uses_one_free_session(client, alice, ai, ask):
    ask(alice, "a1")
    ask(alice, "a1")     # a second hint in the same session costs nothing more
    assert get_usage(client, alice)["free_left"] == 1


def test_a_third_session_is_refused(client, app, alice, ai, ask):
    use_up_free_sessions(ask, alice)
    r = ask(alice, "one-too-many")
    assert r.status_code == 403 and r.json["code"] == "session_limit"
    assert 14000 < r.json["next_free_in_seconds"] <= 4 * 3600 + 1
    with app.app_context():
        assert Session.query.filter_by(session_id="one-too-many").count() == 0


def test_existing_sessions_can_continue_when_the_allowance_is_used(alice, ai, ask):
    use_up_free_sessions(ask, alice)
    assert ask(alice, "used0").status_code == 200


def test_free_sessions_come_back_after_the_window(client, app, alice, ai, ask):
    use_up_free_sessions(ask, alice)
    with app.app_context():
        for s in Session.query.all():
            s.started_at -= usage.FREE_WINDOW_SECONDS + 60
        db.session.commit()
    u = get_usage(client, alice)
    assert u["free_left"] == 2 and u["next_free_in_seconds"] == 0
    assert ask(alice, "fresh").status_code == 200


def test_the_next_free_session_is_timed_from_the_oldest_one(client, app, alice, ai, ask):
    use_up_free_sessions(ask, alice)
    with app.app_context():
        first, second = Session.query.order_by(Session.started_at).all()
        first.started_at  = time.time() - 3 * 3600      # frees up in 1 hour
        second.started_at = time.time() - 600
        db.session.commit()
    assert 3500 < get_usage(client, alice)["next_free_in_seconds"] <= 3602


def test_usage_lists_recent_sessions_with_their_tokens(client, alice, ai, ask):
    ai.tokens = (300, 200)
    ask(alice, "a1"); ask(alice, "a1")
    recent = get_usage(client, alice)["recent_sessions"]
    assert len(recent) == 1
    assert recent[0]["tokens_used"] == 1000 and recent[0]["source"] == "free"


# ── Tokens per session ────────────────────────────────────────────────────────

def test_the_request_that_crosses_the_token_cap_finishes(alice, ai, ask):
    ai.tokens = (1500, 600)                     # 2,100 per request
    assert ask(alice).status_code == 200
    second = ask(alice)
    assert second.status_code == 200 and second.json["session_tokens"] == 4200


def test_the_request_after_the_cap_is_refused(app, alice, ai, ask):
    ai.tokens = (1500, 600)
    ask(alice); ask(alice)
    r = ask(alice)
    assert r.status_code == 403 and r.json["code"] == "session_token_cap"
    with app.app_context():
        assert Hint.query.count() == 2


def test_the_token_cap_is_per_session(alice, ai, ask):
    ai.tokens = (1500, 600)
    ask(alice, "a1"); ask(alice, "a1")
    assert ask(alice, "a2").status_code == 200


# ── Failures cost nothing ─────────────────────────────────────────────────────

@pytest.mark.parametrize("failure", ["rate", "other"])
def test_a_failed_ai_call_does_not_use_a_session(client, alice, ai, ask, failure):
    ai.fail = failure
    assert ask(alice).status_code == 503
    assert get_usage(client, alice)["free_left"] == 2


# ── Requests for more ─────────────────────────────────────────────────────────

def test_sending_a_request(client, app, alice):
    r = client.post("/api/usage/request", headers=alice, json={"message": "  exam week  "})
    assert r.status_code == 201
    assert get_usage(client, alice)["open_request"]["message"] == "exam week"
    with app.app_context():
        assert AccessRequest.query.one().status == "open"


@pytest.mark.parametrize("body", [{"message": ""}, {"message": "   "}, {}])
def test_an_empty_request_is_refused(client, alice, body):
    assert client.post("/api/usage/request", headers=alice, json=body).status_code == 400


def test_only_one_open_request_at_a_time(client, alice):
    assert client.post("/api/usage/request", headers=alice, json={"message": "first"}).status_code == 201
    assert client.post("/api/usage/request", headers=alice, json={"message": "second"}).status_code == 409


def test_a_long_request_is_cut_to_500_characters(client, app, alice):
    client.post("/api/usage/request", headers=alice, json={"message": "x" * 900})
    with app.app_context():
        assert len(AccessRequest.query.one().message) == 500


# ── Admins ────────────────────────────────────────────────────────────────────

def test_admins_are_recognised_from_admin_emails(client, boss, alice, make_user, headers):
    assert get_usage(client, boss)["is_admin"] is True
    assert get_usage(client, alice)["is_admin"] is False
    make_user("second", email="second.admin@example.com")     # listed with different capitals
    assert get_usage(client, headers("second"))["is_admin"] is True


@pytest.mark.parametrize("method, path, body", [
    ("GET",  "/api/admin/overview", None),
    ("POST", "/api/admin/grant", {"username": "alice", "sessions": 5}),
    ("POST", "/api/admin/requests/1/dismiss", None),
])
def test_normal_users_cannot_use_admin_routes(client, alice, method, path, body):
    assert client.open(path, method=method, headers=alice, json=body).status_code == 403


def test_admin_overview_lists_requests_and_users(client, boss, alice, ai, ask):
    ask(alice, "a1")
    client.post("/api/usage/request", headers=alice, json={"message": "need more"})
    o = client.get("/api/admin/overview", headers=boss).json
    assert [(r["username"], r["email"], r["message"]) for r in o["requests"]] == [("alice", "alice@example.com", "need more")]
    rows = {u["username"]: u for u in o["users"]}
    assert set(rows) == {"alice", "boss"}
    assert rows["alice"]["total_sessions"] == 1 and rows["alice"]["total_tokens"] == 500
    assert rows["alice"]["free_left"] == 1 and rows["boss"]["free_left"] == 2
    assert o["max_grant"] == usage.MAX_GRANT


@pytest.mark.parametrize("sessions", [0, -1, 51, 2.5, "3", True, None])
def test_grant_rejects_a_bad_number(client, boss, alice, sessions):
    r = client.post("/api/admin/grant", headers=boss, json={"username": "alice", "sessions": sessions})
    assert r.status_code == 400


def test_grant_to_an_unknown_user_is_refused(client, boss):
    assert client.post("/api/admin/grant", headers=boss, json={"username": "nobody", "sessions": 1}).status_code == 404


def test_granting_a_request_gives_sessions_and_closes_it(client, app, boss, alice):
    request_id = client.post("/api/usage/request", headers=alice, json={"message": "please"}).json["request"]["id"]
    r = client.post("/api/admin/grant", headers=boss, json={"username": "alice", "sessions": 3, "request_id": request_id})
    assert r.status_code == 200 and r.json["extra_sessions"] == 3
    u = get_usage(client, alice)
    assert u["extra_sessions"] == 3 and u["sessions_left"] == 5 and u["open_request"] is None
    with app.app_context():
        req = AccessRequest.query.one()
        assert (req.status, req.resolved_by, req.granted_sessions) == ("granted", "boss", 3)


def test_grants_add_up(client, boss, alice):
    for _ in range(2):
        client.post("/api/admin/grant", headers=boss, json={"username": "alice", "sessions": 2})
    assert get_usage(client, alice)["extra_sessions"] == 4


def test_extra_sessions_are_used_after_the_free_ones(client, boss, alice, ai, ask):
    client.post("/api/admin/grant", headers=boss, json={"username": "alice", "sessions": 1})
    use_up_free_sessions(ask, alice)
    assert get_usage(client, alice)["extra_sessions"] == 1, "free sessions are spent first"
    assert ask(alice, "extra").status_code == 200
    u = get_usage(client, alice)
    assert u["extra_sessions"] == 0 and u["recent_sessions"][0]["source"] == "granted"
    assert ask(alice, "none-left").status_code == 403


def test_granted_sessions_do_not_count_toward_the_free_limit(client, app, boss, alice, ai, ask):
    client.post("/api/admin/grant", headers=boss, json={"username": "alice", "sessions": 1})
    use_up_free_sessions(ask, alice)
    ask(alice, "extra")
    with app.app_context():
        for s in Session.query.filter_by(source="free"):
            s.started_at -= usage.FREE_WINDOW_SECONDS + 60
        db.session.commit()
    assert get_usage(client, alice)["free_left"] == 2


def test_a_failed_call_does_not_use_up_an_extra_session(client, boss, alice, ai, ask):
    client.post("/api/admin/grant", headers=boss, json={"username": "alice", "sessions": 1})
    use_up_free_sessions(ask, alice)
    ai.fail = "other"
    assert ask(alice, "extra").status_code == 503
    assert get_usage(client, alice)["extra_sessions"] == 1


def test_dismissing_a_request(client, boss, alice):
    request_id = client.post("/api/usage/request", headers=alice, json={"message": "please"}).json["request"]["id"]
    assert client.post(f"/api/admin/requests/{request_id}/dismiss", headers=boss).status_code == 200
    assert get_usage(client, alice)["open_request"] is None
    assert get_usage(client, alice)["extra_sessions"] == 0
    assert client.post(f"/api/admin/requests/{request_id}/dismiss", headers=boss).status_code == 404
    assert client.post("/api/usage/request", headers=alice, json={"message": "again"}).status_code == 201


# ── Badge ─────────────────────────────────────────────────────────────────────

def test_the_badge_counts_open_requests_for_admins_only(client, boss, alice):
    assert client.get("/api/usage/badge", headers=boss).json == {"is_admin": True, "pending_requests": 0}
    request_id = client.post("/api/usage/request", headers=alice, json={"message": "please"}).json["request"]["id"]
    assert client.get("/api/usage/badge", headers=boss).json["pending_requests"] == 1
    assert client.get("/api/usage/badge", headers=alice).json == {"is_admin": False, "pending_requests": 0}
    client.post("/api/admin/grant", headers=boss, json={"username": "alice", "sessions": 1, "request_id": request_id})
    assert client.get("/api/usage/badge", headers=boss).json["pending_requests"] == 0


# ── Groq's own allowance ──────────────────────────────────────────────────────

def seen(remaining, seconds_ago=0, limit=100):
    return {"limit": limit, "remaining": remaining, "reset_seconds": 0, "seen_at": time.time() - seconds_ago}


def test_capacity_is_unknown_until_groq_has_replied(client, alice):
    assert get_usage(client, alice)["capacity"] == {"known": False}


def test_new_sessions_pause_when_groq_is_nearly_out(app, alice, ai, ask):
    chain._capacity[chain.PRIMARY_MODEL]  = seen(2)
    chain._capacity[chain.FALLBACK_MODEL] = seen(1)
    r = ask(alice)
    assert r.status_code == 503 and r.json["code"] == "capacity"
    assert ai.prompts == []
    with app.app_context():
        assert Session.query.count() == 0


def test_an_existing_session_continues_while_new_ones_are_paused(alice, ai, ask):
    ask(alice, "a1")
    chain._capacity[chain.PRIMARY_MODEL]  = seen(1)
    chain._capacity[chain.FALLBACK_MODEL] = seen(1)
    assert ask(alice, "a1").status_code == 200
    assert ask(alice, "a2").status_code == 503


def test_capacity_refills_over_time():
    chain._capacity[chain.PRIMARY_MODEL] = seen(2, seconds_ago=3600)     # an hour ago: ~4 came back
    capacity = chain.groq_capacity()
    assert capacity["known"] is True and capacity["requests_limit"] == 100
    assert capacity["requests_left"] == 6


def test_capacity_never_exceeds_the_limit():
    chain._capacity[chain.PRIMARY_MODEL] = seen(99, seconds_ago=7 * 86400)
    assert chain.groq_capacity()["requests_left"] == 100


@pytest.mark.parametrize("text, seconds", [
    ("4h48m0s", 17280), ("14m24s", 864), ("30s", 30), ("547ms", 0.547), ("1h", 3600), ("", 0), (None, 0),
])
def test_groq_reset_times_are_parsed(text, seconds):
    assert chain._parse_duration(text) == pytest.approx(seconds)


# ── Rules as plain functions ──────────────────────────────────────────────────

def test_admin_emails_are_trimmed_and_lowercased(monkeypatch):
    monkeypatch.setenv("ADMIN_EMAILS", " One@Example.com ,two@example.com,, ")
    assert usage.admin_emails() == {"one@example.com", "two@example.com"}
    monkeypatch.setenv("ADMIN_EMAILS", "")
    assert usage.admin_emails() == set()
    assert usage.is_admin(None) is False


def test_deleting_an_account_removes_its_requests(client, app, alice):
    client.post("/api/usage/request", headers=alice, json={"message": "please"})
    with app.app_context():
        db.session.delete(User.query.filter_by(username="alice").first())
        db.session.commit()
        assert AccessRequest.query.count() == 0
