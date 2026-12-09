import random
from datetime import datetime, timedelta, timezone
from typing import Literal
from uuid import NAMESPACE_URL, UUID, uuid5

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session, defer

from app.core.config import settings
from app.core.database import get_db
from app.core.security import current_user
from app.models import Attempt, Question, RecallDeck, RecallPDF, RecallRound, User, XPEvent, uid
from app.services import recall_ai
from app.api.collections import save_review
from app.services.confidence import foundation_deck, follow_up, quiz_state
from app.services.short_session import session_plan
from app.services.progress import attempts_for, local_today, streak_for
from app.services.recall_schedule import mastered, schedule, weak_cards
from app.services.recall_source import Material, import_source, locate, source_text
from app.services.xp import award, lock_rewards

router = APIRouter(prefix="/recall", tags=["Recall studio"])
Db = Depends(get_db)
Student = Depends(current_user)


def owned(db, user, identifier, lock=False):
    query = select(RecallDeck).where(RecallDeck.id == identifier, RecallDeck.user_id == user.id)
    if lock:
        query = query.with_for_update().execution_options(populate_existing=True)
    deck = db.scalar(query)
    if not deck:
        raise HTTPException(404, "Deck not found.")
    return deck


def summary(deck, today):
    due = [i for i in range(len(deck.cards)) if deck.progress.get(str(i), {}).get("due", "") <= today]
    return dict(id=deck.id, title=deck.title, total=len(deck.cards), due=due,
                scheduled=sum(bool(deck.progress.get(str(i), {}).get("due")) for i in due),
                mastery=round(100 * sum(mastered(s) for s in deck.progress.values()) / len(deck.cards)),
                weak_count=len(weak_cards(deck)))


@router.get("")
def library(user=Student, db: Session = Db):
    decks = db.scalars(select(RecallDeck).where(RecallDeck.user_id == user.id)
                       .options(defer(RecallDeck.source), defer(RecallDeck.podcast))
                       .order_by(RecallDeck.created_at.desc())).all()
    return dict(decks=[summary(d, local_today(user).isoformat()) for d in decks],
                ai_enabled=bool(settings.openai_api_key),
                xp=db.scalar(select(func.coalesce(func.sum(XPEvent.points), 0)).where(XPEvent.user_id == user.id)),
                streak=streak_for(db, user, attempts_for(db, user)))


@router.post("/decks", status_code=201)
def create(material: Material, user=Student, db: Session = Db):
    owner = user.id
    identifier = str(uuid5(NAMESPACE_URL, f"recall:{owner}:{material.request_id}")) if material.request_id else uid()
    if db.get(RecallDeck, identifier):
        return {"id": identifier}
    if not settings.openai_api_key:
        raise HTTPException(503, "Configure OPENAI_API_KEY to generate decks from your material.")
    db.commit()  # Release the connection during transcript retrieval and generation.
    source, pdf = import_source(material)
    content = recall_ai.generate(source["text"])
    for card in content["cards"]:
        card["location"] = locate(source, card["evidence"])
    lock_rewards(db, user)
    if db.get(RecallDeck, identifier):
        return {"id": identifier}
    deck = RecallDeck(id=identifier, user_id=owner, title=material.title.strip(), source=source, **content)
    db.add(deck)
    if pdf is not None:
        db.flush()
        db.add(RecallPDF(deck_id=identifier, content=pdf))
    db.commit()
    return {"id": deck.id}


@router.post("/sample", status_code=201)
def sample(user=Student, db: Session = Db):
    lock_rewards(db, user)
    identifier = str(uuid5(NAMESPACE_URL, "recall-sampler:" + user.id))
    if db.get(RecallDeck, identifier):
        return {"id": identifier}
    questions = db.scalars(select(Question).order_by(Question.id).limit(5)).all()
    if len(questions) != 5:
        raise HTTPException(404, "The foundation library needs five questions for a sampler.")
    deck = foundation_deck(user, questions, sampler=True)
    db.add(deck)
    db.commit()
    return {"id": deck.id}


@router.get("/decks/{deck_id}")
def detail(deck_id: str, user=Student, db: Session = Db):
    deck = owned(db, user, deck_id)
    return {**summary(deck, local_today(user).isoformat()), "cards": deck.cards, "progress": deck.progress,
            "podcast": deck.podcast, "ai_enabled": bool(settings.openai_api_key)}


@router.get("/decks/{deck_id}/source")
def read_source(deck_id: str, index: int, user=Student, db: Session = Db):
    deck = owned(db, user, deck_id)
    if not 0 <= index < len(deck.cards):
        raise HTTPException(404, "Question not found.")
    return dict(title=deck.title, text=source_text(deck.source), quote=deck.cards[index]["evidence"])


@router.get("/decks/{deck_id}/pdf")
def original_pdf(deck_id: str, user=Student, db: Session = Db):
    owned(db, user, deck_id)
    pdf = db.get(RecallPDF, deck_id)
    if not pdf:
        raise HTTPException(404, "Original PDF unavailable.")
    return Response(pdf.content, media_type="application/pdf", headers={"Cache-Control": "private, no-store"})


class QuestionFlag(BaseModel):
    index: int = Field(ge=0)
    reason: Literal["Ambiguous wording", "Unsupported answer"]
    note: str = Field(default="", max_length=1000)


@router.put("/decks/{deck_id}/flag")
def flag_question(deck_id: str, data: QuestionFlag, user=Student, db: Session = Db):
    deck = owned(db, user, deck_id, lock=True)
    if data.index >= len(deck.cards):
        raise HTTPException(404, "Question not found.")
    key = str(data.index)
    flag = {"reason": data.reason, "note": data.note.strip()}
    deck.progress = {**deck.progress, key: {**deck.progress.get(key, {}), "flag": flag}}
    db.commit()
    return flag


class CardAction(BaseModel):
    index: int = Field(ge=0)
    version: int = Field(ge=0)


class Rating(CardAction):
    rating: Literal["again", "hard", "good", "easy"]


class Explanation(CardAction):
    reply: str = Field(min_length=2, max_length=2500)


def check_card(deck, action):
    if action.index >= len(deck.cards):
        raise HTTPException(404, "Card not found.")
    state = deck.progress.get(str(action.index), {})
    if state.get("version", 0) != action.version:
        raise HTTPException(409, "This card has been updated. Reopen the deck to see your progress.")
    return state


def record(db, user, deck, index, rating):
    previous = deck.progress.get(str(index), {})
    state = schedule(previous, rating, local_today(user))
    deck.progress = {**deck.progress, str(index): state}
    award(db, user, f"deck:{deck.id}:{index}:{state['day']}", "recall_practice")
    return state


@router.post("/decks/{deck_id}/rate")
def rate(deck_id: str, action: Rating, user=Student, db: Session = Db):
    lock_rewards(db, user)
    deck = owned(db, user, deck_id, lock=True)
    check_card(deck, action)
    state = record(db, user, deck, action.index, action.rating)
    db.commit()
    return state


@router.post("/decks/{deck_id}/teach")
def teach(deck_id: str, action: Explanation, user=Student, db: Session = Db):
    deck = owned(db, user, deck_id)
    previous = check_card(deck, action)
    history = previous.get("dialogue", [])
    if history and history[-1]["grade"]["understood"]:
        history = []
    source, card = deck.source, deck.cards[action.index]
    db.commit()
    grade = recall_ai.teach(source_text(source), card, history, action.reply)
    grade["location"] = locate(source, grade["evidence"])
    lock_rewards(db, user)
    deck = owned(db, user, deck_id, lock=True)
    check_card(deck, action)
    state = record(db, user, deck, action.index, "good" if grade["understood"] else "again")
    state = {**state, "dialogue": [*history, {"reply": action.reply, "grade": grade}][-8:]}
    deck.progress = {**deck.progress, str(action.index): state}
    db.commit()
    return state


class Start(BaseModel):
    mode: Literal["quiz", "cram", "commute", "challenge"]


class Choice(BaseModel):
    position: int = Field(ge=0)
    choice: int | None = Field(default=None, ge=0, le=3)
    confidence: Literal["sure", "guessed"] | None = None
    rating: Literal["again", "good"] | None = None
    explanation: str = Field(default="", max_length=2500)


def utcnow():
    return datetime.now(timezone.utc)


def round_view(game, deck):
    position = len(game.answers)
    deadline = game.deadline.replace(tzinfo=timezone.utc) if game.deadline else None
    expired = bool(deadline and utcnow() >= deadline)
    finished = position >= len(game.items)
    view = dict(id=game.id, challenge=game.challenge, mode=game.mode, title="Your ten-minute session" if game.mode == "ten" else deck.title,
                position=position, total=len(game.items), deadline=deadline, done=finished or expired,
                expired=expired and not finished, score=sum(a["correct"] for a in game.answers),
                xp=game.xp, last=game.answers[-1] if game.answers else None)
    if game.mode == "ten":
        view["sequence"] = [dict(label=item["label"],question=item["question"],
                                result=game.answers[i] if i<position else None)
                            for i,item in enumerate(game.items)]
    if not view["done"]:
        item = game.items[position]
        if game.mode == "ten":
            view["current"] = dict(question=item["question"], activity=item["activity"], topic=item["title"],
                                   kind=item["label"], choices=item.get("choices", []))
            if item.get("visual"):
                view["current"]["visual"] = item["visual"]
            if item["activity"] != "quiz":
                view["current"]["reference"] = item["reference"]
        else:
            card = deck.cards[item["index"]]
            view["current"] = dict(question=card["question"], topic=card["topic"], kind=card["kind"], choices=item["choices"])
    return view


@router.get("/ten")
def preview_ten(user=Student, db: Session = Db):
    items, version, _, sample = session_plan(db, user)
    return dict(items=[{k: row[k] for k in ("activity", "label", "question", "title")} for row in items],
                version=version, sample=bool(sample))


class TenStart(BaseModel):
    version: str = Field(min_length=64, max_length=64)
    request_id: UUID


@router.post("/ten", status_code=201)
def start_ten(data: TenStart, user=Student, db: Session = Db):
    lock_rewards(db, user)
    identifier = str(uuid5(NAMESPACE_URL, f"ten:{user.id}:{data.request_id}"))
    existing = db.get(RecallRound, identifier, with_for_update=True)
    if existing:
        return {"id": existing.id}
    items, version, decks, sample = session_plan(db, user)
    if version != data.version:
        raise HTTPException(409, "Your study queue changed. Check the refreshed preview before starting.")
    if sample:
        db.add(sample)
        db.flush()
    lookup = {d.id: d for d in decks}
    for item in items:
        if "deck_id" in item:
            card = lookup[item["deck_id"]].cards[item["index"]]
            if item["activity"] == "quiz":
                item["choices"] = random.sample([card["answer"], *card["distractors"]], 4)
            else:
                item["reference"] = card["explanation"] if item["activity"] == "viva" else card["answer"]
    game = RecallRound(id=identifier, user_id=user.id, deck_id=decks[0].id, mode="ten", items=items,
                       deadline=utcnow() + timedelta(minutes=10))
    db.add(game)
    db.commit()
    return {"id": identifier}


@router.post("/decks/{deck_id}/rounds", status_code=201)
def start(deck_id: str, data: Start, user=Student, db: Session = Db):
    deck = owned(db, user, deck_id)
    indices = weak_cards(deck) if data.mode == "cram" else list(range(len(deck.cards)))
    if not indices:
        raise HTTPException(409, "No weak concepts yet. Try a quiz or rate a difficult card first.")
    random.shuffle(indices)
    if data.mode in ("challenge", "commute"):
        indices = indices[:5]
    items = []
    for i in indices:
        c = deck.cards[i]
        choices = [c["answer"], *c["distractors"]]
        random.shuffle(choices)
        items.append(dict(index=i, choices=choices))
    seconds = {"challenge": 120, "cram": 900}.get(data.mode)
    game = RecallRound(user_id=user.id, deck_id=deck.id, mode=data.mode, items=items,
                       challenge=uid() if data.mode == "challenge" else None,
                       deadline=utcnow() + timedelta(seconds=seconds) if seconds else None)
    db.add(game)
    db.commit()
    return round_view(game, deck)


def player_round(db, user, identifier, lock=False):
    query = select(RecallRound).where(RecallRound.id == identifier, RecallRound.user_id == user.id)
    game = db.scalar(query.with_for_update() if lock else query)
    if not game:
        raise HTTPException(404, "Round not found.")
    return game


@router.get("/rounds/{round_id}")
def resume(round_id: str, user=Student, db: Session = Db):
    game = player_round(db, user, round_id)
    return round_view(game, db.get(RecallDeck, game.deck_id))


@router.post("/rounds/{round_id}/answer")
def answer(round_id: str, data: Choice, user=Student, db: Session = Db):
    lock_rewards(db, user)
    game = player_round(db, user, round_id, lock=True)
    deck = db.scalar(select(RecallDeck).where(RecallDeck.id == game.deck_id).with_for_update())
    view = round_view(game, deck)
    if view["done"] or data.position < view["position"]:
        return view  # A retry cannot score twice.
    if data.position != view["position"]:
        raise HTTPException(409, "Refresh this round to see the current question.")
    item = game.items[data.position]
    if item.get("deck_id") and item["deck_id"] != deck.id:
        deck = owned(db, user, item["deck_id"], lock=True)
    activity = item.get("activity", "quiz")
    if activity == "quiz":
        if data.choice is None or data.choice >= len(item["choices"]):
            raise HTTPException(422, "Select an answer.")
        card = deck.cards[item["index"]]
        selected = item["choices"][data.choice]
        correct = selected == card["answer"]
        question = db.get(Question, card["question_id"]) if card.get("question_id") else None
        if question and selected in question.options:
            db.add(Attempt(user_id=user.id, question_id=question.id, request_id=uid(),
                           selected_index=question.options.index(selected), confidence=data.confidence, correct=correct))
        result = dict(correct=correct, selected=selected, date=utcnow().isoformat(), answer=card["answer"], explanation=card["explanation"],
                      confidence=data.confidence, follow_up=(card.get("transfer_question") or follow_up(selected, card["answer"]))
                      if not correct and data.confidence == "sure" else None)
        if deck.user_id == user.id:
            key = str(item["index"])
            state = quiz_state(deck.progress.get(key, {}), correct, data.confidence, local_today(user))
            deck.progress = {**deck.progress, key: state}
            award(db, user, f"deck:{deck.id}:{key}:{state['day']}", "recall_practice")
            result["review_due"] = state["due"]
            result["citation"] = dict(deck=deck.id, index=item["index"], quote=card["evidence"],
                                      location=card.get("location", {}), flag=state.get("flag"))
    else:
        if not data.rating or (activity == "viva" and not data.explanation.strip()):
            raise HTTPException(422, "Complete the prompt and rate your recall.")
        correct = data.rating == "good"
        if "saved_id" in item:
            save_review(db, user, item["saved_id"], data.rating)
        else:
            record(db, user, deck, item["index"], data.rating)
        result = dict(correct=correct, answer=item["reference"], explanation="", self_rated=True,
                      response=data.explanation.strip())
    game.answers = [*game.answers, result]
    if game.mode == "cram" and not correct and len(game.items) < 30:
        game.items = [*game.items, item]
    if len(game.answers) == len(game.items):
        game.xp = award(db, user, "recall-round:" + game.id, "recall_quiz")
    db.commit()
    return round_view(game, deck)


def challenge_host(db, code):
    host = db.execute(select(RecallRound, RecallDeck).join(RecallDeck, RecallRound.deck_id == RecallDeck.id)
                      .where(RecallRound.challenge == code, RecallRound.user_id == RecallDeck.user_id)).first()
    if not host:
        raise HTTPException(404, "Challenge not found. Check the invite link.")
    return host


@router.post("/challenges/{code}/join")
def join(code: str, user=Student, db: Session = Db):
    lock_rewards(db, user)
    host, deck = challenge_host(db, code)
    game = db.scalar(select(RecallRound).where(RecallRound.challenge == code, RecallRound.user_id == user.id))
    if not game:
        game = RecallRound(user_id=user.id, deck_id=deck.id, challenge=code, mode="challenge",
                           items=host.items, deadline=utcnow() + timedelta(minutes=2))
        db.add(game)
        db.commit()
    return round_view(game, deck)


@router.get("/challenges/{code}")
def standings(code: str, user=Student, db: Session = Db):
    _, deck = challenge_host(db, code)
    players = []
    for game, name in db.execute(select(RecallRound, User.name).join(User, RecallRound.user_id == User.id)
                                 .where(RecallRound.challenge == code)):
        view = round_view(game, deck)
        players.append(dict(name=name, score=view["score"], done=view["done"], me=game.user_id == user.id))
    return dict(title=deck.title, players=sorted(players, key=lambda p: -p["score"]))
