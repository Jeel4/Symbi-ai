"""Sign-up, login, and the checks made on every login token."""
import time
import pytest

from models import db, User
from tests.conftest import bearer, make_token

GOOD = {"username": "newuser", "email": "newuser@example.com", "password": "a-good-password-1"}

PROTECTED = [
    ("GET",    "/api/profile"),
    ("PATCH",  "/api/profile"),
    ("DELETE", "/api/profile"),
    ("POST",   "/api/profile/change-password"),
    ("POST",   "/api/get_hint"),
    ("POST",   "/api/rate_hint"),
    ("GET",    "/api/metrics"),
    ("GET",    "/api/sessions"),
    ("GET",    "/api/sessions/anything"),
    ("GET",    "/api/usage"),
    ("GET",    "/api/usage/badge"),
    ("POST",   "/api/usage/request"),
    ("GET",    "/api/admin/overview"),
    ("POST",   "/api/admin/grant"),
    ("POST",   "/api/admin/requests/1/dismiss"),
]


# ── Sign-up ───────────────────────────────────────────────────────────────────

def test_register_creates_an_account(client, app):
    r = client.post("/register", json=GOOD)
    assert r.status_code == 201
    assert r.json["username"] == "newuser"
    with app.app_context():
        user = User.query.filter_by(username="newuser").first()
        assert user.email == "newuser@example.com"
        assert user.password != GOOD["password"], "the password must be stored hashed"
        assert user.auth_valid_from is not None


def test_register_lowercases_the_email(client, app):
    client.post("/register", json={**GOOD, "email": "MixedCase@Example.COM"})
    with app.app_context():
        assert User.query.first().email == "mixedcase@example.com"


@pytest.mark.parametrize("change, message", [
    ({"username": ""},            "Username is required"),
    ({"username": "ab"},          "at least 3"),
    ({"username": "x" * 31},      "30 characters"),
    ({"username": "has space"},   "letters, numbers"),
    ({"email": ""},               "Email is required"),
    ({"email": "not-an-email"},   "Invalid email"),
    ({"password": ""},            "Password is required"),
    ({"password": "short"},       "at least 8"),
    ({"password": "x" * 129},     "too long"),
])
def test_register_rejects_bad_input(client, change, message):
    r = client.post("/register", json={**GOOD, **change})
    assert r.status_code == 400
    assert message in r.json["error"]


def test_register_rejects_a_taken_username_or_email(client):
    assert client.post("/register", json=GOOD).status_code == 201
    assert client.post("/register", json={**GOOD, "email": "other@example.com"}).status_code == 409
    assert client.post("/register", json={**GOOD, "username": "othername"}).status_code == 409


@pytest.mark.real_rate_limit
def test_register_is_rate_limited(client):
    for i in range(5):
        client.post("/register", json={"username": f"user{i}", "email": f"u{i}@example.com", "password": "a-good-password-1"})
    r = client.post("/register", json=GOOD)
    assert r.status_code == 429
    assert r.json["retry_after"] > 0


# ── Login ─────────────────────────────────────────────────────────────────────

def test_login_returns_a_working_token(client):
    client.post("/register", json=GOOD)
    r = client.post("/login", json={"email": GOOD["email"], "password": GOOD["password"]})
    assert r.status_code == 200
    assert r.json["username"] == "newuser"
    assert "avatar_url" in r.json
    assert client.get("/api/profile", headers=bearer(r.json["token"])).status_code == 200


def test_login_ignores_email_case(client):
    client.post("/register", json=GOOD)
    assert client.post("/login", json={"email": "NewUser@Example.com", "password": GOOD["password"]}).status_code == 200


@pytest.mark.parametrize("body, status", [
    ({"email": "newuser@example.com", "password": "wrong-password"}, 401),
    ({"email": "nobody@example.com",  "password": "a-good-password-1"}, 401),
    ({"email": "", "password": "a-good-password-1"}, 400),
    ({"email": "newuser@example.com", "password": ""}, 400),
    ({}, 400),
])
def test_login_rejects_bad_credentials(client, body, status):
    client.post("/register", json=GOOD)
    assert client.post("/login", json=body).status_code == status


@pytest.mark.real_rate_limit
def test_login_is_rate_limited_after_ten_attempts(client):
    for _ in range(10):
        assert client.post("/login", json={"email": "x@example.com", "password": "wrong"}).status_code == 401
    r = client.post("/login", json={"email": "x@example.com", "password": "wrong"})
    assert r.status_code == 429
    assert r.json["retry_after"] > 0


# ── Every protected route needs a valid token ─────────────────────────────────

@pytest.mark.parametrize("method, path", PROTECTED)
def test_protected_routes_refuse_requests_with_no_login(client, method, path):
    assert client.open(path, method=method, json={}).status_code == 401


@pytest.mark.parametrize("header", [
    {"Authorization": "not-bearer abc"},
    {"Authorization": "Bearer"},
    {"Authorization": "Bearer not.a.token"},
])
def test_malformed_tokens_are_refused(client, alice, header):
    assert client.get("/api/profile", headers=header).status_code == 401


def test_a_token_signed_with_another_secret_is_refused(client, alice):
    forged = make_token("alice", secret="some-other-secret-some-other-secret-0000")
    assert client.get("/api/profile", headers=bearer(forged)).status_code == 401


def test_an_expired_token_is_refused(client, alice):
    expired = make_token("alice", issued_seconds_ago=90000, expires_in_hours=24)   # issued 25h ago
    assert client.get("/api/profile", headers=bearer(expired)).status_code == 401


def test_a_token_with_no_issue_time_is_refused(client, alice):
    assert client.get("/api/profile", headers=bearer(make_token("alice", include_iat=False))).status_code == 401


def test_a_token_for_a_user_that_never_existed_is_refused(client):
    assert client.get("/api/profile", headers=bearer(make_token("ghost"))).status_code == 401


# ── Out-of-date tokens ────────────────────────────────────────────────────────

def test_a_deleted_accounts_token_is_refused(client, app, alice):
    assert client.get("/api/profile", headers=alice).status_code == 200
    with app.app_context():
        db.session.delete(User.query.filter_by(username="alice").first())
        db.session.commit()
    assert client.get("/api/profile", headers=alice).status_code == 401
    assert client.get("/api/sessions", headers=alice).status_code == 401
    assert client.post("/api/get_hint", headers=alice, json={"question": "q"}).status_code == 401


def test_an_old_owners_token_does_not_open_a_reused_username(client, app, make_user):
    # The previous "alice" had a token issued a minute ago; her account is gone
    # and someone new has just registered the same username.
    old_owner = bearer(make_token("alice", issued_seconds_ago=60))
    make_user("alice", email="new-alice@example.com")
    assert client.get("/api/profile", headers=old_owner).status_code == 401
    new_owner = bearer(make_token("alice"))
    assert client.get("/api/profile", headers=new_owner).json["email"] == "new-alice@example.com"


def test_changing_the_password_signs_out_other_devices(client):
    client.post("/register", json=GOOD)
    this_device  = bearer(client.post("/login", json={"email": GOOD["email"], "password": GOOD["password"]}).json["token"])
    other_device = bearer(make_token("newuser", issued_seconds_ago=0))
    assert client.get("/api/profile", headers=other_device).status_code == 200

    time.sleep(1.1)   # token times are whole seconds
    r = client.post("/api/profile/change-password", headers=this_device,
                    json={"current_password": GOOD["password"], "new_password": "a-new-password-2"})
    assert r.status_code == 200

    assert client.get("/api/profile", headers=other_device).status_code == 401
    assert client.get("/api/profile", headers=this_device).status_code == 401, "the old token on this device is replaced"
    assert client.get("/api/profile", headers=bearer(r.json["token"])).status_code == 200


def test_a_failed_password_change_signs_nobody_out(client):
    client.post("/register", json=GOOD)
    token = bearer(client.post("/login", json={"email": GOOD["email"], "password": GOOD["password"]}).json["token"])
    r = client.post("/api/profile/change-password", headers=token,
                    json={"current_password": "wrong", "new_password": "a-new-password-2"})
    assert r.status_code == 401
    assert client.get("/api/profile", headers=token).status_code == 200


def test_accounts_created_before_the_valid_from_column_keep_working(client, app, make_user):
    make_user("veteran", created_at=time.time() - 30 * 86400)
    with app.app_context():
        User.query.filter_by(username="veteran").first().auth_valid_from = None
        db.session.commit()
    assert client.get("/api/profile", headers=bearer(make_token("veteran", issued_seconds_ago=3600))).status_code == 200
