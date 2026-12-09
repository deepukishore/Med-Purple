import { useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ArrowRight, Stack } from "@phosphor-icons/react";
import { api } from "../context/AppContext";
import useData from "../hooks/useData";
import usePageMeta from "../hooks/usePageMeta";
import { createRequestId } from "../utils/requestId";
import Button from "../components/Button";
import { ErrorState, PageSkeleton } from "../components/States";
import RecallDeck from "./RecallDeck";
import TenMinutePreview from "../components/TenMinutePreview";
import {SourceReader} from "../components/SourceCitation";
import RecallRound, { Challenge } from "./RecallRound";
import s from "./Studio.module.css";

function readFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () =>
      reject(new Error("The selected file could not be opened."));
    reader.onload = () => resolve(reader.result.split(",")[1]);
    reader.readAsDataURL(file);
  });
}

function Library() {
  const library = useData("/recall");
  const navigate = useNavigate();
  const [kind, setKind] = useState("notes");
  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [url, setUrl] = useState("");
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState("");
  const [failure, setFailure] = useState("");
  const requestId = useRef(null);
  async function create(event, sample = false) {
    event.preventDefault();
    setBusy(sample ? "sample" : "generate");
    setFailure("");
    try {
      let result;
      if (sample) {
        result = await api.post("/recall/sample");
      } else {
        let source;
        if (kind === "file") {
          if (!file || file.size > 5 * 1024 * 1024)
            throw Error("Choose a document of 5 MB or less.");
          source = { filename: file.name, file_data: await readFile(file) };
        } else {
          source = kind === "notes" ? { text: notes } : { youtube_url: url };
        }
        requestId.current ??= createRequestId();
        result = await api.post(
          "/recall/decks",
          { title, ...source, request_id: requestId.current },
          { timeoutMs: 160000 },
        );
      }
      navigate("/recall?deck=" + result.id);
    } catch (error) {
      setFailure(error.message);
    } finally {
      setBusy("");
    }
  }
  if (library.error)
    return <ErrorState message={library.error} onRetry={library.reload} />;
  if (!library.data) return <PageSkeleton />;
  const { decks, xp, streak, ai_enabled } = library.data;
  return (
    <>
      <header className={s.head}>
        <div>
          <h1>Recall studio</h1>
          <p>
            Turn a lecture into questions, then teach the hardest concepts back.
          </p>
        </div>
        <span className={s.chip}>
          {streak} day streak · {xp} XP
        </span>
      </header>
      <div className={s.two}>
        <form
          className={s.panel + " " + s.form + " " + s.importForm}
          onSubmit={create}
          onChange={() => {
            requestId.current = null;
          }}
        >
          <h2>Make a study deck</h2>
          <label>
            Deck name
            <input
              maxLength={150}
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Week 4 physiology"
            />
          </label>
          <label>
            Study material
            <select value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="notes">Pasted notes</option>
              <option value="file">PDF, Word or text file</option>
              <option value="youtube">YouTube captions</option>
            </select>
          </label>
          {kind === "notes" && (
            <label>
              Lecture notes
              <textarea
                required
                minLength={80}
                maxLength={60000}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Paste a passage of at least 80 characters"
              />
            </label>
          )}
          {kind === "file" && (
            <label>
              Document · up to 5 MB
              <input
                required
                type="file"
                accept=".pdf,.docx,.txt"
                onChange={(e) => setFile(e.target.files[0])}
              />
            </label>
          )}
          {kind === "youtube" && (
            <label>
              Video link
              <input
                required
                type="url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://www.youtube.com/watch?v=…"
              />
            </label>
          )}
          <p className={s.muted}>
            {ai_enabled
              ? "Generating sends the extracted text to OpenAI. Use study material free of patient identifiers."
              : "Custom decks and AI teach-back need an OpenAI key on the server. You can practice now with the foundation sampler."}
          </p>
          <Button disabled={!!busy || !ai_enabled} type="submit">
            {busy === "generate" ? "Reading and generating…" : "Generate deck"}
          </Button>
          {failure && (
            <p role="alert" className={s.error}>
              {failure}
            </p>
          )}
        </form>
        <section
          className={s.panel + " " + s.stack}
          style={{ alignSelf: "start" }}
        >
          <div className={s.sectionHead}>
            <h2>Your decks</h2>
            <Stack size={24} />
          </div>
          {decks.length === 0 && (
            <p className={s.muted}>
              Your first deck will appear here with its review schedule.
            </p>
          )}
          {decks.map((deck) => (
            <article className={s.stack} key={deck.id}>
              <Button variant="secondary" to={"/recall?deck=" + deck.id}>
                {deck.title} <ArrowRight size={16} />
              </Button>
              <span className={s.muted}>
                {deck.scheduled} due · {deck.due.length-deck.scheduled} new · {deck.total} cards · {deck.mastery}%
                mastered
              </span>
              <progress
                aria-label={deck.title + " mastery"}
                max="100"
                value={deck.mastery}
              />
            </article>
          ))}
          <Button
            variant="ghost"
            disabled={!!busy}
            onClick={(e) => create(e, true)}
          >
            {busy === "sample" ? "Opening…" : "Open foundation sampler"}
          </Button>
        </section>
      </div>
    </>
  );
}

export default function RecallStudio() {
  usePageMeta("Recall studio");
  const [params] = useSearchParams();
  const deck = params.get("deck"),
    round = params.get("round"),
    challenge = params.get("challenge");
  return (
    <div className={s.page}>
      {(round || challenge || deck) && (
        <div>
          <Button to="/recall" small variant="secondary">
            Back to decks
          </Button>
        </div>
      )}
      {params.has("source") ? <SourceReader key={params.toString()} params={params} /> : params.get("session") === "ten" ? <TenMinutePreview /> : round ? (
        <RecallRound key={round} id={round} />
      ) : challenge ? (
        <Challenge key={challenge} code={challenge} />
      ) : deck ? (
        <RecallDeck key={deck} id={deck} />
      ) : (
        <Library />
      )}
    </div>
  );
}
