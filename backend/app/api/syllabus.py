import re
from datetime import date
from fastapi import APIRouter,Depends,HTTPException
from sqlalchemy import select
from pydantic import BaseModel,Field
from app.api.features import get_or_create
from app.core.database import get_db
from app.core.security import current_user
from app.models import Question,Attempt

router=APIRouter(prefix="/syllabus",tags=["Exam preparation"])
def topics(db):
    return sorted(db.scalars(select(Question.topic).distinct()))

def progress(db,user,state):
    catalog=topics(db)
    latest={}
    for topic,correct in db.execute(select(Question.topic,Attempt.correct).join(Attempt,Attempt.question_id==Question.id)
        .where(Attempt.user_id==user.id).order_by(Attempt.created_at,Attempt.id)):
        latest[topic]=correct
    rows=[]
    for row in state.syllabus or []:
        match=row["match"]
        rows.append(dict(**row,status="Untouched" if match not in latest else "Practised" if latest[match] else "Missed"))
    return dict(date=user.exam_date,topics=rows,materials=catalog)

@router.get("")
def get(user=Depends(current_user),db=Depends(get_db)):
    return progress(db,user,get_or_create(user,db))

class Topic(BaseModel):
    name:str=Field(min_length=1,max_length=160)
    match:str|None=Field(default=None,max_length=160)
class Plan(BaseModel):
    date:date
    topics:list[Topic]=Field(max_length=300)

# Short names commonly used on a lecture or exam timetable.
ALIASES = {
    "Cardiac anatomy": {"heart", "cardiac chambers", "heart valves", "aorta", "mitral valve"},
    "Cardiac conduction": {"ecg", "ekg", "qrs", "pacemaker", "sa node", "cardiac conduction"},
    "Renal foundations": {"nephron", "renal corpuscle", "glomerulus", "kidney"},
    "Respiratory foundations": {"alveolar diffusion", "gas exchange", "respiratory membrane"},
    "Nervous tissue": {"neuroglia", "glia", "myelin", "oligodendrocytes", "microglia"},
    "Blood essentials": {"blood cells", "plasma proteins", "albumin", "erythrocytes"},
}

def suggest(name, catalog):
    words=" "+" ".join(re.findall(r"\w+",name.casefold()))+" "
    exact=next((t for t in catalog if t.casefold()==name.casefold()),None)
    if exact:return exact
    matches=[t for t in catalog if any(" "+a+" " in words for a in ALIASES.get(t,set())|{t.casefold()})]
    return matches[0] if len(matches)==1 else None

@router.put("")
def save(data:Plan,user=Depends(current_user),db=Depends(get_db)):
    catalog=topics(db)
    rows=[];seen=set()
    for t in data.topics:
        name=t.name.strip()
        if not name or name.casefold() in seen:continue
        seen.add(name.casefold())
        match=t.match if "match" in t.model_fields_set else suggest(name,catalog)
        if match and match not in catalog:raise HTTPException(422,"Choose a topic from the study library.")
        rows.append(dict(name=name,match=match))
    state=get_or_create(user,db);state.syllabus=rows;user.exam_date=data.date;db.commit()
    return progress(db,user,state)
