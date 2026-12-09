from datetime import datetime,timedelta,timezone
from fastapi import APIRouter,Depends,HTTPException
from pydantic import BaseModel,Field
from sqlalchemy import select,or_
from app.core.database import get_db
from app.core.security import current_user
from app.models import ClinicalStation

router=APIRouter(prefix="/stations",tags=["Paired clinical practice"])
Student,Db=Depends(current_user),Depends(get_db)
TITLE="Opening a clinical history"
STATUS="Fictional teaching case · Awaiting clinical editorial review"
TASK="Introduce yourself to Sam, ask what brought them in, and agree on what to discuss today. Summarise what you heard before closing."
BRIEF="You are Sam, a fictional student who has felt tired for three weeks. Open with ‘I feel worn out.’ If asked about impact, mention missing morning classes. If asked about concerns, say you are worried you may have to pause your course. You want to be heard and to agree on the next conversation."
CHECKS=["Introduced themselves and asked permission to talk","Invited the opening story with an open question","Explored the impact on daily life","Asked about Sam’s main concern","Summarised and checked understanding"]

def station(db,identifier,lock=False):
    row=db.get(ClinicalStation,identifier,with_for_update=lock)
    if not row:raise HTTPException(404,"Station unavailable.")
    return row

def view(row,user):
    now=datetime.now(timezone.utc)
    end=row.deadline.replace(tzinfo=timezone.utc) if row.deadline else None
    role="candidate" if row.candidate==user.id else "patient" if row.patient==user.id else None
    result=dict(id=row.id,title=TITLE,editorial=STATUS,role=role,server_time=now)
    if not role:
        if row.patient:raise HTTPException(404,"Station unavailable.")
        return dict(**result,phase="invited")
    phase="complete" if row.feedback is not None else "feedback" if row.finished or (end and end<=now) else "active" if end else "waiting"
    result.update(phase=phase,deadline=end,joined=bool(row.patient))
    if phase in ("waiting","active"):
        result["brief"]=TASK if role=="candidate" else BRIEF
    if phase=="complete" or (phase=="feedback" and role=="patient"):
        result["checklist"]=CHECKS
    if phase=="complete":result["feedback"]=row.feedback
    return result

@router.get("")
def recent(user=Student,db=Db):
    rows=db.scalars(select(ClinicalStation).where(or_(ClinicalStation.candidate==user.id,ClinicalStation.patient==user.id)))
    return [dict(id=r.id,role="candidate" if r.candidate==user.id else "patient",phase=view(r,user)["phase"]) for r in rows]

@router.post("")
def create(user=Student,db=Db):
    row=ClinicalStation(candidate=user.id);db.add(row);db.commit();return view(row,user)

@router.get("/{identifier}")
def resume(identifier:str,user=Student,db=Db):
    return view(station(db,identifier),user)

@router.post("/{identifier}/join")
def join(identifier:str,user=Student,db=Db):
    row=station(db,identifier,True)
    if row.candidate==user.id:raise HTTPException(409,"Send the invitation to a classmate on a separate account or device.")
    if row.patient and row.patient!=user.id:raise HTTPException(409,"The patient role is taken.")
    row.patient=user.id;db.commit();return view(row,user)

@router.post("/{identifier}/start")
def start(identifier:str,user=Student,db=Db):
    row=station(db,identifier,True)
    if row.candidate!=user.id or not row.patient:raise HTTPException(409,"Both classmates must join before the candidate starts.")
    if not row.deadline:row.deadline=datetime.now(timezone.utc)+timedelta(minutes=4)
    db.commit();return view(row,user)

@router.post("/{identifier}/finish")
def finish(identifier:str,user=Student,db=Db):
    row=station(db,identifier,True)
    if user.id not in (row.candidate,row.patient) or not row.deadline:raise HTTPException(403,"Station unavailable.")
    row.finished=True;db.commit();return view(row,user)

class Feedback(BaseModel):
    observed:list[bool]=Field(min_length=len(CHECKS),max_length=len(CHECKS))

@router.post("/{identifier}/feedback")
def feedback(identifier:str,data:Feedback,user=Student,db=Db):
    row=station(db,identifier,True)
    if row.patient!=user.id or view(row,user)["phase"] not in ("feedback","complete"):
        raise HTTPException(403,"Feedback is available to the patient after the station.")
    if row.feedback is not None and row.feedback!=data.observed:raise HTTPException(409,"Feedback already submitted.")
    row.feedback=data.observed;db.commit();return view(row,user)
