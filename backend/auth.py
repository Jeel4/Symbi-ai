# =============================================================================
# auth.py — JWT helpers + require_auth decorator
# Shared across all blueprints
# =============================================================================
import os
import secrets
import jwt
from functools import wraps
from datetime import datetime, timezone, timedelta
from flask import request, jsonify
import bcrypt
import logging

logger = logging.getLogger(__name__)

JWT_SECRET_KEY = os.environ.get("JWT_SECRET_KEY")

if not JWT_SECRET_KEY:
    # A secret that is written in the source code lets anyone forge a login
    # token for any user, so there is no built-in fallback value.
    if os.environ.get("RENDER"):
        # Deployed on Render (it sets RENDER on its services): refuse to start.
        raise RuntimeError(
            "JWT_SECRET_KEY is not set. Set it in the Render dashboard to a "
            "long random string."
        )
    # Local development: use a random secret for this run only. Logins stop
    # working when the server restarts; set JWT_SECRET_KEY in .env to keep them.
    JWT_SECRET_KEY = secrets.token_hex(32)
    logger.warning("JWT_SECRET_KEY is not set; using a temporary random secret for this run.")


def hash_password(plain: str) -> str:
    return bcrypt.hashpw(plain.encode(), bcrypt.gensalt(rounds=12)).decode()


def verify_password(plain: str, stored: str) -> bool:
    return bcrypt.checkpw(plain.encode(), stored.encode())


def create_token(username: str) -> str:
    payload = {
        'username': username,
        'iat': datetime.now(timezone.utc),
        'exp': datetime.now(timezone.utc) + timedelta(hours=24),
    }
    return jwt.encode(payload, JWT_SECRET_KEY, algorithm='HS256')


def verify_token(token: str) -> dict | None:
    try:
        return jwt.decode(token, JWT_SECRET_KEY, algorithms=['HS256'])
    except jwt.ExpiredSignatureError:
        logger.warning("Expired JWT rejected")
        return None
    except jwt.InvalidTokenError:
        logger.warning("Invalid JWT rejected")
        return None


def token_is_current(user, payload: dict) -> bool:
    """
    A genuine, unexpired token can still be out of date. It is refused if it
    was issued before the account's "valid from" moment, which is:
      - when the account was created, so a token from a deleted account does
        not work on a new account that reuses the username;
      - when the password was last changed, so changing it signs out every
        other device.
    Token times are whole seconds, so the comparison is made in whole seconds.
    """
    valid_from = user.auth_valid_from if user.auth_valid_from is not None else user.created_at
    issued_at  = payload.get('iat')
    if issued_at is None:
        return False
    return int(issued_at) >= int(valid_from or 0)


def require_auth(f):
    """
    Decorator: verifies the Bearer JWT on every protected route, and that the
    account it names still exists and has not invalidated the token since.
    Sets request.current_user (the username) and request.user (the User row).
    """
    @wraps(f)
    def decorated(*args, **kwargs):
        from models import User   # imported here to avoid a circular import

        auth_header = request.headers.get('Authorization', '')
        parts = auth_header.split(' ', 1)
        if len(parts) != 2 or parts[0].lower() != 'bearer':
            return jsonify({'error': 'Authorization header missing or malformed'}), 401
        payload = verify_token(parts[1])
        if payload is None:
            return jsonify({'error': 'Token expired or invalid. Please log in again.'}), 401

        user = User.query.filter_by(username=payload.get('username')).first()
        if user is None or not token_is_current(user, payload):
            # The account was deleted, or the token predates the account or
            # its last password change. Same answer as an expired token.
            logger.warning("Out-of-date JWT rejected")
            return jsonify({'error': 'Token expired or invalid. Please log in again.'}), 401

        request.current_user = user.username
        request.user         = user
        return f(*args, **kwargs)
    return decorated