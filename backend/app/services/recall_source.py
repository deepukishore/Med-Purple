import base64
import binascii
import re
from io import BytesIO
from pathlib import Path
from urllib.parse import parse_qs, urlparse
from uuid import UUID
from zipfile import BadZipFile, ZipFile

from defusedxml import ElementTree
from fastapi import HTTPException
from pydantic import BaseModel, Field, model_validator
from pypdf import PdfReader
from requests import Session
from youtube_transcript_api import YouTubeTranscriptApi

MAX_BYTES = 5 * 1024 * 1024
MAX_TEXT = 60000


class Material(BaseModel):
    request_id: UUID | None = None
    title: str = Field(min_length=1, max_length=150)
    text: str = Field(default="", max_length=MAX_TEXT)
    filename: str = Field(default="", max_length=255)
    file_data: str = Field(default="", max_length=4 * ((MAX_BYTES + 2) // 3))
    youtube_url: str = Field(default="", max_length=2000)

    @model_validator(mode="after")
    def single_source(self):
        if not self.title.strip() or sum(map(bool, [self.text.strip(), self.file_data, self.youtube_url])) != 1:
            raise ValueError("Enter a title and one source.")
        return self


def video_id(url):
    parsed = urlparse(url)
    host = parsed.hostname
    path = parsed.path.strip("/").split("/")
    value = ""
    if parsed.scheme in ("http", "https"):
        if host == "youtu.be" and len(path) == 1:
            value = path[0]
        elif host in ("youtube.com", "www.youtube.com", "m.youtube.com"):
            if path == ["watch"]:
                value = parse_qs(parsed.query).get("v", [""])[0]
            elif len(path) == 2 and path[0] in ("shorts", "embed", "live"):
                value = path[1]
    if not re.fullmatch(r"[A-Za-z0-9_-]{11}", value):
        raise HTTPException(422, "Enter a YouTube video link.")
    return value


class CaptionSession(Session):
    def request(self, *args, **kwargs):
        kwargs["timeout"] = (5, 12)
        return super().request(*args, **kwargs)


def caption_parts(url):
    identifier = video_id(url)
    try:
        with CaptionSession() as session:
            available = list(YouTubeTranscriptApi(http_client=session).list(identifier))
            track = next((t for t in available if t.language_code.startswith("en")), None)
            selected = track or available[0]
            return [(segment.text, {"seconds": int(segment.start)} if hasattr(segment, "start") else {})
                    for segment in selected.fetch()]
    except Exception as exc:
        raise HTTPException(422, "Captions could not be retrieved. Paste the transcript or choose another video.") from exc


def word_text(stream):
    with ZipFile(stream) as archive:
        info = archive.getinfo("word/document.xml")
        if info.file_size > 12 * 1024 * 1024:
            raise HTTPException(413, "Choose a smaller chapter.")
        root = ElementTree.fromstring(archive.read(info))
        ns = {"w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main"}
        return "\n".join("".join(n.text or "" for n in p.findall(".//w:t", ns))
                         for p in root.findall(".//w:p", ns))


def file_parts(material):
    try:
        data = base64.b64decode(material.file_data, validate=True)
        if len(data) > MAX_BYTES:
            raise HTTPException(413, "Choose a file under 5 MB.")
        stream = BytesIO(data)
        extension = Path(material.filename).suffix.lower()
        if extension == ".docx":
            return [(word_text(stream), {})], None
        if extension == ".txt":
            return [(data.decode("utf-8-sig"), {})], None
        if extension == ".pdf":
            doc = PdfReader(stream)
            if doc.is_encrypted:
                raise HTTPException(422, "Upload an unlocked copy of the PDF.")
            if len(doc.pages) > 150:
                raise HTTPException(413, "Upload a chapter of 150 pages or fewer.")
            pages = []
            length = 0
            for number, page in enumerate(doc.pages, 1):
                page_text = page.extract_text() or ""
                length += len(page_text)
                if length > MAX_TEXT:
                    raise HTTPException(413, "Choose a chapter under 60,000 characters.")
                pages.append((page_text, {"page": number}))
            return pages, data
        raise HTTPException(415, "Choose a PDF, DOCX, or UTF-8 text file.")
    except HTTPException:
        raise
    except (BadZipFile, binascii.Error, ValueError, KeyError, OSError) as exc:
        raise HTTPException(422, "This file could not be read. Export a fresh copy or paste the text.") from exc
    except Exception as exc:
        raise HTTPException(422, "This document could not be parsed. Try pasting its text.") from exc


def import_source(material):
    original = None
    if material.youtube_url:
        parts = caption_parts(material.youtube_url)
    elif material.file_data:
        parts, original = file_parts(material)
    else:
        parts = [(material.text, {})]
    chunks, locations = [], []
    offset = 0
    for raw, location in parts:
        chunk = " ".join(raw.split())
        if chunk:
            locations.append({"offset": offset, **location})
            chunks.append(chunk)
            offset += len(chunk) + 1
    source = " ".join(chunks)
    if len(source) < 80:
        raise HTTPException(422, "Provide at least 80 characters of readable notes. Scanned pages need OCR first.")
    if len(source) > MAX_TEXT:
        raise HTTPException(413, "Choose a chapter under 60,000 characters.")
    return {"text": source, "locations": locations,
            "video_id": video_id(material.youtube_url) if material.youtube_url else None}, original


def extract(material):
    return import_source(material)[0]["text"]


def source_text(source):
    return source if isinstance(source, str) else source["text"]


def locate(source, quote):
    text = source_text(source)
    position = text.find(" ".join(quote.split()))
    if position < 0 or not quote.strip():
        return {}
    if isinstance(source, dict):
        for location in reversed(source["locations"]):
            if location["offset"] <= position:
                if "page" in location:
                    return {"page": location["page"], "offset": position}
                if "seconds" in location and source.get("video_id"):
                    return {"url": f"https://www.youtube.com/watch?v={source['video_id']}&t={location['seconds']}s",
                            "seconds": location["seconds"]}
                break
    return {"offset": position}
