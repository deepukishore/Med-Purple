from datetime import timedelta
from uuid import NAMESPACE_URL, uuid5
from sqlalchemy import select

from app.models import Question, RecallDeck
from app.services.progress import local_today
from app.services.recall_schedule import schedule


BANK_FOLLOW_UP = {
    "q01": "Trace a drop of blood from the left ventricle to the body. Which vessel does it enter first?",
    "q02": "Why does the sinoatrial node normally set the pace for the rest of the heart?",
    "q03": "How would you distinguish ventricular depolarization from repolarization on an ECG?",
    "q04": "Trace blood from the left atrium into the next chamber. Which valve must it cross?",
    "q05": "A diagram labels only the glomerular capillaries as the entire renal corpuscle. What is missing?",
    "q06": "Follow newly formed filtrate out of the capsule. Which tubule does it reach before the loop?",
    "q07": "If the oxygen partial pressures on either side of a membrane become equal, what happens to net diffusion?",
    "q08": "Two membranes have the same surface area and pressure gradient. Why could gas move more slowly across one?",
    "q09": "A classmate labels a myelinating cell in the brain as a Schwann cell. How would you correct the label?",
    "q10": "Which resident cell would you expect to clear cellular debris from nervous tissue?",
    "q11": "Why does a fall in red cell count reduce the blood's oxygen-carrying capacity?",
    "q12": "Which abundant plasma protein helps retain water within blood vessels through colloid osmotic pressure?",
}


def foundation_card(q):
    return dict(question_id=q.id, topic=q.topic, kind="recall", question=q.stem, transfer_question=BANK_FOLLOW_UP.get(q.id),
                answer=q.options[q.correct_index], distractors=[v for i, v in enumerate(q.options) if i != q.correct_index],
                explanation=q.explanation, evidence=q.explanation, location={"url": q.source_url})


def foundation_deck(user, questions, sampler=False):
    key = "recall-sampler:" if sampler else "mcq-revision:"
    cards = [foundation_card(q) for q in questions]
    podcast = [turn for c in cards for turn in (
        dict(speaker="Student", text=c["question"]), dict(speaker="Tutor", text=c["explanation"]))]
    return RecallDeck(id=str(uuid5(NAMESPACE_URL, key + user.id)), user_id=user.id,
                      title="Foundation library sampler" if sampler else "Question bank review",
                      cards=cards, progress={}, podcast=podcast, source=" ".join(c["evidence"] for c in cards))


def quiz_state(previous, correct, confidence, today):
    guessed = confidence == "guessed"
    rating = "again" if not correct else ("hard" if guessed else "good")
    state = schedule(previous, rating, today)
    state["confidence"] = confidence
    state["confident_miss"] = not correct and confidence == "sure"
    if guessed and correct:
        state.update(repetitions=0, interval=1, due=(today + timedelta(days=1)).isoformat())
    return state


def bank_review(db, user, question, correct, confidence):
    identifier = str(uuid5(NAMESPACE_URL, "mcq-revision:" + user.id))
    deck = db.scalar(select(RecallDeck).where(RecallDeck.id == identifier).with_for_update())
    if not deck:
        if correct and confidence != "guessed":
            return
        deck = foundation_deck(user, db.scalars(select(Question).order_by(Question.id)).all())
        db.add(deck)
        db.flush()
    index = next((i for i, card in enumerate(deck.cards) if card.get("question_id") == question.id), None)
    if index is None:
        index = len(deck.cards)
        deck.cards = [*deck.cards, foundation_card(question)]
        deck.source += " " + question.explanation
    key = str(index)
    state = quiz_state(deck.progress.get(key, {}), correct, confidence, local_today(user))
    deck.progress = {**deck.progress, key: state}
    return state["due"]


def follow_up(selected, answer):
    return f"A classmate chose “{selected}”. What feature of the concept rules that out and supports “{answer}”?"
