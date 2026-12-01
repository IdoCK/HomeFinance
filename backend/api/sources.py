from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field
from modules import sources, connectors

router=APIRouter(prefix='/sources',tags=['sources'])


class SourceCreate(BaseModel):
    name:str=Field(min_length=1,max_length=100)
    provider:str
    config:dict=Field(default_factory=dict)
    enabled:bool=True


@router.get('')
def list_sources():
    return {'sources':sources.list_sources(),'providers':sources.PROVIDERS}


@router.post('')
def create(body:SourceCreate):
    try:
        return sources.create_source(body.name,body.provider,body.config,body.enabled)
    except ValueError as e:
        raise HTTPException(422,str(e)) from e


@router.patch('/{source_id}')
def update(source_id:int,body:dict):
    try:
        return sources.update_source(source_id,body)
    except ValueError as e:
        raise HTTPException(422,str(e)) from e


@router.post('/pull')
def pull():
    return sources.pull_all()


@router.get('/staged')
def staged():
    return {'files':sources.list_staged_files()}


@router.get('/{source_id}/provider-accounts')
def provider_accounts(source_id:int):
    try:
        source=sources.get_source(source_id)
        if source['provider']!='plaid':
            return {'accounts':[]}
        result=connectors.plaid_request(source['config'],'accounts/get')
        return {'accounts':[{'external_id':a['account_id'],'name':a.get('name'),'mask':a.get('mask'),'type':a.get('type')} for a in result.get('accounts',[])]}
    except ValueError as e:
        raise HTTPException(422,str(e)) from e


@router.get('/{source_id}/changes')
def provider_changes(source_id:int):
    try:
        sources.get_source(source_id)
        return {'changes':sources.list_source_changes(source_id)}
    except ValueError as e:
        raise HTTPException(422,str(e)) from e


@router.post('/{source_id}/link-token')
def link_token(source_id:int):
    try:
        source=sources.get_source(source_id)
        config=source['config']
        if source['provider']!='plaid':
            raise ValueError('Plaid source required')
        result=connectors.plaid_request(config,'link/token/create',{'user':{'client_user_id':'homefinance-'+str(source_id)},'client_name':'HomeFinance','products':[config.get('product','transactions')],'country_codes':['US'],'language':'en',**({'redirect_uri':config['redirect_uri']} if config.get('redirect_uri') else {})})
        return {'link_token':result['link_token']}
    except ValueError as e:
        raise HTTPException(422,str(e)) from e


@router.post('/{source_id}/exchange-token')
def exchange(source_id:int,body:dict):
    try:
        source=sources.get_source(source_id)
        if source['provider']!='plaid' or not body.get('public_token'):
            raise ValueError('A Plaid public token is required')
        result=connectors.plaid_request(source['config'],'item/public_token/exchange',{'public_token':body['public_token']})
        sources.update_source(source_id,{'config':{'access_token':result['access_token']}})
        return {'ok':True}
    except ValueError as e:
        raise HTTPException(422,str(e)) from e
