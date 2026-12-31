# =============================================================================
# routes/session_routes.py — Blueprint for /api/sessions (session history)
# =============================================================================
# A session is one question and the hints given for it. These routes let the
# frontend list a user's past sessions and reopen one, like a chat history.
import logging
from flask import Blueprint, jsonify, request
from sqlalchemy import func
from models import db, Hint, Session, HintRating
from auth import require_auth

logger = logging.getLogger(__name__)
session_bp = Blueprint('sessions', __name__, url_prefix='/api')

MAX_HINTS        = 3    # hint_number above this is the full answer
HISTORY_LIMIT    = 50   # most recent sessions returned by the list
TITLE_MAX_CHARS  = 80


def session_token_totals(username: str, session_ids: list[str]) -> dict[str, int]:
    """Total tokens used per session, for the given sessions of one user."""
    if not session_ids:
        return {}
    rows = db.session.query(
        Hint.session_id,
        func.coalesce(func.sum(Hint.tokens_in), 0) + func.coalesce(func.sum(Hint.tokens_out), 0),
    ).filter(Hint.username == username, Hint.session_id.in_(session_ids))\
     .group_by(Hint.session_id).all()
    return {sid: int(total or 0) for sid, total in rows}


@session_bp.route('/sessions', methods=['GET'])
@require_auth
def list_sessions():
    """The current user's sessions, newest first."""
    username = request.current_user
    sessions = Session.query.filter_by(username=username)\
                      .order_by(Session.started_at.desc()).limit(HISTORY_LIMIT).all()
    tokens = session_token_totals(username, [s.session_id for s in sessions])

    return jsonify({'sessions': [{
        'session_id':        s.session_id,
        'question':          s.question[:TITLE_MAX_CHARS] + '…' if len(s.question) > TITLE_MAX_CHARS else s.question,
        'total_hints':       s.total_hints or 0,
        'got_direct_answer': bool(s.got_direct_answer),
        'started_at':        s.started_at,
        'tokens_used':       tokens.get(s.session_id, 0),
    } for s in sessions]})


@session_bp.route('/sessions/<session_id>', methods=['GET'])
@require_auth
def get_session(session_id):
    """One session in full: the question, the code, every hint and the answer."""
    username = request.current_user
    # Filter by username too, so nobody can open another user's session.
    session = Session.query.filter_by(session_id=session_id, username=username).first()
    if not session:
        return jsonify({'error': 'Session not found'}), 404

    rows = Hint.query.filter_by(session_id=session_id, username=username)\
                     .order_by(Hint.id).all()

    ratings = {}
    if rows:
        ratings = {r.hint_id: r.rating for r in HintRating.query.filter(
            HintRating.username == username,
            HintRating.hint_id.in_([h.id for h in rows]),
        ).all()}

    def as_dict(h):
        return {'hint_id': h.id, 'hint_number': h.hint_number,
                'text': h.hint_text, 'rating': ratings.get(h.id)}

    hints   = [as_dict(h) for h in rows if h.hint_number <= MAX_HINTS]
    answers = [as_dict(h) for h in rows if h.hint_number > MAX_HINTS]
    tokens  = sum((h.tokens_in or 0) + (h.tokens_out or 0) for h in rows)

    return jsonify({
        'session_id':    session.session_id,
        'question':      session.question,
        'code_context':  next((h.code_context for h in rows if h.code_context), '') or '',
        'hints':         hints,
        'direct_answer': answers[-1] if answers else None,
        'started_at':    session.started_at,
        'tokens_used':   tokens,
    })
