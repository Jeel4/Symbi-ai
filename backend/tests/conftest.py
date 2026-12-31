"""
Shared setup for the backend tests.

The tests never touch a real database or the real AI:
- every test gets its own empty in-memory SQLite database;
- the Groq call is replaced by a fake that returns canned text and token counts.

The environment is set here, before the app is imported, because app.py reads
it at import time. It also loads the developer's .env file, but that never
overrides a variable that is already set, so DATABASE_URL below always wins
and a real database address in .env can not be reached from the tests.
"""
import os
import sys
import time
from datetime import datetime, timedelta, timezone

os.environ["DATABASE_URL"]   = "sqlite:///:memory:"
os.environ["JWT_SECRET_KEY"] = "test-secret-key-used-only-by-the-test-suite-0123456789"
os.environ["GROQ_API_KEY"]   = "not-a-real-key"
os.environ["ADMIN_EMAILS"]   = "boss@example.com, Second.Admin@Example.com"
os.environ.pop("RENDER", None)

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import groq          # noqa: E402
import httpx         # noqa: E402
import jwt           # noqa: E402
import pytest        # noqa: E402
from langchain_core.messages import AIMessage  # noqa: E402

import ai.chain as chain        # noqa: E402
import auth                     # noqa: E402
import rate_limiter             # noqa: E402
from app import create_app      # noqa: E402
from models import db, User     # noqa: E402
import routes.auth_routes as auth_routes        # noqa: E402
import routes.hint_routes as hint_routes        # noqa: E402
import routes.profile_routes as profile_routes  # noqa: E402


# ── App and database ──────────────────────────────────────────────────────────

@pytest.fixture()
def app():
    """A fresh app with its own empty in-memory database."""
    application = create_app()
    application.config["TESTING"] = True
    return application


@pytest.fixture()
def client(app):
    return app.test_client()


@pytest.fixture(autouse=True)
def _clean_shared_state(request, monkeypatch):
    """Reset the in-memory rate limiter and Groq capacity before every test."""
    rate_limiter._store.clear()
    chain._capacity.clear()
    # Most tests make many requests from one address, so the rate limiter is
    # bypassed unless a test asks for the real one.
    if not request.node.get_closest_marker("real_rate_limit"):
        for module in (auth_routes, hint_routes, profile_routes):
            monkeypatch.setattr(module, "check_rate_limit", lambda ip, limit, window: (False, 0))
    yield
    rate_limiter._store.clear()
    chain._capacity.clear()


# ── Fake AI ───────────────────────────────────────────────────────────────────

class FakeAI:
    """
    Stands in for Groq. Records every prompt it is sent.

    fail:   None            -> every call succeeds
            'rate'          -> every model answers "rate limited"
            'other'         -> every model raises a generic error
            'primary'       -> only the primary model fails; the fallback works
    tokens: (tokens_in, tokens_out) reported for each successful call
    """
    def __init__(self):
        self.fail    = None
        self.tokens  = (300, 200)
        self.prompts = []      # the user-message text of each call
        self.systems = []      # the system-message text of each call
        self.models  = []      # the model each successful call went to
        self.retry_after = "600"

    def _chain(self, prompt, llm):
        fake = self

        class _Chain:
            def invoke(self, inputs):
                model = getattr(llm, "model_name", "")
                if fake.fail == "rate":
                    request = httpx.Request("POST", "https://api.groq.com/openai/v1/chat/completions")
                    raise groq.RateLimitError(
                        "rate limited",
                        response=httpx.Response(429, request=request, headers={"retry-after": fake.retry_after}),
                        body=None,
                    )
                if fake.fail == "other" or (fake.fail == "primary" and model == chain.PRIMARY_MODEL):
                    raise RuntimeError("model unavailable")
                messages = prompt.format_messages(**inputs)
                fake.systems.append(messages[0].content)
                fake.prompts.append(messages[-1].content)
                fake.models.append(model)
                tokens_in, tokens_out = fake.tokens
                return AIMessage(
                    content=f"TEXT-{len(fake.prompts)}",
                    usage_metadata={"input_tokens": tokens_in, "output_tokens": tokens_out,
                                    "total_tokens": tokens_in + tokens_out},
                )
        return _Chain()


@pytest.fixture()
def ai(monkeypatch):
    fake = FakeAI()
    monkeypatch.setattr(chain, "_build_chain", fake._chain)
    return fake


# ── Users and tokens ──────────────────────────────────────────────────────────

@pytest.fixture()
def make_user(app):
    """Create a user directly in the database. Returns the username."""
    def _make(username, email=None, password_hash="not-a-real-hash", **fields):
        with app.app_context():
            db.session.add(User(username=username, email=email or f"{username}@example.com",
                                password=password_hash, **fields))
            db.session.commit()
        return username
    return _make


def make_token(username, issued_seconds_ago=0, expires_in_hours=24, secret=None, include_iat=True):
    """Build a login token by hand, to test old, expired or forged ones."""
    issued = datetime.now(timezone.utc) - timedelta(seconds=issued_seconds_ago)
    payload = {"username": username, "exp": issued + timedelta(hours=expires_in_hours)}
    if include_iat:
        payload["iat"] = issued
    return jwt.encode(payload, secret or auth.JWT_SECRET_KEY, algorithm="HS256")


def bearer(token):
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture()
def headers():
    """headers('alice') -> the Authorization header for a fresh token for alice."""
    return lambda username: bearer(auth.create_token(username))


@pytest.fixture()
def alice(make_user, headers):
    """A normal signed-in user. Returns her Authorization header."""
    make_user("alice")
    return headers("alice")


@pytest.fixture()
def boss(make_user, headers):
    """A signed-in admin (email is in ADMIN_EMAILS). Returns the header."""
    make_user("boss", email="boss@example.com")
    return headers("boss")


@pytest.fixture()
def ask(client):
    """ask(header, session_id, ...) -> POST /api/get_hint."""
    def _ask(header, session_id="s1", want=False, question="How do I reverse a list?", code="", **extra):
        body = {"question": question, "session_id": session_id,
                "want_direct_answer": want, "code_context": code, **extra}
        return client.post("/api/get_hint", headers=header, json=body)
    return _ask
