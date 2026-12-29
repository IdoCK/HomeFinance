"""Display preferences live alongside the ledger, scoped by stable person ID."""
from typing import Annotated, Literal, Optional

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

from modules import database as db

router = APIRouter(prefix="/dashboard", tags=["dashboard"])
Category = Annotated[str, StringConstraints(min_length=1, max_length=256)]
Headline = Literal["income", "spend", "net", "rate", "count", "change", "uncategorized"]


class Widget(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: Literal["mix", "changes", "trends", "history", "metric", "review"]
    metric: Optional[Literal["income", "spend", "net", "rate", "category"]] = None
    category: Optional[Category] = None
    chart: Optional[Literal["bar", "line"]] = None

    @model_validator(mode="after")
    def check_metric(self):
        if self.kind == "metric":
            if not self.metric or not self.chart or (self.metric == "category") != bool(self.category):
                raise ValueError("Choose a metric, chart and applicable category")
        elif self.metric or self.category or self.chart:
            raise ValueError("Unexpected chart options")
        return self


class Layout(BaseModel):
    model_config = ConfigDict(extra="forbid")
    version: Literal[1]
    headlines: list[Headline] = Field(max_length=4)
    widgets: list[Widget] = Field(max_length=16)
    trends: Optional[list[Category]] = Field(default=None, min_length=1, max_length=8)
    excluded: Optional[list[Category]] = Field(default=None, max_length=1000)

    @model_validator(mode="after")
    def validate_choices(self):
        if not self.headlines and not self.widgets:
            raise ValueError("Keep at least one dashboard item")
        if len(set(self.headlines)) != len(self.headlines):
            raise ValueError("Repeated headline")
        if self.trends and len(set(self.trends)) != len(self.trends):
            raise ValueError("Repeated trend category")
        cards = [w.kind for w in self.widgets if w.kind != "metric"]
        if len(cards) != len(set(cards)):
            raise ValueError("Repeated dashboard block")
        return self


class Update(BaseModel):
    model_config = ConfigDict(extra="forbid")
    revision: int = Field(ge=0)
    layout: Layout


def _scope(conn, person_id):
    if person_id is not None and not conn.execute(
        "SELECT 1 FROM people WHERE id=?", (person_id,)
    ).fetchone():
        raise HTTPException(404, "Unknown person")
    conn.execute("""CREATE TABLE IF NOT EXISTS dashboard_layouts (
        scope TEXT PRIMARY KEY, revision INTEGER NOT NULL, layout TEXT NOT NULL
    )""")
    return "household" if person_id is None else f"person:{person_id}"


@router.get("")
def get_dashboard(person_id: Optional[int] = Query(None, gt=0)):
    with db.get_conn() as conn:
        scope = _scope(conn, person_id)
        row = conn.execute("SELECT revision, layout FROM dashboard_layouts WHERE scope=?", (scope,)).fetchone()
    if not row:
        return {"revision": 0, "layout": None}
    return {"revision": row["revision"], "layout": Layout.model_validate_json(row["layout"])}


@router.put("")
def save_dashboard(body: Update, person_id: Optional[int] = Query(None, gt=0)):
    with db.get_conn() as conn:
        conn.execute("BEGIN IMMEDIATE")
        scope = _scope(conn, person_id)
        row = conn.execute("SELECT revision FROM dashboard_layouts WHERE scope=?", (scope,)).fetchone()
        if (row["revision"] if row else 0) != body.revision:
            raise HTTPException(409, "Layout changed in another window")
        conn.execute("""INSERT INTO dashboard_layouts(scope, revision, layout) VALUES(?,?,?)
                        ON CONFLICT(scope) DO UPDATE SET revision=excluded.revision, layout=excluded.layout""",
                     (scope, body.revision + 1, body.layout.model_dump_json(exclude_none=True)))
    return {"revision": body.revision + 1, "layout": body.layout}
