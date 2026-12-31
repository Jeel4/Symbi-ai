"""The hint flow: progressive hints, the three-hint rule, failures and ratings."""
import pytest

import ai.chain as chain
from models import db, Hint, Session, HintRating


def test_a_question_is_required(client, alice, ai):
    assert client.post("/api/get_hint", headers=alice, json={"question": "   "}).status_code == 400
    assert ai.prompts == []


def test_first_hint_is_saved_and_returned(client, app, alice, ai, ask):
    r = ask(alice)
    assert r.status_code == 200
    assert r.json["hint"] == "TEXT-1"
    assert r.json["session_id"] == "s1"
    assert r.json["show_direct_answer_option"] is False
    with app.app_context():
        hint = Hint.query.one()
        assert (hint.username, hint.hint_number, hint.hint_text) == ("alice", 1, "TEXT-1")
        assert Session.query.one().total_hints == 1


def test_a_session_id_is_made_up_when_none_is_sent(client, alice, ai):
    r = client.post("/api/get_hint", headers=alice, json={"question": "q?"})
    assert r.status_code == 200 and r.json["session_id"].startswith("alice_")


def test_later_hints_are_given_the_earlier_ones(alice, ai, ask):
    ask(alice); ask(alice); ask(alice)
    assert "Previous" not in ai.prompts[0]
    assert "Hint 1: TEXT-1" in ai.prompts[1] and "Provide Hint 2" in ai.prompts[1]
    assert "Hint 1: TEXT-1" in ai.prompts[2] and "Hint 2: TEXT-2" in ai.prompts[2] and "Provide Hint 3" in ai.prompts[2]


def test_the_hint_number_comes_from_the_server_not_the_client(app, alice, ai, ask):
    ask(alice, hint_number=3)
    ask(alice, hint_number=1)
    with app.app_context():
        assert [h.hint_number for h in Hint.query.order_by(Hint.id)] == [1, 2]
    assert "Provide Hint 2" in ai.prompts[1]


def test_the_full_answer_is_locked_until_three_hints(alice, ai, ask):
    assert ask(alice, want=True).status_code == 403
    ask(alice); ask(alice)
    assert ask(alice, want=True).status_code == 403
    r = ask(alice)
    assert r.json["show_direct_answer_option"] is True
    answer = ask(alice, want=True)
    assert answer.status_code == 200
    assert "complete solution" in ai.prompts[-1]


def test_a_fourth_hint_is_refused(alice, ai, ask):
    for _ in range(3):
        assert ask(alice).status_code == 200
    r = ask(alice)
    assert r.status_code == 409
    assert r.json["show_direct_answer_option"] is True


def test_the_full_answer_is_stored_as_hint_number_four(app, alice, ai, ask):
    for _ in range(3):
        ask(alice)
    ask(alice, want=True)
    with app.app_context():
        assert [h.hint_number for h in Hint.query.order_by(Hint.id)] == [1, 2, 3, 4]
        session = Session.query.one()
        assert session.got_direct_answer == 1 and session.outcome == "requested_answer"


def test_sessions_are_separate(alice, ai, ask):
    ask(alice, "s1"); ask(alice, "s1")
    ask(alice, "s2")
    assert "Provide Hint 1" in ai.prompts[-1]


def test_another_user_reusing_a_session_id_sees_none_of_it(app, make_user, headers, alice, ai, ask):
    for _ in range(3):
        ask(alice, "shared")
    make_user("bob")
    bob = headers("bob")
    calls_before = len(ai.prompts)
    for want in (False, True):
        r = ask(bob, "shared", want=want)
        assert r.status_code == 409 and r.json["code"] == "session_conflict"
    assert len(ai.prompts) == calls_before, "the AI must not be called with another user's session"
    with app.app_context():
        assert Hint.query.filter_by(username="bob").count() == 0
        assert Session.query.filter_by(session_id="shared").one().username == "alice"
    assert ask(bob, "bobs-own").status_code == 200


def test_long_input_is_cut_down(app, alice, ai, ask):
    ask(alice, question="q" * 5000, code="c" * 5000)
    with app.app_context():
        hint = Hint.query.one()
        assert len(hint.question) == 2000 and len(hint.code_context) == 2000


# ── Failures ──────────────────────────────────────────────────────────────────

def test_a_failed_ai_call_saves_nothing(app, alice, ai, ask):
    ai.fail = "other"
    r = ask(alice)
    assert r.status_code == 503
    with app.app_context():
        assert Hint.query.count() == 0 and Session.query.count() == 0


def test_groq_being_out_of_allowance_gives_a_clear_message(alice, ai, ask):
    ai.fail = "rate"
    r = ask(alice)
    assert r.status_code == 503
    assert r.json["code"] == "capacity"
    assert "10 minutes" in r.json["error"]
    assert r.json["retry_after"] == 600


def test_the_fallback_model_is_used_when_the_primary_fails(alice, ai, ask):
    ai.fail = "primary"
    r = ask(alice)
    assert r.status_code == 200
    assert ai.models == [chain.FALLBACK_MODEL]


def test_a_failure_does_not_break_the_next_attempt(app, alice, ai, ask):
    ask(alice)
    ai.fail = "other"
    assert ask(alice).status_code == 503
    ai.fail = None
    assert ask(alice).status_code == 200
    with app.app_context():
        assert [h.hint_number for h in Hint.query.order_by(Hint.id)] == [1, 2]


# ── Tokens ────────────────────────────────────────────────────────────────────

def test_token_usage_is_recorded(app, alice, ai, ask):
    ai.tokens = (310, 120)
    r = ask(alice)
    assert r.json["tokens_used"] == 430
    assert r.json["session_tokens"] == 430
    assert r.json["session_token_cap"] == 4000
    with app.app_context():
        hint = Hint.query.one()
        assert (hint.tokens_in, hint.tokens_out) == (310, 120)
    assert ask(alice).json["session_tokens"] == 860


# ── Prompts ───────────────────────────────────────────────────────────────────

def test_each_level_uses_its_own_instructions(alice, ai, ask):
    for _ in range(3):
        ask(alice)
    ask(alice, want=True)
    first, second, third, answer = ai.systems
    assert "FIRST hint" in first and "DO NOT provide the answer" in first
    assert "SECOND hint" in second
    assert "SIMILAR BUT DIFFERENT" in third and "NEVER write code that solves" in third
    assert "complete solution" in answer


def test_answers_get_a_larger_token_limit_than_hints():
    assert chain.ANSWER_MAX_TOKENS > chain.HINT_MAX_TOKENS


# ── Ratings ───────────────────────────────────────────────────────────────────

def test_rating_a_hint(client, app, alice, ai, ask):
    hint_id = ask(alice).json["hint_id"]
    assert client.post("/api/rate_hint", headers=alice, json={"hint_id": hint_id, "rating": 1}).status_code == 200
    assert client.post("/api/rate_hint", headers=alice, json={"hint_id": hint_id, "rating": 0}).status_code == 200
    with app.app_context():
        assert [r.rating for r in HintRating.query.all()] == [0], "rating again replaces the old rating"


@pytest.mark.parametrize("body", [
    {"hint_id": 1, "rating": 2},
    {"hint_id": 1, "rating": "1"},
    {"hint_id": 0, "rating": 1},
    {"hint_id": "1", "rating": 1},
    {"rating": 1},
    {},
])
def test_rating_rejects_bad_input(client, alice, ai, ask, body):
    ask(alice)
    assert client.post("/api/rate_hint", headers=alice, json=body).status_code == 400


def test_you_can_only_rate_your_own_hints(client, make_user, headers, alice, ai, ask):
    hint_id = ask(alice).json["hint_id"]
    make_user("bob")
    assert client.post("/api/rate_hint", headers=headers("bob"), json={"hint_id": hint_id, "rating": 1}).status_code == 404


@pytest.mark.real_rate_limit
def test_asking_many_hints_does_not_block_signing_in(client, alice, ai):
    for i in range(12):
        client.post("/api/get_hint", headers=alice, json={"question": "q", "session_id": f"s{i}"})
    assert client.post("/login", json={"email": "nobody@example.com", "password": "x"}).status_code == 401


@pytest.mark.real_rate_limit
def test_hints_are_rate_limited_to_ten_a_minute(client, alice, ai):
    for i in range(10):
        r = client.post("/api/get_hint", headers=alice, json={"question": "q", "session_id": f"s{i}"})
        assert r.status_code != 429
    r = client.post("/api/get_hint", headers=alice, json={"question": "q", "session_id": "s-last"})
    assert r.status_code == 429 and r.json["retry_after"] > 0
