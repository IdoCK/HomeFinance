from typing import Optional, Literal
from datetime import date
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field
from modules import planning

router = APIRouter(prefix='/planning', tags=['planning'])


def _call(fn, *args, **kwargs):
    try:
        return fn(*args, **kwargs)
    except ValueError as e:
        raise HTTPException(422, str(e)) from e


@router.get('')
def get_plan(person_id: Optional[int]=None, display: Literal['USD','ILS']='USD', as_of: Optional[date]=None):
    return _call(planning.build_plan,person_id,display,as_of)


@router.get('/settings')
def settings():
    return planning.get_settings()


@router.put('/settings')
def save_settings(body: dict):
    return _call(planning.update_settings,body)


class Accessible(BaseModel):
    accessible: bool


@router.put('/accounts/{account_id}')
def account_accessible(account_id:int, body:Accessible):
    _call(planning.set_account_accessible,account_id,body.accessible)
    return {'ok':True}


class Expense(BaseModel):
    name: str = Field(min_length=1,max_length=200)
    amount: float = Field(gt=0,allow_inf_nan=False)
    currency: str = 'USD'
    due_date: date
    budgeted: bool = False
    person_id: Optional[int] = None


@router.post('/expenses')
def expense(body:Expense):
    return {'id':_call(planning.add_expense,body.name,body.amount,body.currency,body.due_date.isoformat(),body.budgeted,body.person_id)}


@router.patch('/expenses/{expense_id}')
def edit_expense(expense_id:int, body:dict, person_id:Optional[int]=None):
    _call(planning.update_expense,expense_id,body,person_id)
    return {'ok':True}


class ExpenseStatus(BaseModel):
    status: Literal['completed','cancelled']
    transaction_id: Optional[int] = None


@router.patch('/expenses/{expense_id}/status')
def expense_status(expense_id:int, body:ExpenseStatus, person_id:Optional[int]=None):
    _call(planning.transition_expense,expense_id,body.status,body.transaction_id,person_id)
    return {'ok':True}


class WeeklyCategories(BaseModel):
    categories: list[str]
    person_id: Optional[int] = None


@router.put('/weekly-categories')
def weekly_categories(body:WeeklyCategories):
    _call(planning.set_weekly_categories,body.categories,body.person_id)
    return {'ok':True}


@router.patch('/expenses/{expense_id}/archive')
def archive_expense(expense_id:int):
    _call(planning.archive_expense,expense_id)
    return {'ok':True}


class Classification(BaseModel):
    classification: Literal['auto','recurring','discretionary','planned','irregular_essential','transfer','card_payment']


@router.get('/classifications')
def classifications(person_id:Optional[int]=None):
    return planning.list_classifications(person_id)


@router.patch('/classifications/{transaction_id}')
def classify(transaction_id:int,body:Classification):
    _call(planning.set_classification,transaction_id,body.classification)
    return {'ok':True}


class Action(BaseModel):
    mode: Literal['dismiss','snooze']


@router.post('/actions/{action_id}')
def action(action_id:str,body:Action):
    _call(planning.record_action,action_id,body.mode)
    return {'ok':True}
