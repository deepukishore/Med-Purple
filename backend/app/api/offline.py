from typing import Literal
from fastapi import APIRouter,Depends,HTTPException
from pydantic import BaseModel,Field
from app.api.collections import save_review
from app.api.recall import record,owned
from app.api.spotters import owned as owned_diagram, image_url
from app.core.database import get_db
from app.core.security import current_user
from app.models import OfflinePack
from app.services.short_session import session_plan
from app.services.xp import lock_rewards

router=APIRouter(prefix="/offline",tags=["Offline review"])

@router.post("/packs")
def download(user=Depends(current_user),db=Depends(get_db)):
    lock_rewards(db,user)
    plan,_,decks,sample=session_plan(db,user)
    if sample:db.add(sample);db.flush()
    lookup={deck.id:deck for deck in decks}
    items=[];images={}
    for item in plan:
        if item["activity"]!="flashcard":continue
        if item.get("saved_id"):
            card=dict(saved_id=item["saved_id"],answer=item["reference"])
        else:
            deck=lookup[item["deck_id"]]
            card=dict(deck_id=deck.id,index=item["index"],answer=deck.cards[item["index"]]["answer"])
        card.update(question=item["question"],label=item["label"])
        if item.get("visual"):
            visual=item["visual"];card["visual"]=visual
            if visual["diagram"] not in images:
                images[visual["diagram"]]=image_url(owned_diagram(db,user,visual["diagram"]))
        items.append(card)
    if not items:
        item=next(i for i in plan if i["activity"]=="quiz")
        deck=lookup[item["deck_id"]];card=deck.cards[item["index"]]
        items.append(dict(deck_id=deck.id,index=item["index"],question=card["question"],answer=card["answer"],label="Practice card"))
    pack=OfflinePack(user_id=user.id,items=items);db.add(pack);db.commit()
    return dict(id=pack.id,owner=user.id,items=items,images=images)

class Answers(BaseModel):
    ratings:list[Literal["again","good"]]=Field(min_length=1,max_length=3)

@router.post("/packs/{identifier}/sync")
def sync(identifier:str,body:Answers,user=Depends(current_user),db=Depends(get_db)):
    lock_rewards(db,user)
    pack=db.get(OfflinePack,identifier,with_for_update=True)
    if not pack or pack.user_id!=user.id:raise HTTPException(404,"Review session unavailable.")
    if len(body.ratings)!=len(pack.items):raise HTTPException(422,"Finish each card before syncing.")
    if pack.answers is not None:
        if pack.answers!=body.ratings:raise HTTPException(409,"Different answers were already synced.")
        return dict(id=pack.id,synced=True,reviewed=len(pack.answers))
    for card,rating in zip(pack.items,body.ratings):
        if "saved_id" in card:save_review(db,user,card["saved_id"],rating)
        else:record(db,user,owned(db,user,card["deck_id"],lock=True),card["index"],rating)
    pack.answers=body.ratings;db.commit()
    return dict(id=pack.id,synced=True,reviewed=len(pack.answers))
