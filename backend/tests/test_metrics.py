"""The personal analytics dashboard."""


def test_metrics_for_a_new_user_are_all_zero(client, alice):
    m = client.get("/api/metrics", headers=alice).json
    assert m["username"] == "alice"
    assert m["summary"] == {
        "total_sessions": 0, "total_hints_generated": 0, "total_ratings": 0,
        "avg_hints_per_session": 0, "direct_answer_rate_pct": 0,
        "helpfulness_rate_pct": 0, "avg_ai_response_ms": m["summary"]["avg_ai_response_ms"],
    }
    assert m["hint_distribution"] == {} and m["recent_sessions"] == []


def test_metrics_add_up(client, alice, ai, ask):
    hint_ids = [ask(alice, "s1").json["hint_id"] for _ in range(3)]
    ask(alice, "s1", want=True)
    ask(alice, "s2")
    client.post("/api/rate_hint", headers=alice, json={"hint_id": hint_ids[0], "rating": 1})
    client.post("/api/rate_hint", headers=alice, json={"hint_id": hint_ids[1], "rating": 0})

    m = client.get("/api/metrics", headers=alice).json
    s = m["summary"]
    assert s["total_sessions"] == 2 and s["total_hints_generated"] == 5
    assert s["avg_hints_per_session"] == 2.5
    assert s["direct_answer_rate_pct"] == 50.0
    assert s["total_ratings"] == 2 and s["helpfulness_rate_pct"] == 50.0
    assert m["hint_distribution"] == {"1": 2, "2": 1, "3": 1, "4": 1}
    assert {r["session_id"] for r in m["recent_sessions"]} == {"s1", "s2"}


def test_metrics_only_count_your_own_activity(client, make_user, headers, alice, ai, ask):
    ask(alice, "s1")
    make_user("bob")
    assert client.get("/api/metrics", headers=headers("bob")).json["summary"]["total_hints_generated"] == 0
