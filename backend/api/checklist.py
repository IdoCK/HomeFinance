"""Personal monthly checklist. A removal never deletes a financial record."""
from datetime import date
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from modules import checklist, database as db

router = APIRouter(prefix="/checklist", tags=["checklist"])


class Change(BaseModel):
    action: Literal["add", "remove", "restore", "check"]
    name: str = Field(default="", max_length=100)
    item: str = Field(default="", max_length=32)
    done: bool | None = Field(default=None, strict=True)


def validate(conn, person_id, month):
    try:
        if date.fromisoformat(month + "-01").isoformat()[:7] != month:
            raise ValueError
    except ValueError:
        raise HTTPException(422, "Choose a valid month.")
    if not conn.execute("SELECT 1 FROM people WHERE id=?", (person_id,)).fetchone():
        raise HTTPException(404, "Select a person.")


@router.get("/{person_id}/{month}")
def get_list(person_id: int, month: str):
    with db.get_conn() as conn:
        validate(conn, person_id, month)
        return checklist.items(conn, person_id, month)


@router.post("/{person_id}/{month}")
def change_list(person_id: int, month: str, body: Change):
    with db.get_conn() as conn:
        conn.execute("BEGIN IMMEDIATE")
        validate(conn, person_id, month)
        rows = checklist.items(conn, person_id, month)
        if body.action == "add":
            name = body.name.strip()
            if not name:
                raise HTTPException(422, "Enter an item name.")
            if any(i["name"].strip().casefold() == name.casefold() for i in rows):
                raise HTTPException(409, "This item already exists.")
            conn.execute("INSERT INTO checklist_tasks(person_id,name) VALUES (?,?)", (person_id, name))
        else:
            row = next((i for i in rows if i["id"] == body.item), None)
            if not row or row["hidden"] != (body.action == "restore"):
                raise HTTPException(404, "Checklist item unavailable.")
            if body.action == "check":
                if body.done is None:
                    raise HTTPException(422, "Specify completion.")
                checklist.mark(conn, person_id, body.item, month, body.done, "manual")
            elif body.action == "restore":
                conn.execute("DELETE FROM checklist_hidden WHERE person_id=? AND account_id=?",
                             (person_id, row["account_id"]))
            elif row["account_id"] is not None:
                conn.execute("INSERT INTO checklist_hidden VALUES (?,?)", (person_id, row["account_id"]))
            else:
                conn.execute("DELETE FROM checklist_tasks WHERE person_id=? AND id=?", (person_id, int(body.item[1:])))
                conn.execute("DELETE FROM checklist_marks WHERE person_id=? AND item=?", (person_id, body.item))
        return checklist.items(conn, person_id, month)
