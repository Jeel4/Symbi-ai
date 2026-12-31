# =============================================================================
# usage.py — Free-tier limits: sessions per time window and tokens per session
# =============================================================================
#
# THE RULES
# - Each user gets FREE_SESSIONS free sessions in any FREE_WINDOW_HOURS-hour window.
#   A session is one question with its hints and answer.
# - An admin can grant extra sessions, which are used once the free ones run out.
# - Each session may use up to SESSION_TOKEN_CAP tokens, counting what is sent
#   and what comes back. The request that crosses the cap is allowed to finish;
#   the next one in that session is refused.
# - A new session is only started while the AI provider (Groq) has enough of
#   its own allowance left to finish one. See ai/chain.py: groq_capacity().
#
# Admins are the accounts whose email is listed in the ADMIN_EMAILS setting
# (comma-separated). There is no admin flag in the database.

import os
import time
from sqlalchemy import func
from models import db, User, Hint, Session, AccessRequest

FREE_SESSIONS         = 2
FREE_WINDOW_HOURS     = 4      # a used free session comes back this long after it started
FREE_WINDOW_SECONDS   = FREE_WINDOW_HOURS * 60 * 60
SESSION_TOKEN_CAP     = 4000
CODE_MAX_CHARS        = 2000   # pasted code is re-sent with every hint, so keep it small
REQUESTS_PER_SESSION  = 4      # three hints and the full answer
MAX_GRANT             = 50     # most sessions an admin can grant in one go
REQUEST_MAX_CHARS     = 500


def admin_emails() -> set[str]:
    raw = os.environ.get('ADMIN_EMAILS', '')
    return {e.strip().lower() for e in raw.split(',') if e.strip()}


def is_admin(user: User | None) -> bool:
    return bool(user and user.email and user.email.lower() in admin_emails())


def session_tokens(username: str, session_id: str) -> int:
    """Tokens used so far by one session."""
    total = db.session.query(
        func.coalesce(func.sum(Hint.tokens_in), 0) + func.coalesce(func.sum(Hint.tokens_out), 0)
    ).filter(Hint.username == username, Hint.session_id == session_id).scalar()
    return int(total or 0)


def free_sessions_in_window(username: str, now: float | None = None) -> list[Session]:
    """The user's free sessions started inside the current window, oldest first."""
    now = now or time.time()
    return Session.query.filter(
        Session.username == username,
        Session.started_at > now - FREE_WINDOW_SECONDS,
        (Session.source == 'free') | (Session.source.is_(None)),
    ).order_by(Session.started_at).all()


def allowance(user: User, now: float | None = None) -> dict:
    """Where the user stands: free sessions used, extra sessions, and when the next free one returns."""
    now  = now or time.time()
    used = free_sessions_in_window(user.username, now)
    free_left = max(0, FREE_SESSIONS - len(used))
    extra     = max(0, user.extra_sessions or 0)

    next_free_in = 0
    if free_left == 0 and used:
        # The oldest free session leaves the window first.
        oldest = used[len(used) - FREE_SESSIONS]
        next_free_in = max(0, int(oldest.started_at + FREE_WINDOW_SECONDS - now) + 1)

    return {
        'free_sessions':         FREE_SESSIONS,
        'free_window_hours':     FREE_WINDOW_HOURS,
        'free_used':             min(len(used), FREE_SESSIONS),
        'free_left':             free_left,
        'extra_sessions':        extra,
        'sessions_left':         free_left + extra,
        'next_free_in_seconds':  next_free_in,
        'session_token_cap':     SESSION_TOKEN_CAP,
        'code_max_chars':        CODE_MAX_CHARS,
    }


def open_request(username: str) -> AccessRequest | None:
    return AccessRequest.query.filter_by(username=username, status='open')\
                        .order_by(AccessRequest.created_at.desc()).first()
