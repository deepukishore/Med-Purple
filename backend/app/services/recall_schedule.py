"""SM-2 daily scheduling and concept-level selection for generated decks."""
from collections import defaultdict
from datetime import timedelta
from math import ceil


def schedule(previous, rating, today):
    quality = {"again": 1, "hard": 3, "good": 4, "easy": 5}[rating]
    ease = previous.get("ease", 2.5)
    repetitions = previous.get("repetitions", 0)
    interval = previous.get("interval", 0)
    day = today.isoformat()
    # A same-day quiz and teach-back are evidence for weakness, but should
    # not count as two successful spaced repetitions.
    if quality < 3:
        repetitions, interval = 0, 0
    elif previous.get("day") != day or not repetitions:
        interval = 1 if repetitions == 0 else 6 if repetitions == 1 else ceil(interval * ease)
        interval = min(interval, 3650)
        repetitions += 1
    if previous.get("day") != day or quality < 3:
        gap = 5 - quality
        ease = max(1.3, ease + 0.1 - gap * (0.08 + 0.02 * gap))
    return {**previous, "confidence": None, "confident_miss": False, "ease": round(ease, 2), "repetitions": repetitions,
            "interval": interval, "day": day, "due": (today + timedelta(days=interval)).isoformat(),
            "recent": [*previous.get("recent", []), quality][-5:],
            "version": previous.get("version", 0) + 1}


def mastered(state):
    return state.get("repetitions", 0) >= 2 and state["recent"][-1] >= 4


def weak_cards(deck):
    topics = defaultdict(list)
    candidates = defaultdict(list)
    for index, card in enumerate(deck.cards):
        topic = card["topic"].strip().casefold()
        state = deck.progress.get(str(index), {})
        recent = state.get("recent", [])
        if recent:
            topics[topic].extend(recent)
            if min(recent) <= 3 and recent[-1] < 5 and not mastered(state):
                candidates[topic].append(index)
    if not candidates:
        return []
    ranked = sorted(candidates, key=lambda topic: (
        not any(deck.progress[str(i)].get("confident_miss") for i in candidates[topic]),
        sum(topics[topic]) / len(topics[topic]), topic))
    return [i for topic in ranked[:ceil(len(topics) / 5)] for i in candidates[topic]]
