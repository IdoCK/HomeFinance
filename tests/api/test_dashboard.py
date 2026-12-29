def test_isolated_layouts_and_conflicts(client, people):
    endpoints = ["/api/dashboard"] + [f"/api/dashboard?person_id={p['id']}" for p in people]
    for i, url in enumerate(endpoints):
        assert client.get(url).json() == {"layout": None, "revision": 0}
        body = dict(revision=0, layout=dict(version=1, headlines=["net"], excluded=[str(i)], trends=[f"Category {i}"],
                    widgets=[dict(kind="mix"), dict(kind="metric", metric="category", category="Travel", chart="line")]))
        assert client.put(url, json=body).status_code == 200
        assert client.put(url, json=body).status_code == 409
    for i, url in enumerate(endpoints):
        result = client.get(url).json()
        assert result["layout"]["excluded"] == [str(i)]
        assert result["revision"] == 1
        assert result["layout"]["trends"] == [f"Category {i}"]
    assert client.get("/api/dashboard?person_id=123456").status_code == 404


def test_layout_validation(client):
    for widgets in [[], [{"kind": "invalid"}], [{"kind": "mix"}]*2,
                    [{"kind": "metric", "metric": "category", "chart": "line"}]]:
        body = dict(revision=0, layout=dict(version=1, headlines=[], widgets=widgets))
        assert client.put("/api/dashboard", json=body).status_code == 422
    assert client.get("/api/dashboard").json()["revision"] == 0


def test_dashboard_skips_unused_planning_work(client, monkeypatch):
    from backend.api import home
    from datetime import date
    month = date.today().isoformat()[:7]
    def unexpected(*args):
        raise AssertionError("Monthly plan should not run for chart data")
    monkeypatch.setattr(home, "_current_plan", unexpected)
    result = client.get("/api/home", params={"include_plan": 0, "month": month}).json()
    assert result["plan_status"] == "omitted"
    assert result["summary"]["plan"] is None


def test_dashboard_legacy_trends_and_selection_limits(client):
    base = dict(version=1, headlines=[], widgets=[dict(kind='trends')])
    for names in [[], ['Food', 'Food'], [''], [str(n) for n in range(9)]]:
        assert client.put('/api/dashboard', json=dict(revision=0, layout=dict(base, trends=names))).status_code == 422
    assert client.put('/api/dashboard', json=dict(revision=0, layout=base)).status_code == 200
    assert client.get('/api/dashboard').json()['layout']['trends'] is None
