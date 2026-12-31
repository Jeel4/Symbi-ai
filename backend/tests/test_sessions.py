"""Session history: listing past sessions and reopening one."""
from models import db, Session


def test_history_is_empty_for_a_new_user(client, alice):
    assert client.get("/api/sessions", headers=alice).json == {"sessions": []}


def test_history_lists_sessions_newest_first(client, app, alice, ai, ask):
    ask(alice, "older", question="First question")
    ask(alice, "newer", question="Second question")
    with app.app_context():
        Session.query.filter_by(session_id="older").first().started_at -= 100
        db.session.commit()
    sessions = client.get("/api/sessions", headers=alice).json["sessions"]
    assert [s["session_id"] for s in sessions] == ["newer", "older"]
    assert sessions[0]["question"] == "Second question"
    assert sessions[0]["total_hints"] == 1 and sessions[0]["got_direct_answer"] is False
    assert sessions[0]["tokens_used"] == 500


def test_long_questions_are_shortened_in_the_list(client, alice, ai, ask):
    ask(alice, question="q" * 200)
    title = client.get("/api/sessions", headers=alice).json["sessions"][0]["question"]
    assert len(title) == 81 and title.endswith("…")


def test_history_only_shows_your_own_sessions(client, make_user, headers, alice, ai, ask):
    ask(alice, "alices")
    make_user("bob")
    assert client.get("/api/sessions", headers=headers("bob")).json["sessions"] == []


def test_reopening_a_session_returns_everything(client, alice, ai, ask):
    for _ in range(3):
        ask(alice, "s1", question="How do I sort?", code="print(1)")
    ask(alice, "s1", want=True, question="How do I sort?", code="print(1)")
    first_hint = client.get("/api/sessions/s1", headers=alice).json["hints"][0]["hint_id"]
    client.post("/api/rate_hint", headers=alice, json={"hint_id": first_hint, "rating": 1})

    s = client.get("/api/sessions/s1", headers=alice).json
    assert s["question"] == "How do I sort?" and s["code_context"] == "print(1)"
    assert [(h["hint_number"], h["text"]) for h in s["hints"]] == [(1, "TEXT-1"), (2, "TEXT-2"), (3, "TEXT-3")]
    assert s["hints"][0]["rating"] == 1 and s["hints"][1]["rating"] is None
    assert s["direct_answer"]["text"] == "TEXT-4" and s["direct_answer"]["hint_number"] == 4
    assert s["tokens_used"] == 2000


def test_a_session_without_an_answer_has_none(client, alice, ai, ask):
    ask(alice, "s1")
    s = client.get("/api/sessions/s1", headers=alice).json
    assert s["direct_answer"] is None and len(s["hints"]) == 1 and s["code_context"] == ""


def test_you_cannot_open_someone_elses_session(client, make_user, headers, alice, ai, ask):
    ask(alice, "private")
    make_user("bob")
    assert client.get("/api/sessions/private", headers=headers("bob")).status_code == 404


def test_an_unknown_session_is_not_found(client, alice):
    assert client.get("/api/sessions/nope", headers=alice).status_code == 404
