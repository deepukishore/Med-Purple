from datetime import timedelta
from uuid import uuid4

from app.core.database import SessionLocal
from app.models import Question, RecallDeck, RecallPDF, User
from app.services.progress import local_today

API = "/api/v1"
RECALL = API + "/recall"


def test_confidence_and_personalized_preview(authenticated):
    c, h, guest = authenticated
    payload = dict(selected_index=3, confidence="guessed", request_id=str(uuid4()))
    path = API + "/mcqs/q01/answer"
    assert c.post(path, headers=h, json=payload).json()["correct"]
    assert c.post(path, headers=h, json=payload).status_code == 200
    assert c.post(path, headers=h, json={**payload, "confidence":"sure"}).status_code == 409
    deck = c.get(RECALL, headers=h).json()["decks"][0]
    details = RECALL + "/decks/" + deck["id"]
    progress = c.get(details, headers=h).json()["progress"]["0"]
    with SessionLocal() as db:
        day = local_today(db.get(User, guest["user"]["id"]))
        assert progress["due"] == (day + timedelta(days=1)).isoformat() and progress["version"] == 1
        row = db.get(RecallDeck, deck["id"])
        row.progress = {**row.progress, "0":{**progress, "day":(day-timedelta(days=1)).isoformat()}}
        db.commit()
    wrong = c.post(API + "/mcqs/q02/answer", headers=h, json=dict(selected_index=0, confidence="sure",request_id=str(uuid4()))).json()
    assert wrong["follow_up"] and wrong["explanation"]
    cram = c.post(details + "/rounds", headers=h, json={"mode":"cram"}).json()
    assert cram["current"]["topic"] == "Cardiac conduction"
    plan = c.get(RECALL + "/ten", headers=h).json()
    assert [i["label"] for i in plan["items"]][-2:] == ["Question guessed yesterday", "Viva prompt"]


def test_preview_runs_exact_items_and_flag_is_private(authenticated):
    c,h,_ = authenticated
    plan = c.get(RECALL + "/ten", headers=h).json()
    assert plan["sample"] and c.get(RECALL, headers=h).json()["decks"] == []
    assert len(plan["items"]) == 5
    body = {"request_id":str(uuid4()), "version":plan["version"]}
    assert c.post(RECALL+"/ten", headers=h, json={**body,"version":"a"*64}).status_code == 409
    game = c.post(RECALL+"/ten", headers=h, json=body).json()
    assert c.post(RECALL+"/ten", headers=h, json=body).json() == game
    path = RECALL+"/rounds/"+game["id"]
    for position,item in enumerate(plan["items"]):
        current=c.get(path, headers=h).json()["current"]
        assert current["question"] == item["question"]
        action = {"choice":0,"confidence":"guessed"} if item["activity"]=="quiz" else {"rating":"good","explanation":"My reasoning."}
        result = c.post(path+"/answer",headers=h,json={"position":position,**action})
        assert result.status_code == 200, result.text
    assert result.json()["done"]
    deck_id = c.get(RECALL, headers=h).json()["decks"][0]["id"]
    path = RECALL+"/decks/"+deck_id
    flag = {"index":0,"reason":"Unsupported answer","note":"Please check the reference."}
    assert c.put(path+"/flag",headers=h,json=flag).status_code == 200
    assert c.get(path,headers=h).json()["progress"]["0"]["flag"]["note"] == flag["note"]
    with SessionLocal() as db:
        db.add(RecallPDF(deck_id=deck_id, content=b"%PDF-test"))
        db.commit()
    assert c.get(path+"/pdf",headers=h).content == b"%PDF-test"
    other = c.post(API+"/auth/guest",headers={"X-Client":"native"}).json()
    other_headers = {"Authorization":"Bearer "+other["access_token"]}
    assert c.get(path+"/pdf",headers=other_headers).status_code == 404
    assert c.get(path+"/source?index=0",headers=other_headers).status_code == 404
    assert c.put(path+"/flag",headers=other_headers,json=flag).status_code == 404


def test_exam_confidence_only_reveals_feedback_on_completion(authenticated):
    c,h,_ = authenticated
    base=API+"/mcqs/exam-sessions"
    exam=c.post(base,headers=h,json={"limit":3}).json()
    path=base+"/"+exam["id"]
    with SessionLocal() as db:
        for i,item in enumerate(exam["items"]):
            key=db.get(Question,item["id"]).correct_index
            response=c.post(path+"/answers", headers=h, json={"question_id":item["id"], "selected_index":key if i else (key+1)%4,
                            "confidence":"guessed" if i else "sure"})
            assert response.json()=={"saved":True}
    result=c.post(path+"/complete",headers=h).json()
    assert result["items"][0]["follow_up"] and result["items"][1]["confidence"]=="guessed"
    assert c.get(RECALL,headers=h).json()["decks"][0]["weak_count"] > 0
