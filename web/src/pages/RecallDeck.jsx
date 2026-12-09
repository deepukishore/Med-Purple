import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../context/AppContext";
import useData from "../hooks/useData";
import Button from "../components/Button";
import SourceCitation from "../components/SourceCitation";
import { ErrorState, PageSkeleton } from "../components/States";
import s from "./Studio.module.css";

function Podcast({ turns, startQuiz, busy }) {
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [error, setError] = useState("");
  const token = useRef(0);
  const engine = window.speechSynthesis;
  useEffect(
    () => () => {
      token.current++;
      engine?.cancel();
    },
    [engine],
  );
  function stop() {
    token.current++;
    engine.cancel();
    setPlaying(false);
  }
  function play() {
    const generation = ++token.current;
    setError("");
    setPlaying(true);
    function speak(index) {
      if (generation !== token.current) return;
      setPosition(index);
      if (index === turns.length) {
        setPlaying(false);
        return;
      }
      const line = turns[index];
      const segments = line.text.match(
        /[^.!?。！？]+[.!?。！？]*|[.!?。！？]+/g,
      ) || [line.text];
      function segment(n) {
        if (generation !== token.current) return;
        if (n === segments.length) {
          speak(index + 1);
          return;
        }
        const utterance = new SpeechSynthesisUtterance(segments[n]);
        utterance.pitch = line.speaker === "Tutor" ? 0.95 : 1.1;
        utterance.onend = () => segment(n + 1);
        utterance.onerror = () => {
          if (generation === token.current) {
            setPlaying(false);
            setError(
              "Audio is unavailable. Read the transcript below and take the quiz.",
            );
          }
        };
        engine.speak(utterance);
      }
      segment(0);
    }
    speak(position === turns.length ? 0 : position);
  }
  const minutes = Math.max(
    1,
    Math.round(
      turns.reduce((sum, line) => sum + line.text.split(/\s+/).length, 0) / 140,
    ),
  );
  return (
    <section className={s.panel + " " + s.stack}>
      <h2>Commute mode</h2>
      <p className={s.muted}>
        About {minutes} min · followed by five tap questions
      </p>
      {engine ? (
        <div className={s.row}>
          <Button onClick={playing ? stop : play}>
            {playing
              ? "Stop audio"
              : position === turns.length
                ? "Listen again"
                : position
                  ? "Resume audio"
                  : "Play conversation"}
          </Button>
          {playing && (
            <span>
              {turns[position]?.speaker} · turn {position + 1} of {turns.length}
            </span>
          )}
        </div>
      ) : (
        <p>
          Audio playback is unavailable in this browser. You can read the
          conversation below.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      <details>
        <summary>Read transcript</summary>
        {turns.map((line, i) => (
          <p className={s.text} key={i}>
            <strong>{line.speaker}</strong> {line.text}
          </p>
        ))}
      </details>
      {position === turns.length && (
        <p role="status">Audio complete. Test what you remember.</p>
      )}
      <Button
        disabled={busy}
        onClick={() => {
          if (engine) stop();
          startQuiz();
        }}
      >
        Start five-question quiz
      </Button>
    </section>
  );
}

export default function RecallDeck({ id }) {
  const data = useData("/recall/decks/" + id);
  const navigate = useNavigate();
  const [mode, setMode] = useState("");
  const [queue, setQueue] = useState([]);
  const [index, setIndex] = useState(0);
  const [revealed, reveal] = useState(false);
  const [reply, setReply] = useState("");
  const [updates, setUpdates] = useState({});
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const [notice, setNotice] = useState("");
  if (data.error)
    return <ErrorState message={data.error} onRetry={data.reload} />;
  if (!data.data) return <PageSkeleton />;
  const deck = data.data;
  const card = deck.cards[index];
  const serverState = deck.progress[index] || {};
  const state =
    (updates[index]?.version || 0) > (serverState.version || 0)
      ? updates[index]
      : serverState;
  const dialogue = state.dialogue || [];
  const flagged = Object.entries(deck.progress).filter(([, progress]) => progress.flag);
  async function act(work) {
    setBusy(true);
    setFailure("");
    try {
      await work();
    } catch (error) {
      setFailure(error.message);
      if (error.status === 409) data.reload();
    } finally {
      setBusy(false);
    }
  }
  function round(kind) {
    act(async () => {
      const game = await api.post("/recall/decks/" + id + "/rounds", {
        mode: kind,
      });
      navigate("/recall?round=" + game.id);
    });
  }
  function answer(action, payload) {
    act(async () => {
      const result = await api.post(
        "/recall/decks/" + id + "/" + action,
        { index, version: state.version || 0, ...payload },
        { timeoutMs: 105000 },
      );
      setUpdates((old) => ({ ...old, [index]: result }));
      data.reload();
      if (action === "teach") {
        setReply("");
        return;
      }
      const left = queue.slice(1);
      setQueue(left);
      setIndex(left[0] ?? index);
      reveal(false);
      setNotice("Next review for this card: " + result.due);
    });
  }
  function switchMode(next) {
    setFailure("");
    setNotice("");
    setReply("");
    reveal(false);
    setMode(next);
    if (next === "review") {
      setQueue(deck.due);
      setIndex(deck.due[0] ?? 0);
    }
  }
  return (
    <>
      <header className={s.head}>
        <div>
          <h1>{deck.title}</h1>
          <p>
            {deck.total} cards · {deck.scheduled} due · {deck.due.length-deck.scheduled} new · {deck.mastery}%
            mastered
          </p>
        </div>
        <progress aria-label="Deck mastery" max="100" value={deck.mastery} />
      </header>
      {failure && (
        <p role="alert" className={s.error}>
          {failure}
        </p>
      )}
      {mode && (
        <div>
          <Button
            small
            disabled={busy}
            variant="ghost"
            onClick={() => switchMode("")}
          >
            All study modes
          </Button>
        </div>
      )}
      {!mode && (
        <div className={s.grid}>
          {[
            [
              "Spaced recall",
              "Recall each answer, then rate how hard it was.",
              deck.due.length ? (deck.scheduled?"Review cards":"Study starter cards") : "All caught up",
              () => switchMode("review"),
              !deck.due.length,
            ],
            [
              "Exam questions",
              "Test each concept and read the reasoning behind the answer.",
              "Start quiz",
              () => round("quiz"),
            ],
            [
              "Teach-back tutor",
              deck.ai_enabled
                ? "Explain a concept in plain language and work through follow-up questions."
                : "Enable OpenAI on the server to get feedback on your explanation.",
              "Teach a concept",
              () => switchMode("teach"),
              !deck.ai_enabled,
            ],
            [
              "Exam tomorrow",
              deck.weak_count
                ? deck.weak_count +
                  " cards from your weakest topics. Up to 15 minutes."
                : "Miss a question or rate a card Hard to build your drill.",
              "Drill weak concepts",
              () => round("cram"),
              !deck.weak_count,
            ],
            [
              "Commute mode",
              "Listen to your material as a conversation, then take a five-question quiz.",
              "Open audio",
              () => switchMode("audio"),
            ],
            [
              "Class challenge",
              "Share five questions by invite link. Each player gets two minutes.",
              "Start challenge",
              () => round("challenge"),
            ],
          ].map(([title, body, label, click, disabled]) => (
            <article className={s.card} key={title}>
              <h2>{title}</h2>
              <p>{body}</p>
              <div className={s.row}>
                <Button small disabled={busy || disabled} onClick={click}>
                  {label}
                </Button>
              </div>
            </article>
          ))}
        </div>
      )}
      {mode === "audio" && (
        <Podcast
          turns={deck.podcast}
          busy={busy}
          startQuiz={() => round("commute")}
        />
      )}
      {!mode && flagged.length > 0 && (
        <details className={s.panel}>
          <summary>Flagged questions ({flagged.length})</summary>
          {flagged.map(([key, progress]) => <article key={key} className={s.stack}>
            <h3>{deck.cards[key].question}</h3>
            <p><strong>{progress.flag.reason}</strong> {progress.flag.note}</p>
            <SourceCitation deck={id} index={Number(key)} quote={deck.cards[key].evidence}
              location={deck.cards[key].location} flag={progress.flag} onSaved={data.reload} />
          </article>)}
        </details>
      )}
      {mode === "review" && (
        <section className={s.review}>
          {notice && <p role="status">{notice}</p>}
          {queue.length ? (
            <>
              <span className={s.muted}>
                {card.topic} · {queue.length} remaining
              </span>
              <h2>{card.question}</h2>
              {revealed ? (
                <>
                  <strong className={s.answer}>{card.answer}</strong>
                  <p>{card.explanation}</p>
                  <SourceCitation key={index} deck={id} index={index} quote={card.evidence} location={card.location} flag={state.flag} onSaved={data.reload} />
                  <div className={s.row}>
                    {["again", "hard", "good", "easy"].map((rating) => (
                      <Button
                        disabled={busy}
                        key={rating}
                        variant="secondary"
                        onClick={() => answer("rate", { rating })}
                      >
                        {rating[0].toUpperCase() + rating.slice(1)}
                      </Button>
                    ))}
                  </div>
                </>
              ) : (
                <Button onClick={() => reveal(true)}>Reveal answer</Button>
              )}
            </>
          ) : (
            <h2>Review complete</h2>
          )}
        </section>
      )}
      {mode === "teach" && (
        <section className={s.panel + " " + s.form}>
          <label>
            Concept
            <select
              value={index}
              disabled={busy}
              onChange={(e) => {
                setIndex(Number(e.target.value));
                setReply("");
                setFailure("");
              }}
            >
              {deck.cards.map((c, i) => (
                <option key={i} value={i}>
                  {i + 1}. {c.topic} · {c.question}
                </option>
              ))}
            </select>
          </label>
          <details key={index}>
            <summary>Read the source passage</summary>
            <SourceCitation deck={id} index={index} quote={card.evidence} location={card.location} flag={state.flag} onSaved={data.reload} />
          </details>
          <h2>{card.question}</h2>
          {dialogue.map(({ reply: previous, grade }, i) => (
            <article className={s.card} key={i}>
              <p>
                <strong>You</strong> {previous}
              </p>
              <p>
                <strong>Tutor</strong> {grade.feedback}
              </p>
              {!!grade.missing.length && (
                <div>
                  <strong>Points to revisit</strong>
                  <ul>
                    {grade.missing.map((point, j) => (
                      <li key={j}>{point}</li>
                    ))}
                  </ul>
                </div>
              )}
              <SourceCitation deck={id} index={index} quote={grade.evidence} location={grade.location} allowFlag={false} />
              <strong>
                {grade.understood ? "Concept understood" : grade.follow_up}
              </strong>
            </article>
          ))}
          <label>
            {!dialogue.length
              ? "Explain how this works in simple terms."
              : dialogue.at(-1).grade.understood
                ? "Try a fresh explanation"
                : "Answer the follow-up in your own words"}
            <textarea
              maxLength={2500}
              value={reply}
              onChange={(e) => setReply(e.target.value)}
            />
          </label>
          <Button
            disabled={busy || reply.trim().length < 2}
            onClick={() => answer("teach", { reply: reply.trim() })}
          >
            {busy ? "Reading your explanation…" : "Get tutor feedback"}
          </Button>
        </section>
      )}
    </>
  );
}
