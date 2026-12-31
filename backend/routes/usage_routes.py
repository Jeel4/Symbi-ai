# =============================================================================
# routes/usage_routes.py — Blueprint for /api/usage and /api/admin
# =============================================================================
# /api/usage         — what the signed-in user has used and has left
# /api/usage/request — ask the admins for more sessions
# /api/admin/...     — admins see requests and usage, and grant sessions
import time
import logging
from functools import wraps
from flask import Blueprint, jsonify, request
from sqlalchemy import func
from models import db, User, Hint, Session, AccessRequest
from auth import require_auth
from ai.chain import groq_capacity
import usage

logger = logging.getLogger(__name__)
usage_bp = Blueprint('usage', __name__, url_prefix='/api')

RECENT_SESSIONS = 5


def require_admin(f):
    """Decorator: the signed-in user's email must be listed in ADMIN_EMAILS."""
    @wraps(f)
    @require_auth
    def decorated(*args, **kwargs):
        user = User.query.filter_by(username=request.current_user).first()
        if not usage.is_admin(user):
            return jsonify({'error': 'Admins only'}), 403
        return f(*args, **kwargs)
    return decorated


def _request_dict(r: AccessRequest) -> dict:
    return {
        'id': r.id, 'username': r.username, 'message': r.message, 'status': r.status,
        'created_at': r.created_at, 'resolved_at': r.resolved_at,
        'resolved_by': r.resolved_by, 'granted_sessions': r.granted_sessions,
    }


@usage_bp.route('/usage', methods=['GET'])
@require_auth
def get_usage():
    username = request.current_user
    user     = User.query.filter_by(username=username).first()
    if not user:
        return jsonify({'error': 'User not found'}), 404

    recent = Session.query.filter_by(username=username)\
                    .order_by(Session.started_at.desc()).limit(RECENT_SESSIONS).all()
    pending = usage.open_request(username)

    return jsonify({
        **usage.allowance(user),
        'recent_sessions': [{
            'session_id':  s.session_id,
            'question':    s.question[:80] + '…' if len(s.question) > 80 else s.question,
            'started_at':  s.started_at,
            'source':      s.source or 'free',
            'tokens_used': usage.session_tokens(username, s.session_id),
        } for s in recent],
        'open_request': _request_dict(pending) if pending else None,
        'capacity':     groq_capacity(),
        'is_admin':     usage.is_admin(user),
    })


@usage_bp.route('/usage/badge', methods=['GET'])
@require_auth
def usage_badge():
    """
    The number shown next to the Usage link in the sidebar. For admins it is
    how many requests are waiting; for everyone else it is always 0. Kept
    separate from /api/usage because the sidebar asks for it on every page.
    """
    user = User.query.filter_by(username=request.current_user).first()
    if not usage.is_admin(user):
        return jsonify({'is_admin': False, 'pending_requests': 0})
    pending = AccessRequest.query.filter_by(status='open').count()
    return jsonify({'is_admin': True, 'pending_requests': pending})


@usage_bp.route('/usage/request', methods=['POST'])
@require_auth
def request_more():
    """Ask the admins for more sessions. One open request per user at a time."""
    username = request.current_user
    user     = User.query.filter_by(username=username).first()
    if not user:
        return jsonify({'error': 'User not found'}), 404
    if usage.open_request(username):
        return jsonify({'error': 'You already have a request waiting for an admin.'}), 409

    message = str((request.get_json(silent=True) or {}).get('message', '')).strip()
    if not message:
        return jsonify({'error': 'Tell the admins why you need more sessions.'}), 400

    req = AccessRequest(username=username, message=message[:usage.REQUEST_MAX_CHARS])
    db.session.add(req)
    db.session.commit()
    logger.info(f"Access request #{req.id} from {username}")
    return jsonify({'success': True, 'request': _request_dict(req)}), 201


# ── Admin ─────────────────────────────────────────────────────────────────────

@usage_bp.route('/admin/overview', methods=['GET'])
@require_admin
def admin_overview():
    """Open requests, and every user's usage."""
    now = time.time()

    totals = {u: (int(n or 0), int(t or 0)) for u, n, t in db.session.query(
        Hint.username,
        func.count(func.distinct(Hint.session_id)),
        func.coalesce(func.sum(Hint.tokens_in), 0) + func.coalesce(func.sum(Hint.tokens_out), 0),
    ).group_by(Hint.username).all()}

    users = User.query.order_by(User.created_at.desc()).limit(200).all()
    by_name = {u.username: u for u in users}

    def user_row(u: User) -> dict:
        a = usage.allowance(u, now)
        sessions, tokens = totals.get(u.username, (0, 0))
        return {
            'username': u.username, 'email': u.email,
            'total_sessions': sessions, 'total_tokens': tokens,
            'free_used': a['free_used'], 'free_left': a['free_left'],
            'extra_sessions': a['extra_sessions'],
        }

    open_requests = AccessRequest.query.filter_by(status='open')\
                                 .order_by(AccessRequest.created_at).all()

    return jsonify({
        'requests': [{**_request_dict(r),
                      'email': by_name[r.username].email if r.username in by_name else None}
                     for r in open_requests],
        'users':    [user_row(u) for u in users],
        'max_grant': usage.MAX_GRANT,
        'capacity':  groq_capacity(),
    })


@usage_bp.route('/admin/grant', methods=['POST'])
@require_admin
def admin_grant():
    """Give a user extra sessions. Optionally closes the request that asked for them."""
    data     = request.get_json(silent=True) or {}
    username = str(data.get('username', '')).strip()
    sessions = data.get('sessions')
    req_id   = data.get('request_id')

    if not isinstance(sessions, int) or isinstance(sessions, bool) or not (1 <= sessions <= usage.MAX_GRANT):
        return jsonify({'error': f'sessions must be a whole number from 1 to {usage.MAX_GRANT}'}), 400

    user = User.query.filter_by(username=username).first()
    if not user:
        return jsonify({'error': f'No user named "{username}"'}), 404

    user.extra_sessions = (user.extra_sessions or 0) + sessions

    if req_id is not None:
        req = AccessRequest.query.filter_by(id=req_id, username=username, status='open').first()
        if req:
            req.status, req.resolved_at = 'granted', time.time()
            req.resolved_by, req.granted_sessions = request.current_user, sessions

    db.session.commit()
    logger.info(f"{request.current_user} granted {sessions} session(s) to {username}")
    return jsonify({'success': True, 'username': username, 'extra_sessions': user.extra_sessions})


@usage_bp.route('/admin/requests/<int:req_id>/dismiss', methods=['POST'])
@require_admin
def admin_dismiss(req_id):
    req = AccessRequest.query.filter_by(id=req_id, status='open').first()
    if not req:
        return jsonify({'error': 'Request not found or already handled'}), 404
    req.status, req.resolved_at, req.resolved_by = 'dismissed', time.time(), request.current_user
    db.session.commit()
    return jsonify({'success': True})
