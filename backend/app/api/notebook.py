from datetime import timezone
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from pydantic import BaseModel, Field
from app.core.database import get_db
from app.core.security import current_user
from app.models import Attempt, Question

router = APIRouter(prefix="/notebook", tags=["Mistake notebook"])

# Alternate stems use the same concept, answer options, and cited explanation.
VARIANTS = {
    "q01": "Follow the systemic outflow tract backwards from the aortic valve. Which chamber do you enter?",
    "q02": "Which part of the conduction system has the fastest normal spontaneous pacemaker activity?",
    "q03": "Which feature of an ECG records electrical activation of the ventricles?",
    "q04": "Blood passes from the left atrium into the ventricle. Which valve does it cross?",
    "q05": "Which pair would you label on a diagram of a complete renal corpuscle?",
    "q06": "Follow filtrate as it leaves the capsular space. Which segment receives it first?",
    "q07": "Which difference across the respiratory membrane determines the direction of net oxygen diffusion?",
    "q08": "With the pressure gradient and surface area fixed, which change reduces gas transfer?",
    "q09": "A myelin sheath surrounds an axon in the brain. Which cell produced it?",
    "q10": "Which resident cell clears debris from damaged central nervous tissue?",
    "q11": "A blood sample has reduced oxygen-carrying capacity. A reduction in which formed element could explain this?",
    "q12": "Which major plasma protein helps retain water in the circulation?",
}

@router.get("")
def notebook(user=Depends(current_user), db=Depends(get_db)):
    rows = db.execute(select(Attempt, Question).join(Question, Question.id == Attempt.question_id)
                      .where(Attempt.user_id == user.id).order_by(Attempt.created_at, Attempt.id)).all()
    entries, latest = {}, {}
    for attempt, question in rows:
        latest[question.id] = attempt.id
        entry = dict(id=attempt.id, date=attempt.created_at.replace(tzinfo=timezone.utc),
                     selected=question.options[attempt.selected_index], confidence=attempt.confidence,
                     correct=attempt.correct)
        if attempt.retry_of and attempt.retry_of in entries:
            entries[attempt.retry_of]["retries"].append(entry)
        elif not attempt.correct and not attempt.retry_of:
            entries[attempt.id] = dict(**entry, question_id=question.id, stem=question.stem,
                options=question.options, answer=question.options[question.correct_index],
                explanation=question.explanation, source=question.source_url, topic=question.topic,
                reason=attempt.reason, retries=[], variant=VARIANTS.get(question.id))
    eligible = []
    for entry in reversed(entries.values()):
        last = (entry["retries"] or [entry])[-1]
        if not last["correct"] and latest[entry["question_id"]] == last["id"]:
            eligible.append(entry["id"])
    return dict(entries=list(reversed(entries.values())), eligible=eligible[:3])

class Reason(BaseModel):
    reason: str = Field(max_length=80)

@router.put("/{identifier}/reason")
def annotate(identifier: str, body: Reason, user=Depends(current_user), db=Depends(get_db)):
    row = db.get(Attempt, identifier)
    if not row or row.user_id != user.id or row.correct or row.retry_of:
        raise HTTPException(404, "Mistake unavailable.")
    row.reason = body.reason
    db.commit()
    return {"reason": row.reason}
