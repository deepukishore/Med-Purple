import random
from datetime import datetime, timedelta, timezone
from typing import Literal
from uuid import NAMESPACE_URL, uuid5

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session, defer

from app.core.config import settings
from app.core.database import get_db
from app.core.security import current_user
from app.models import Question, RecallDeck, RecallRound, User, XPEvent, uid
from app.services import recall_ai
from app.services.progress import attempts_for, local_today, streak_for
from app.services.recall_schedule import mastered, schedule, weak_cards
from app.services.recall_source import Material, extract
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
    source = extract(material)
    content = recall_ai.generate(source)
    lock_rewards(db, user)
    if db.get(RecallDeck, identifier):
        return {"id": identifier}
    deck = RecallDeck(id=identifier, user_id=owner, title=material.title.strip(), source=source, **content)
    db.add(deck)
    db.commit()
    return {"id": deck.id}


@router.post("/sample", status_code=201)
def sample(user=Student, db: Session = Db):
    title = "Foundation library sampler"
    lock_rewards(db, user)
    identifier = str(uuid5(NAMESPACE_URL, "recall-sampler:" + user.id))
    if db.get(RecallDeck, identifier):
        return {"id": identifier}
    questions = db.scalars(select(Question).order_by(Question.id).limit(5)).all()
    if len(questions) != 5:
        raise HTTPException(404, "The foundation library needs five questions for a sampler.")
    cards, dialogue = [], []
    for q in questions:
        cards.append(dict(topic=q.topic, kind="recall", question=q.stem, answer=q.options[q.correct_index],
                          distractors=[a for i, a in enumerate(q.options) if i != q.correct_index],
                          explanation=q.explanation, evidence=q.explanation))
        dialogue.extend([dict(speaker="Student", text=q.stem), dict(speaker="Tutor", text=q.explanation)])
    deck = RecallDeck(id=identifier, user_id=user.id, title=title, source=" ".join(q.explanation for q in questions),
                      cards=cards, podcast=dialogue)
    db.add(deck)
    db.commit()
    return {"id": deck.id}


@router.get("/decks/{deck_id}")
def detail(deck_id: str, user=Student, db: Session = Db):
    deck = owned(db, user, deck_id)
    return {**summary(deck, local_today(user).isoformat()), "cards": deck.cards, "progress": deck.progress,
            "podcast": deck.podcast, "ai_enabled": bool(settings.openai_api_key)}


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
    grade = recall_ai.teach(source, card, history, action.reply)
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
    choice: int = Field(ge=0, le=3)


def utcnow():
    return datetime.now(timezone.utc)


def round_view(game, deck):
    position = len(game.answers)
    deadline = game.deadline.replace(tzinfo=timezone.utc) if game.deadline else None
    expired = bool(deadline and utcnow() >= deadline)
    finished = position >= len(game.items)
    view = dict(id=game.id, challenge=game.challenge, mode=game.mode, title=deck.title,
                position=position, total=len(game.items), deadline=deadline, done=finished or expired,
                expired=expired and not finished, score=sum(a["correct"] for a in game.answers),
                xp=game.xp, last=game.answers[-1] if game.answers else None)
    if not view["done"]:
        item = game.items[position]
        card = deck.cards[item["index"]]
        view["current"] = dict(question=card["question"], topic=card["topic"], kind=card["kind"], choices=item["choices"])
    return view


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
    card = deck.cards[item["index"]]
    correct = item["choices"][data.choice] == card["answer"]
    game.answers = [*game.answers, dict(correct=correct, answer=card["answer"], explanation=card["explanation"])]
    if deck.user_id == user.id:
        record(db, user, deck, item["index"], "good" if correct else "again")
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
