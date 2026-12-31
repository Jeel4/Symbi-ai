"""Profile: details, bio, profile picture, password change and account deletion."""
import base64
import pytest

from models import db, User, Hint, Session, HintRating, AccessRequest
from tests.conftest import bearer

PNG = "data:image/png;base64," + base64.b64encode(b"\x89PNG\r\n\x1a\n" + b"0" * 300).decode()
ACCOUNT = {"username": "carol", "email": "carol@example.com", "password": "carols-password-1"}


@pytest.fixture()
def carol(client):
    """A user created through sign-up, so she has a real password. Returns her header."""
    client.post("/register", json=ACCOUNT)
    token = client.post("/login", json={"email": ACCOUNT["email"], "password": ACCOUNT["password"]}).json["token"]
    return bearer(token)


# ── Details and bio ───────────────────────────────────────────────────────────

def test_profile_shows_details_and_totals(client, alice, ai, ask):
    ask(alice, "s1"); ask(alice, "s1"); ask(alice, "s2")
    p = client.get("/api/profile", headers=alice).json
    assert p["username"] == "alice" and p["email"] == "alice@example.com"
    assert p["total_hints"] == 3 and p["total_sessions"] == 2
    assert p["bio"] is None and p["avatar_url"] is None
    assert "password" not in p


def test_updating_the_bio(client, alice):
    assert client.patch("/api/profile", headers=alice, json={"bio": "Learning Python"}).status_code == 200
    assert client.get("/api/profile", headers=alice).json["bio"] == "Learning Python"


def test_the_bio_is_cut_to_300_characters(client, alice):
    client.patch("/api/profile", headers=alice, json={"bio": "b" * 400})
    assert len(client.get("/api/profile", headers=alice).json["bio"]) == 300


# ── Profile picture ───────────────────────────────────────────────────────────

def test_saving_and_removing_a_picture(client, alice):
    assert client.patch("/api/profile", headers=alice, json={"avatar_url": PNG}).status_code == 200
    assert client.get("/api/profile", headers=alice).json["avatar_url"] == PNG
    assert client.patch("/api/profile", headers=alice, json={"avatar_url": None}).status_code == 200
    assert client.get("/api/profile", headers=alice).json["avatar_url"] is None


def test_updating_the_bio_keeps_the_picture(client, alice):
    client.patch("/api/profile", headers=alice, json={"avatar_url": PNG})
    client.patch("/api/profile", headers=alice, json={"bio": "hello"})
    assert client.get("/api/profile", headers=alice).json["avatar_url"] == PNG


@pytest.mark.parametrize("value, message", [
    ("data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=", "PNG, JPEG or WebP"),
    ("https://example.com/picture.png",            "PNG, JPEG or WebP"),
    ("javascript:alert(1)",                        "PNG, JPEG or WebP"),
    ("data:image/png;base64,<script>",             "PNG, JPEG or WebP"),
    ("data:text/html;base64,PGI+",                 "PNG, JPEG or WebP"),
    ("data:image/png;base64," + "A" * 200000,      "too large"),
    (12345,                                        "too large"),
])
def test_a_bad_picture_is_refused_and_the_old_one_kept(client, alice, value, message):
    client.patch("/api/profile", headers=alice, json={"avatar_url": PNG})
    r = client.patch("/api/profile", headers=alice, json={"avatar_url": value})
    assert r.status_code == 400 and message in r.json["error"]
    assert client.get("/api/profile", headers=alice).json["avatar_url"] == PNG


@pytest.mark.parametrize("kind", ["png", "jpeg", "webp"])
def test_png_jpeg_and_webp_are_accepted(client, alice, kind):
    picture = f"data:image/{kind};base64,QUJD"
    assert client.patch("/api/profile", headers=alice, json={"avatar_url": picture}).status_code == 200


def test_login_returns_the_picture(client, carol):
    client.patch("/api/profile", headers=carol, json={"avatar_url": PNG})
    r = client.post("/login", json={"email": ACCOUNT["email"], "password": ACCOUNT["password"]})
    assert r.json["avatar_url"] == PNG


# ── Password ──────────────────────────────────────────────────────────────────

def test_changing_the_password(client, carol):
    r = client.post("/api/profile/change-password", headers=carol,
                    json={"current_password": ACCOUNT["password"], "new_password": "a-brand-new-one-2"})
    assert r.status_code == 200 and r.json["token"]
    assert client.post("/login", json={"email": ACCOUNT["email"], "password": ACCOUNT["password"]}).status_code == 401
    assert client.post("/login", json={"email": ACCOUNT["email"], "password": "a-brand-new-one-2"}).status_code == 200


@pytest.mark.parametrize("body, status", [
    ({"current_password": "wrong", "new_password": "a-brand-new-one-2"}, 401),
    ({"current_password": "carols-password-1", "new_password": "short"}, 400),
    ({"new_password": "a-brand-new-one-2"}, 401),
])
def test_password_change_rejects_bad_input(client, carol, body, status):
    assert client.post("/api/profile/change-password", headers=carol, json=body).status_code == status
    assert client.post("/login", json={"email": ACCOUNT["email"], "password": ACCOUNT["password"]}).status_code == 200


# ── Deleting the account ──────────────────────────────────────────────────────

@pytest.mark.parametrize("body", [None, {}, {"password": ""}, {"password": "wrong-password"}])
def test_deleting_needs_the_right_password(client, app, carol, body):
    r = client.delete("/api/profile", headers=carol, json=body)
    assert r.status_code == 403
    with app.app_context():
        assert User.query.filter_by(username="carol").count() == 1


def test_deleting_removes_everything_about_the_account(client, app, carol, ai, ask):
    hint_id = ask(carol, "s1").json["hint_id"]
    ask(carol, "s2")
    client.post("/api/rate_hint", headers=carol, json={"hint_id": hint_id, "rating": 1})
    client.post("/api/usage/request", headers=carol, json={"message": "more please"})

    r = client.delete("/api/profile", headers=carol, json={"password": ACCOUNT["password"]})
    assert r.status_code == 200
    with app.app_context():
        for model in (User, Hint, Session, HintRating, AccessRequest):
            assert model.query.count() == 0, f"{model.__name__} rows were left behind"


def test_deleting_one_account_leaves_others_alone(client, app, carol, alice, ai, ask):
    ask(alice, "alices")
    ask(carol, "carols")
    client.delete("/api/profile", headers=carol, json={"password": ACCOUNT["password"]})
    with app.app_context():
        assert [u.username for u in User.query.all()] == ["alice"]
        assert Hint.query.count() == 1 and Session.query.one().session_id == "alices"


def test_a_deleted_account_cannot_sign_in_but_the_email_can_be_reused(client, carol):
    client.delete("/api/profile", headers=carol, json={"password": ACCOUNT["password"]})
    assert client.post("/login", json={"email": ACCOUNT["email"], "password": ACCOUNT["password"]}).status_code == 401
    assert client.get("/api/profile", headers=carol).status_code == 401
    assert client.post("/register", json=ACCOUNT).status_code == 201


@pytest.mark.real_rate_limit
def test_password_guesses_on_delete_are_rate_limited(client, carol):
    for _ in range(9):       # the login in the fixture already counted once
        assert client.delete("/api/profile", headers=carol, json={"password": "wrong"}).status_code == 403
    r = client.delete("/api/profile", headers=carol, json={"password": ACCOUNT["password"]})
    assert r.status_code == 429
