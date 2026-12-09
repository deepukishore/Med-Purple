import base64
from datetime import date, datetime, timedelta, timezone
from io import BytesIO
import json as json_codec
from types import SimpleNamespace
from uuid import uuid4
from zipfile import ZipFile

import httpx
import pytest
from fastapi import HTTPException
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject

from app.core.config import settings
from app.core.database import SessionLocal
from app.models import RecallRound
from app.services import recall_ai, recall_source
from app.services.recall_schedule import schedule, weak_cards

API = "/api/v1/recall"
SOURCE = ("Spacing study sessions across several days gives learners a chance to recall an idea "
          "after a delay. A practice quiz gives feedback about what to study next.")


def test_ingestion(monkeypatch):
    def extract_file(filename, data):
        return recall_source.extract(recall_source.Material(title="Unit", filename=filename,
                                     file_data=base64.b64encode(data).decode()))

    stream = BytesIO()
    with ZipFile(stream, "w") as doc:
        doc.writestr("word/document.xml", f'<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>{SOURCE}</w:t></w:r></w:p></w:body></w:document>')
    assert extract_file("notes.docx", stream.getvalue()) == SOURCE
    writer = PdfWriter()
    writer.add_blank_page(width=600, height=800)
    page = writer.add_blank_page(width=600, height=800)
    font = DictionaryObject({NameObject("/Type"): NameObject("/Font"), NameObject("/Subtype"): NameObject("/Type1"),
                             NameObject("/BaseFont"): NameObject("/Helvetica")})
    page[NameObject("/Resources")] = DictionaryObject({NameObject("/Font"): DictionaryObject({NameObject("/F1"): font})})
    content = DecodedStreamObject()
    content.set_data(f"BT /F1 10 Tf 20 700 Td ({SOURCE}) Tj ET".encode())
    page[NameObject("/Contents")] = writer._add_object(content)
    stream = BytesIO()
    writer.write(stream)
    assert extract_file("notes.pdf", stream.getvalue()) == SOURCE
    material = recall_source.Material(title="PDF", filename="notes.pdf", file_data=base64.b64encode(stream.getvalue()).decode())
    source, original = recall_source.import_source(material)
    assert original == stream.getvalue()
    assert recall_source.locate(source, SOURCE[:18]) == {"page":2, "offset":0}
    track = SimpleNamespace(language_code="en", fetch=lambda: [SimpleNamespace(text="Introduction.", start=0),
                                                               SimpleNamespace(text=SOURCE, start=24.8)])
    monkeypatch.setattr(recall_source.YouTubeTranscriptApi, "list", lambda self, identifier: [track])
    source, _ = recall_source.import_source(recall_source.Material(title="Lecture", youtube_url="https://youtu.be/abcdefghijk"))
    assert source["text"] == "Introduction. " + SOURCE
    assert recall_source.locate(source, SOURCE[:18])["url"].endswith("v=abcdefghijk&t=24s")
    with pytest.raises(HTTPException):
        recall_source.video_id("https://example.com/watch?v=abcdefghijk")
    with pytest.raises(HTTPException):
        extract_file("bad.docx", b"invalid")


def test_generate_and_follow_up(authenticated, monkeypatch):
    client, headers, _ = authenticated
    cards = [dict(topic="Spacing", kind=k, question=f"Study question {i}?", transfer_question=f"Apply concept {i} after a delay?", answer="Practice",
                  distractors=["Wait", "Skip", "Guess"], explanation="Review after a delay.", evidence=SOURCE[:30])
             for i, k in enumerate(["recall", "comparison", "cause and effect", "spot the mistake", "recall"])]
    podcast = [dict(speaker=s, text="Practice after a delay. " * 45) for s in ["Tutor", "Student"]]
    calls = []

    def provider(url, *, headers, json: dict, timeout):
        calls.append(json)
        name = json["response_format"]["json_schema"]["name"]
        assert json["response_format"]["json_schema"]["strict"] is True
        if name == "DeckContent":
            result = dict(cards=cards, podcast=podcast)
        else:
            history = json_codec.loads(json["messages"][1]["content"])["conversation"]
            result = dict(understood=bool(history), feedback="Consider the delay.", evidence=SOURCE[:30],
                          missing=[] if history else ["Why the delay matters"],
                          follow_up="" if history else "Why wait between sessions?")
        return httpx.Response(200, request=httpx.Request("POST", url), json={"choices": [
            {"message": {"content": json_codec.dumps(result)}}]})

    monkeypatch.setattr(settings, "openai_api_key", "test")
    monkeypatch.setattr(recall_ai.httpx, "post", provider)
    payload = dict(title="Spacing", text=SOURCE, request_id=str(uuid4()))
    created = client.post(API + "/decks", headers=headers, json=payload)
    assert created.status_code == 201, created.text
    deck = API + "/decks/" + created.json()["id"]
    assert client.post(API + "/decks", headers=headers, json=payload).json() == created.json()
    assert len(calls) == 1
    for version in range(2):
        result = client.post(deck + "/teach", headers=headers,
                             json=dict(index=0, version=version, reply="Practice again after a delay."))
        assert result.status_code == 200, result.text
        assert result.json()["dialogue"][-1]["grade"]["understood"] == bool(version)
    assert len(client.get(deck, headers=headers).json()["progress"]["0"]["dialogue"]) == 2
    assert client.post(deck + "/rate", headers=headers, json=dict(index=0, version=0, rating="easy")).status_code == 409
    cards[0]["evidence"] = "fabricated quotation"
    assert client.post(API + "/decks", headers=headers, json={**payload, "request_id":str(uuid4())}).status_code == 502


def test_weakest_topics_and_spaced_intervals():
    day = date(2026, 11, 1)
    state = schedule({}, "good", day)
    assert state["interval"] == 1
    assert schedule(state, "good", day)["repetitions"] == 1
    state = schedule(state, "good", day + timedelta(days=1))
    assert state["interval"] == 6
    assert schedule(state, "good", day + timedelta(days=7))["interval"] == 15
    assert schedule(state, "again", day + timedelta(days=7))["interval"] == 0
    deck = SimpleNamespace(cards=[dict(topic=str(i)) for i in range(5)],
                           progress={str(i):schedule({}, r, day) for i, r in enumerate(["easy","again","hard","good","easy"])})
    assert weak_cards(deck) == [1]


def test_rounds_cram_challenge_and_rewards(authenticated):
    client, headers, _ = authenticated
    deck = API + "/decks/" + client.post(API + "/sample", headers=headers).json()["id"]
    assert client.post(deck + "/rounds", headers=headers, json={"mode":"cram"}).status_code == 409
    client.post(deck + "/rate", headers=headers, json=dict(index=0, version=0, rating="hard")).raise_for_status()
    cram = client.post(deck + "/rounds", headers=headers, json={"mode":"cram"}).json()
    assert cram["total"] == 1
    assert 895 < (datetime.fromisoformat(cram["deadline"]) - datetime.now(timezone.utc)).total_seconds() <= 900
    details = client.get(deck, headers=headers).json()
    assert cram["current"]["question"] == details["cards"][0]["question"]
    wrong = next(i for i, c in enumerate(cram["current"]["choices"]) if c != details["cards"][0]["answer"])
    retried = client.post(API + "/rounds/" + cram["id"] + "/answer", headers=headers, json=dict(position=0,choice=wrong)).json()
    assert retried["total"] == 2 and retried["last"]["correct"] is False

    commute = client.post(deck + "/rounds", headers=headers, json={"mode":"commute"}).json()
    assert commute["total"] == 5
    game = client.post(deck + "/rounds", headers=headers, json={"mode":"challenge"}).json()
    guest = client.post("/api/v1/auth/guest", headers={"X-Client":"native"}).json()
    other = {"Authorization":"Bearer " + guest["access_token"]}
    assert client.get(deck, headers=other).status_code == 404
    challenge = API + "/challenges/" + game["challenge"]
    joined = client.post(challenge + "/join", headers=other).json()
    assert game["current"] == joined["current"]
    assert joined == client.post(challenge + "/join", headers=other).json()
    path = API + "/rounds/" + joined["id"]
    assert client.get(path, headers=headers).status_code == 404
    for i in range(5):
        card = next(c for c in details["cards"] if c["question"] == joined["current"]["question"])
        payload = dict(position=i, choice=joined["current"]["choices"].index(card["answer"]))
        joined = client.post(path + "/answer", headers=other, json=payload).json()
        assert client.post(path + "/answer", headers=other, json=payload).json() == joined
    assert joined["done"] and joined["score"] == 5 and joined["xp"] == 20
    assert client.get(challenge, headers=other).json()["players"][0]["me"]
    stats = client.get(API, headers=other).json()
    assert stats["xp"] == 20 and stats["streak"] == 1 and stats["decks"] == []
    with SessionLocal() as db:
        db.get(RecallRound, game["id"]).deadline = datetime.now(timezone.utc) - timedelta(seconds=1)
        db.commit()
    expired = client.post(API + "/rounds/" + game["id"] + "/answer", headers=headers, json=dict(position=0,choice=0)).json()
    assert expired["expired"] and expired["position"] == 0
