import hashlib
import json
from datetime import timedelta
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import defer

from app.models import CardReview, Question, RecallDeck, SavedItem
from app.services.confidence import foundation_deck
from app.services.progress import local_today


def session_plan(db, user):
    today = local_today(user)
    decks = list(db.scalars(select(RecallDeck).where(RecallDeck.user_id == user.id)
                            .options(defer(RecallDeck.source), defer(RecallDeck.podcast))
                            .order_by(RecallDeck.created_at.desc(), RecallDeck.id)))
    sample = None
    if not decks:
        questions = db.scalars(select(Question).order_by(Question.id).limit(5)).all()
        if not questions:
            raise HTTPException(404, "Add a Recall deck or load the foundation library first.")
        sample = foundation_deck(user, questions, sampler=True)
        decks.append(sample)

    pool = []
    for deck in decks:
        for index, card in enumerate(deck.cards):
            state = deck.progress.get(str(index), {})
            pool.append((dict(deck_id=deck.id, index=index, title=deck.title,
                              question=card["question"]), state))
    guessed = sorted((row for row in pool if row[1].get("confidence") == "guessed"),
                     key=lambda row: (row[1]["due"] <= today.isoformat(), row[1]["day"]), reverse=True)
    quiz, quiz_state = (guessed or pool)[0]
    remaining = [row for row in pool if row[0] != quiz]
    due = [(s.get("due", "9999"), item) for item, s in remaining if s.get("due") and s["due"] <= today.isoformat()]
    starters = [item for item, state in remaining if not state.get("due")]
    for saved, review in db.execute(select(SavedItem, CardReview).outerjoin(CardReview, CardReview.item_id == SavedItem.id)
                                    .where(SavedItem.user_id == user.id, SavedItem.kind == "flashcard")
                                    .order_by(SavedItem.created_at, SavedItem.id)):
        item=dict(saved_id=saved.id,question=saved.title,title=saved.subject,reference=saved.content)
        if saved.visual:
            item["visual"]=saved.visual
        if review is None:
            starters.append(item)
        elif review.due <= today:
            due.append((review.due.isoformat(),item))
    due.sort(key=lambda row: (row[0], 0 if "saved_id" in row[1] else 1))
    due_cards=[item for _,item in due[:3]]
    cards=due_cards+starters[:3-len(due_cards)]
    viva = next((item for item, _ in remaining if item not in cards), (remaining or pool)[-1][0])
    label = "Practice question"
    if guessed:
        day = quiz_state["day"]
        when = "yesterday" if day == (today - timedelta(days=1)).isoformat() else ("today" if day == today.isoformat() else day)
        label = "Question guessed " + when
    items = [dict(**item, activity="flashcard", label="Due card" if item in due_cards else "Starter card") for item in cards]
    items.extend([dict(**quiz, activity="quiz", label=label), dict(**viva, activity="viva", label="Viva prompt")])
    version = hashlib.sha256(json.dumps(items, sort_keys=True).encode()).hexdigest()
    return items, version, decks, sample
