from modules import database as db


def test_planning_api_empty_and_persisted_preferences(client):
    data=client.get('/api/planning').json()
    assert data['cash']['accessible'] is None
    assert data['forecast'] == []
    saved=client.put('/api/planning/settings',json={'calm_home':True,'review_frequency':'monthly'})
    assert saved.status_code==200
    assert client.get('/api/planning').json()['settings']['calm_home'] is True
    assert client.put('/api/planning/settings',json={'emergency_target':-10}).status_code==422


def test_classification_api_preserves_original_records(client,people):
    pid=people[0]['id']
    db.add_transactions(pid,[dict(date='2026-11-01',description='Card payment',amount=-500,category='Other',source='bank')])
    rows=db.get_transactions(pid)
    result=client.patch('/api/planning/classifications/'+str(rows[0]['id']),json={'classification':'card_payment'})
    assert result.status_code==200
    assert db.get_transactions(pid)==rows
    assert client.get('/api/planning/classifications',params={'person_id':pid}).json()==[{'transaction_id':rows[0]['id'],'classification':'card_payment'}]


def test_sources_unconfigured_and_folder_pull(client,tmp_path):
    result=client.post('/api/sources',json={'name':'Statements','provider':'folder','config':{'folder':str(tmp_path)}})
    assert result.status_code==200
    pulled=client.post('/api/sources/pull').json()
    assert pulled['results'][0]['status']=='ready'
    assert client.get('/api/sources').json()['sources'][0]['last_success']


def test_foreign_display_without_rate_is_explicit_error(client):
    result=client.get('/api/planning?display=ILS')
    assert result.status_code==422
    assert 'rate' in result.json()['detail']


def test_planning_expense_has_dated_amount_and_archive_keeps_record(client):
    result=client.post('/api/planning/expenses',json={'name':'Insurance','amount':100,'currency':'USD','due_date':'2026-12-01'})
    assert result.status_code==200
    expense_id=result.json()['id']
    assert client.patch('/api/planning/expenses/'+str(expense_id)+'/archive').status_code==200
    with db.get_conn() as c:
        row=c.execute('SELECT active FROM plan_expenses WHERE id=?',(expense_id,)).fetchone()
    assert row[0]==0


def test_expense_api_edit_match_cancel_and_scope_validation(client,people):
    pid=people[0]['id']
    db.add_transactions(pid,[dict(date='2026-11-01',description='Appliance',amount=-100,category='Shopping',source='card')])
    transaction_id=db.get_transactions(pid)[0]['id']
    expense_id=client.post('/api/planning/expenses',json={'name':'Appliance','amount':150,'currency':'USD','due_date':'2026-11-03','person_id':pid}).json()['id']
    assert client.patch(f'/api/planning/expenses/{expense_id}',params={'person_id':people[1]['id']},json={'amount':100}).status_code==422
    assert client.patch(f'/api/planning/expenses/{expense_id}',params={'person_id':pid},json={'amount':100}).status_code==200
    assert client.patch(f'/api/planning/expenses/{expense_id}/status',params={'person_id':pid},json={'status':'completed','transaction_id':99999}).status_code==422
    assert client.patch(f'/api/planning/expenses/{expense_id}/status',params={'person_id':pid},json={'status':'completed','transaction_id':transaction_id}).status_code==200
    assert client.get('/api/planning',params={'person_id':pid}).json()['expense_history'][0]['linked_transaction_id']==transaction_id
    assert db.get_transactions(pid)[0]['amount']==-100
    assert client.patch('/api/planning/expenses/99999/archive').status_code==422


def test_weekly_selection_api_preserves_fixed_monthly_budgets(client,people):
    pid=people[0]['id']
    db.set_budget(pid,'Rent',1500,'USD')
    db.set_budget(pid,'Groceries',300,'USD')
    assert client.put('/api/planning/weekly-categories',json={'categories':['Groceries'],'person_id':pid}).status_code==200
    data=client.get('/api/planning',params={'person_id':pid}).json()
    assert [r['category'] for r in data['weekly']]==['Groceries']
    assert data['month_plan']['planned_spend']==1800
    assert client.put('/api/planning/weekly-categories',json={'categories':['Unknown'],'person_id':pid}).status_code==422


def test_expense_patch_rejects_malformed_fields_without_changing_reservation(client):
    expense_id=client.post('/api/planning/expenses',json={'name':'Trip','amount':100,'currency':'USD','due_date':'2026-11-03'}).json()['id']
    for fields in [{'due_date':None},{'due_date':[]},{'amount':True},{'name':{}},{'budgeted':'false'},{'status':'cancelled'}]:
        assert client.patch(f'/api/planning/expenses/{expense_id}',json=fields).status_code==422
    with db.get_conn() as c:
        row=c.execute('SELECT amount,active FROM plan_expenses WHERE id=?',(expense_id,)).fetchone()
    assert tuple(row)==(100,1)
