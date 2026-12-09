from uuid import uuid4
from sqlalchemy import select
from app.core.database import SessionLocal
from app.models import CardReview, RecallDeck, StudySubmission, XPEvent

API="/api/v1"

def test_offline_sync_is_atomic_and_replay_safe(authenticated):
    c,h,guest=authenticated
    uid=guest["user"]["id"]
    pick=dict(request_id=str(uuid4()),mode="heart-3d",target="lv",answer="rv")
    for _ in range(2):
        assert c.post(API+"/spotters/attempt",headers=h,json=pick).json()["correct"] is False
    plan=c.get(API+"/recall/ten",headers=h).json()
    assert plan["items"][0]["label"]=="Due card" and "systemic circulation" in plan["items"][0]["question"]
    pack=c.post(API+"/offline/packs",headers=h).json()
    path=API+"/offline/packs/"+pack["id"]+"/sync"
    ratings=["again","good","good"]
    assert c.post(path,headers=h,json={"ratings":ratings[:1]}).status_code==422
    assert c.post(path,headers=h,json={"ratings":ratings}).json()["synced"]
    def snapshot():
        with SessionLocal() as db:
            return ([(r.reviews,r.interval,r.due) for r in db.scalars(select(CardReview).where(CardReview.user_id==uid))],
                    [r.progress for r in db.scalars(select(RecallDeck).where(RecallDeck.user_id==uid))],
                    [(r.event_key,r.points) for r in db.scalars(select(XPEvent).where(XPEvent.user_id==uid))])
    original=snapshot()
    assert original[0][0][0]==1 and original[2]
    assert c.post(path,headers=h,json={"ratings":ratings}).status_code==200
    assert c.post(path,headers=h,json={"ratings":["good"]*3}).status_code==409
    assert snapshot()==original
    with SessionLocal() as db:
        assert len(list(db.scalars(select(StudySubmission).where(StudySubmission.user_id==uid))))==1

def test_station_role_responses_and_expiry(authenticated):
    from datetime import datetime,timedelta,timezone
    from app.models import ClinicalStation
    c,candidate,_=authenticated
    def guest():
        return {"Authorization":"Bearer "+c.post(API+"/auth/guest",headers={"X-Client":"native"}).json()["access_token"]}
    patient,third=guest(),guest()
    create=c.post(API+"/stations",headers=candidate).json()
    path=API+"/stations/"+create["id"]
    assert "brief" not in c.get(path,headers=patient).json()
    patient_brief=c.post(path+"/join",headers=patient).json()["brief"]
    assert patient_brief!=create["brief"] and patient_brief not in c.get(path,headers=candidate).text
    assert c.get(path,headers=third).status_code==404
    started=c.post(path+"/start",headers=candidate).json()
    assert started["deadline"]==c.get(path,headers=patient).json()["deadline"]
    with SessionLocal() as db:
        db.get(ClinicalStation,create["id"]).deadline=datetime.now(timezone.utc)-timedelta(seconds=1)
        db.commit()
    assert "checklist" not in c.get(path,headers=candidate).json()
    data={"observed":[True,False,True,True,False]}
    assert c.post(path+"/feedback",headers=candidate,json=data).status_code==403
    assert c.post(path+"/feedback",headers=patient,json=data).json()["phase"]=="complete"
    assert c.get(path,headers=candidate).json()["feedback"]==data["observed"]

def test_linked_retry_preserves_original_and_owner(authenticated):
    c,h,_=authenticated
    payload=dict(selected_index=0,confidence="sure",request_id=str(uuid4()))
    path=API+"/mcqs/q01/answer"
    assert not c.post(path,headers=h,json=payload).json()["correct"]
    entry=c.get(API+"/notebook",headers=h).json()["entries"][0]
    retry=dict(selected_index=3,confidence="guessed",request_id=str(uuid4()),retry_of=entry["id"])
    assert c.post(path,headers=h,json=retry).json()["review_due"]
    assert c.post(path,headers=h,json=retry).status_code==200
    notebook=c.get(API+"/notebook",headers=h).json()
    original=notebook["entries"][0]
    assert original["id"]==entry["id"] and original["selected"]=="Right atrium"
    assert [r["selected"] for r in original["retries"]]==["Left ventricle"] and not notebook["eligible"]
