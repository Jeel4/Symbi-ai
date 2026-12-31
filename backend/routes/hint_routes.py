# =============================================================================
# routes/hint_routes.py — Blueprint for /api/get_hint and /api/rate_hint
# =============================================================================
import time
import logging
from flask import Blueprint, request, jsonify, session
from models import db, User, Hint, Session, HintRating
from auth import require_auth
from rate_limiter import check_rate_limit, get_client_ip, HINT_LIMIT, HINT_WINDOW
from ai.chain import run_hint_graph, groq_capacity
import usage

logger = logging.getLogger(__name__)

hint_bp = Blueprint('hints', __name__, url_prefix='/api')

MAX_HINTS          = 3              # hints per session before the full answer
ANSWER_HINT_NUMBER = MAX_HINTS + 1  # hint_number stored for a full answer


@hint_bp.route('/get_hint', methods=['POST'])
@require_auth
def get_hint():
    ip = get_client_ip()
    limited, wait = check_rate_limit(ip, HINT_LIMIT, HINT_WINDOW)
    if limited:
        return jsonify({
            'error': f'Rate limit exceeded. Try again in {wait} seconds.',
            'retry_after': wait
        }), 429

    data               = request.json or {}
    question           = data.get('question', '').strip()[:2000]
    code               = data.get('code_context', '').strip()[:usage.CODE_MAX_CHARS]
    want_direct_answer = bool(data.get('want_direct_answer', False))
    session_id         = data.get('session_id') or \
                         f"{request.current_user}_{int(time.time())}"
    username           = request.current_user

    if not question:
        return jsonify({'error': 'Question is required'}), 400

    # ── Free-tier limits (see usage.py) ───────────────────────────────────────
    user = User.query.filter_by(username=username).first()
    if not user:
        return jsonify({'error': 'User not found'}), 404

    existing_session = Session.query.filter_by(session_id=session_id, username=username).first()
    session_source   = None   # set when this request starts a new session

    # Session ids are made up by the browser. If this one already belongs to
    # another user, refuse it: creating it again would fail, and using it
    # would mix two people's hints.
    if not existing_session and Session.query.filter_by(session_id=session_id).first():
        return jsonify({
            'error': 'This session cannot be used. Start a new question to continue.',
            'code':  'session_conflict',
        }), 409

    if existing_session:
        # The request that crosses the cap was allowed to finish; this one is not.
        if usage.session_tokens(username, session_id) >= usage.SESSION_TOKEN_CAP:
            return jsonify({
                'error': f'This session has used its {usage.SESSION_TOKEN_CAP:,} tokens. '
                         'Start a new question to continue.',
                'code':  'session_token_cap',
            }), 403
    else:
        allowance = usage.allowance(user)
        if allowance['sessions_left'] <= 0:
            return jsonify({
                'error': 'You have used your free sessions for now. '
                         'Open the Usage page to see when the next one is ready or to request more.',
                'code':  'session_limit',
                'next_free_in_seconds': allowance['next_free_in_seconds'],
            }), 403
        # Do not start a session the AI provider could not finish.
        capacity = groq_capacity()
        if capacity.get('known') and capacity['requests_left'] < usage.REQUESTS_PER_SESSION:
            return jsonify({
                'error': 'The free AI allowance is nearly used up for now, so new sessions '
                         'are paused. Please try again later.',
                'code':  'capacity',
            }), 503
        session_source = 'free' if allowance['free_left'] > 0 else 'granted'

    # The hints already given in this session. The server works out the hint
    # number from these rather than trusting the number the client sends.
    earlier_hints = Hint.query.filter(
        Hint.session_id == session_id,
        Hint.username == username,
        Hint.hint_number <= MAX_HINTS,
    ).order_by(Hint.id).all()

    if want_direct_answer:
        if len(earlier_hints) < MAX_HINTS:
            return jsonify({
                'error': f'The full answer unlocks after {MAX_HINTS} hints.'
            }), 403
        hint_number = ANSWER_HINT_NUMBER
    else:
        if len(earlier_hints) >= MAX_HINTS:
            return jsonify({
                'error': f'All {MAX_HINTS} hints used. You can now ask for the full answer.',
                'show_direct_answer_option': True,
            }), 409
        hint_number = len(earlier_hints) + 1

    # Run LangGraph hint state machine
    result = run_hint_graph(
        question=question,
        code=code,
        hint_number=hint_number,
        want_direct_answer=want_direct_answer,
        previous_hints=[h.hint_text for h in earlier_hints],
    )

    hint_text, response_time_ms = result.text, result.response_time_ms

    if not hint_text:
        if result.rate_limited:
            minutes = max(1, round(result.retry_after / 60)) if result.retry_after else None
            wait    = f' Try again in about {minutes} minute{"s" if minutes != 1 else ""}.' if minutes else ' Please try again later.'
            return jsonify({
                'error': 'The free AI allowance is used up for now.' + wait,
                'code':  'capacity',
                'retry_after': result.retry_after,
            }), 503
        return jsonify({'error': 'AI service unavailable. Please try again.'}), 503

    # ORM: save hint
    hint = Hint(
        session_id=session_id,
        username=username,
        question=question,
        hint_number=hint_number,
        hint_text=hint_text,
        code_context=code,
        response_time_ms=response_time_ms,
        tokens_in=result.tokens_in,
        tokens_out=result.tokens_out,
    )
    db.session.add(hint)

    # ORM: upsert session
    session = existing_session
    if not session:
        session = Session(
            session_id=session_id,
            username=username,
            question=question,
            source=session_source or 'free',
        )
        db.session.add(session)
        # A session paid for with an extra session uses one up. This happens
        # only now, after the AI replied, so a failed request costs nothing.
        if session_source == 'granted':
            user.extra_sessions = max(0, (user.extra_sessions or 0) - 1)

    session.total_hints        = (session.total_hints or 0) + 1
    session.ended_at           = time.time()
    session.got_direct_answer  = 1 if want_direct_answer else (session.got_direct_answer or 0)
    session.outcome            = 'requested_answer' if want_direct_answer else 'in_progress'

    db.session.commit()

    logger.info(f"Hint #{hint_number} for '{username}' in {response_time_ms}ms")

    return jsonify({
        'hint':                     hint_text,
        'hint_id':                  hint.id,
        'session_id':               session_id,
        'response_time_ms':         response_time_ms,
        'tokens_used':              result.tokens_total,
        'session_tokens':           usage.session_tokens(username, session_id),
        'session_token_cap':        usage.SESSION_TOKEN_CAP,
        'show_direct_answer_option': hint_number >= MAX_HINTS and not want_direct_answer,
    })


@hint_bp.route('/rate_hint', methods=['POST'])
@require_auth
def rate_hint():
    data    = request.json or {}
    hint_id = data.get('hint_id')
    rating  = data.get('rating')
    username = request.current_user

    if not isinstance(hint_id, int) or hint_id < 1:
        return jsonify({'error': 'hint_id must be a positive integer'}), 400
    if rating not in (0, 1):
        return jsonify({'error': 'rating must be 0 or 1'}), 400

    # ORM: verify ownership
    hint = Hint.query.filter_by(id=hint_id, username=username).first()
    if not hint:
        return jsonify({'error': 'Hint not found or access denied'}), 404

    # Upsert rating (one rating per user per hint)
    existing = HintRating.query.filter_by(hint_id=hint_id, username=username).first()
    if existing:
        existing.rating = rating
    else:
        db.session.add(HintRating(hint_id=hint_id, username=username, rating=rating))

    db.session.commit()
    return jsonify({'success': True})