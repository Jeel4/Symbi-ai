# =============================================================================
# routes/profile_routes.py — Blueprint for /api/profile
# =============================================================================
import re
import logging
from flask import Blueprint, request, jsonify
from models import db, User, Hint, Session
import time
from auth import require_auth, hash_password, verify_password, create_token
from rate_limiter import check_rate_limit, get_client_ip, LOGIN_LIMIT, LOGIN_WINDOW

logger = logging.getLogger(__name__)
profile_bp = Blueprint('profile', __name__, url_prefix='/api')

# A profile picture is sent as a data URL holding a small PNG, JPEG or WebP.
# SVG is deliberately not allowed, because an SVG file can contain scripts.
AVATAR_PATTERN   = re.compile(r'^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$')
AVATAR_MAX_CHARS = 100_000   # about 75 KB of image; the frontend sends ~10 KB


@profile_bp.route('/profile', methods=['GET'])
@require_auth
def get_profile():
    """
    Returns the current user's profile data.
    Includes account info + summary stats for the profile page.
    """
    username = request.current_user
    user     = User.query.filter_by(username=username).first()

    if not user:
        return jsonify({'error': 'User not found'}), 404

    total_hints    = Hint.query.filter_by(username=username).count()
    total_sessions = Session.query.filter_by(username=username).count()

    return jsonify({
        **user.to_dict(),
        'total_hints':    total_hints,
        'total_sessions': total_sessions,
    })


@profile_bp.route('/profile', methods=['PATCH'])
@require_auth
def update_profile():
    """
    Updates bio and/or the profile picture (avatar_url).
    PATCH means partial update — only fields sent get changed.
    Send avatar_url as null or "" to remove the picture.
    """
    username = request.current_user
    user     = User.query.filter_by(username=username).first()
    data     = request.json or {}

    if not user:
        return jsonify({'error': 'User not found'}), 404

    if 'bio' in data:
        user.bio = str(data['bio'])[:300]
    if 'avatar_url' in data:
        avatar = data['avatar_url']
        if avatar in (None, ''):
            user.avatar_url = None
        elif not isinstance(avatar, str) or len(avatar) > AVATAR_MAX_CHARS:
            return jsonify({'error': 'Picture is too large'}), 400
        elif not AVATAR_PATTERN.match(avatar):
            return jsonify({'error': 'Picture must be a PNG, JPEG or WebP image'}), 400
        else:
            user.avatar_url = avatar

    db.session.commit()
    return jsonify({'success': True, 'message': 'Profile updated'})


@profile_bp.route('/profile', methods=['DELETE'])
@require_auth
def delete_account():
    """
    Permanently deletes the current user's account and everything linked
    to it: hints, sessions and ratings. The relationships on the User model
    cascade the delete, so removing the user removes the rest.

    The password is required, so a signed-in browser left unattended (or a
    copied login token) is not enough to delete an account.
    """
    username = request.current_user
    user     = User.query.filter_by(username=username).first()

    if not user:
        return jsonify({'error': 'User not found'}), 404

    # Same limit as login: this endpoint checks a password too.
    limited, wait = check_rate_limit(get_client_ip(), LOGIN_LIMIT, LOGIN_WINDOW)
    if limited:
        return jsonify({
            'error': f'Too many attempts. Try again in {wait} seconds.',
            'retry_after': wait
        }), 429

    # 403, not 401: the frontend treats 401 as "login expired" and signs out.
    password = (request.get_json(silent=True) or {}).get('password', '')
    if not password or not verify_password(password, user.password):
        return jsonify({'error': 'Password is incorrect'}), 403

    db.session.delete(user)
    db.session.commit()
    logger.info(f"Account deleted: {username}")
    return jsonify({'success': True, 'message': 'Account deleted'})


@profile_bp.route('/profile/change-password', methods=['POST'])
@require_auth
def change_password():
    """
    Changes user password after verifying the current one.
    Security: user must know their current password to set a new one.
    """
    username     = request.current_user
    user         = User.query.filter_by(username=username).first()
    data         = request.json or {}
    current_pass = data.get('current_password', '')
    new_pass     = data.get('new_password', '')

    if not verify_password(current_pass, user.password):
        return jsonify({'error': 'Current password is incorrect'}), 401
    if len(new_pass) < 8:
        return jsonify({'error': 'New password must be at least 8 characters'}), 400

    user.password = hash_password(new_pass)
    # Refuse every token issued before now, which signs out other devices.
    user.auth_valid_from = time.time()
    db.session.commit()
    logger.info(f"Password changed for {username}")
    # This device gets a fresh token, so it stays signed in.
    return jsonify({
        'success': True,
        'message': 'Password updated successfully',
        'token':   create_token(username),
    })