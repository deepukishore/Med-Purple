import base64
import binascii
from typing import Literal
from uuid import UUID, uuid5, NAMESPACE_URL
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, model_validator
from sqlalchemy import select
from app.core.database import get_db
from app.core.security import current_user
from app.models import StudyDiagram, StudySubmission, SavedItem, CardReview
from app.services.content import STRUCTURES
from app.services.progress import local_today
from app.services.xp import lock_rewards

router = APIRouter(prefix="/spotters", tags=["Practical atlas"])
Student, Db = Depends(current_user), Depends(get_db)

class Mask(BaseModel):
    id: UUID
    x: float = Field(ge=0, lt=1)
    y: float = Field(ge=0, lt=1)
    w: float = Field(gt=0, le=1)
    h: float = Field(gt=0, le=1)
    answers: list[str] = Field(min_length=1,max_length=12)

    @model_validator(mode="after")
    def bounds(self):
        if self.x+self.w>1.000001 or self.y+self.h>1.000001 or any(not a.strip() or len(a)>100 for a in self.answers):
            raise ValueError("Keep masks inside the diagram and supply short accepted labels.")
        return self

class DiagramEdit(BaseModel):
    title: str = Field(min_length=1,max_length=100)
    masks: list[Mask] = Field(min_length=1,max_length=40)
    version: int = 0

    @model_validator(mode="after")
    def distinct(self):
        if len({m.id for m in self.masks}) != len(self.masks):
            raise ValueError("Mask identifiers must be unique.")
        return self

class DiagramCreate(DiagramEdit):
    image: str = Field(max_length=4200000)
    permission: Literal[True]

def owned(db, user, identifier, lock=False):
    query=select(StudyDiagram).where(StudyDiagram.id==identifier,StudyDiagram.user_id==user.id)
    row=db.scalar(query.with_for_update() if lock else query)
    if not row:
        raise HTTPException(404,"Diagram unavailable.")
    return row

def image_url(row):
    return "data:"+row.mime+";base64,"+base64.b64encode(row.image).decode()

@router.get("/diagrams")
def diagrams(user=Student,db=Db):
    return [dict(id=r.id,title=r.title) for r in db.execute(select(StudyDiagram.id,StudyDiagram.title)
            .where(StudyDiagram.user_id==user.id).order_by(StudyDiagram.title))]

@router.post("/diagrams")
def create(data:DiagramCreate,user=Student,db=Db):
    try:
        image=base64.b64decode(data.image,validate=True)
    except (ValueError,binascii.Error):
        raise HTTPException(422,"Invalid image.")
    if not image.startswith(b"\xff\xd8\xff") or not image.endswith(b"\xff\xd9"):
        raise HTTPException(422,"Choose a JPEG diagram.")
    row=StudyDiagram(user_id=user.id,title=data.title,mime="image/jpeg",image=image,masks=data.model_dump(mode="json")["masks"])
    db.add(row);db.commit()
    return dict(id=row.id,version=row.version)

@router.get("/diagrams/{identifier}")
def diagram(identifier:str,user=Student,db=Db):
    row=owned(db,user,identifier)
    return dict(id=row.id,title=row.title,version=row.version,masks=row.masks,image=image_url(row))

@router.put("/diagrams/{identifier}")
def edit(identifier:str,data:DiagramEdit,user=Student,db=Db):
    row=owned(db,user,identifier,True)
    if row.version!=data.version:
        raise HTTPException(409,"This diagram changed on another device. Reopen it before editing.")
    row.title=data.title;row.masks=data.model_dump(mode="json")["masks"];row.version+=1
    db.commit()
    return dict(id=row.id,version=row.version)

class Pick(BaseModel):
    request_id: UUID
    mode: Literal["image","heart-3d","heart-image"]
    target: str = Field(max_length=40)
    answer: str = Field(min_length=1,max_length=150)
    diagram: UUID | None = None
    version: int | None = None

@router.post("/attempt")
def attempt(data:Pick,user=Student,db=Db):
    lock_rewards(db,user)
    payload=data.model_dump(mode="json")
    receipt=db.get(StudySubmission,dict(user_id=user.id,id=str(data.request_id)))
    if receipt:
        if receipt.payload!=payload:raise HTTPException(409,"Submission already saved.")
        return receipt.result
    visual=None
    if data.mode=="image":
        row=owned(db,user,str(data.diagram))
        mask=next((m for m in row.masks if m["id"]==data.target),None)
        if row.version!=data.version or not mask:raise HTTPException(409,"Reopen the changed diagram.")
        answers=mask["answers"];correct=data.answer.strip().casefold() in {a.strip().casefold() for a in answers}
        number=row.masks.index(mask)+1
        title=f"{row.title} · Identify label {number}";reference=answers[0]
        visual=dict(diagram=row.id,target=mask["id"],masks=[{k:m[k] for k in ("id","x","y","w","h")} for m in row.masks])
        key=f"diagram:{row.id}:{data.target}"
    else:
        structures={s["id"]:s for s in STRUCTURES}
        if data.target not in structures or data.answer not in structures:raise HTTPException(422,"Unknown heart structure.")
        target=structures[data.target];correct=data.answer==data.target
        title="Heart · Which structure matches this function? "+target["description"]
        reference=target["name"];key="heart:"+data.target
    if not correct:
        identifier=str(uuid5(NAMESPACE_URL,f"{user.id}:{key}"))
        card=db.get(SavedItem,identifier)
        if not card:
            card=SavedItem(id=identifier,user_id=user.id,kind="flashcard",subject="Anatomy",title=title,content=reference)
            db.add(card)
        card.visual=visual;card.title=title;card.content=reference
        db.flush()
        review=db.get(CardReview,identifier)
        if not review:
            review=CardReview(item_id=identifier,user_id=user.id,reviews=0);db.add(review)
        review.interval=0;review.due=local_today(user)
    result=dict(correct=correct,answer=reference,mode=data.mode)
    db.add(StudySubmission(user_id=user.id,id=str(data.request_id),payload=payload,result=result));db.commit()
    return result
