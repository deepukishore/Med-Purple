import { ReviewDiagram } from "../components/DiagramSpotters";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import Button from "../components/Button";
import AnswerConfidence, {
  ConfidenceFeedback,
} from "../components/AnswerConfidence";
import SourceCitation from "../components/SourceCitation";
import { ErrorState, PageSkeleton } from "../components/States";
import { api } from "../context/AppContext";
import useData from "../hooks/useData";
import s from "./Studio.module.css";

function Scoreboard({ code }) {
  const board = useData("/recall/challenges/" + code);
  useEffect(() => {
    const timer = setInterval(board.reload, 8000);
    return () => clearInterval(timer);
  }, [board.reload]);
  if (board.error)
    return <ErrorState message={board.error} onRetry={board.reload} />;
  return (
    <section className={s.panel + " " + s.stack}>
      <h2>Challenge standings</h2>
      <label>
        Invite link
        <input
          readOnly
          aria-label="Invite link"
          value={
            window.location.origin +
            "/recall?challenge=" +
            encodeURIComponent(code)
          }
          onFocus={(e) => e.target.select()}
        />
      </label>
      <ol>
        {board.data?.players.map((p, i) => (
          <li key={i}>
            <strong>
              {p.name}
              {p.me ? " (you)" : ""}
            </strong>{" "}
            · {p.score}/5 · {p.done ? "Finished" : "Playing"}
          </li>
        ))}
      </ol>
    </section>
  );
}

export function Challenge({ code }) {
  const board = useData("/recall/challenges/" + code);
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function join() {
    setBusy(true);
    setError("");
    try {
      const game = await api.post("/recall/challenges/" + code + "/join");
      navigate("/recall?round=" + game.id);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  if (board.error)
    return <ErrorState message={board.error} onRetry={board.reload} />;
  if (!board.data) return <PageSkeleton />;
  return (
    <section className={s.review}>
      <h1>{board.data.title}</h1>
      <p>Five questions. Your two-minute timer starts when you join.</p>
      {error && <p role="alert">{error}</p>}
      <Button onClick={join} disabled={busy}>
        {board.data.players.some((p) => p.me)
          ? "Open my round"
          : "Join challenge"}
      </Button>
    </section>
  );
}

export default function RecallRound({ id }) {
  const session = useData("/recall/rounds/" + id);
  const [latest, setLatest] = useState(null);
  const [feedback, setFeedback] = useState(null);
  const [selected, setSelected] = useState(null),
    [confidence, setConfidence] = useState(null);
  const [response, setResponse] = useState(""),
    [revealed, setRevealed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const [now, setNow] = useState(Date.now);
  const [answered, setAnswered] = useState(null);
  const prompt = useRef(null);
  const game = latest || session.data;
  useEffect(() => {
    if (!game?.deadline || game.done) return;
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [game?.deadline, game?.done]);
  async function submit(payload) {
    setBusy(true);
    setFailure("");
    try {
      const next = await api.post("/recall/rounds/" + id + "/answer", {
        position: game.position,
        ...payload,
      });
      setAnswered(game.current);
      setLatest(next);

      setConfidence(null);
      setResponse("");
      setRevealed(false);
      setFeedback(next.position > game.position ? next.last : null);
    } catch (e) {
      setFailure(e.message);
    } finally {
      setBusy(false);
    }
  }
  if (!game && session.error)
    return <ErrorState message={session.error} onRetry={session.reload} />;
  if (!game) return <PageSkeleton />;
  const seconds = game.deadline
    ? Math.max(0, Math.ceil((Date.parse(game.deadline) - now) / 1000))
    : null;
  const over = game.done || seconds === 0;
  const result = feedback || (over ? game.last : null);
  const current = feedback ? answered : game.current;
  function advance() {
    setSelected(null);
    setFeedback(null);
    setAnswered(null);
    requestAnimationFrame(() => prompt.current?.focus({ preventScroll: true }));
  }
  return (
    <>
      <header className={s.head}>
        <div>
          <h1>{game.title}</h1>
          <p>
            {
              {
                quiz: "Deck quiz",
                challenge: "Class challenge",
                commute: "Commute quiz",
                cram: "Exam tomorrow",
                ten: "Mixed practice",
              }[game.mode]
            }
          </p>
        </div>
        {seconds !== null && !game.done && (
          <span className={s.chip}>
            {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}{" "}
            remaining
          </span>
        )}
      </header>
      {game.sequence && (
        <ol className={s.sequence} aria-label="Session activities">
          {game.sequence.map((item, i) => (
            <li
              key={i}
              aria-current={i === game.position && !over ? "step" : undefined}
            >
              {item.result ? "✓ " : ""}
              {item.label}
            </li>
          ))}
        </ol>
      )}
      <section className={s.review}>
        {failure && (
          <p role="alert" className={s.error}>
            {failure}
          </p>
        )}
        {over && (
          <>
            <h2>
              {game.expired || (!game.done && seconds === 0)
                ? "Time is up"
                : "Round complete"}
            </h2>
            <p>
              {game.score}{" "}
              {game.mode === "ten" ? "correct or recalled" : "correct"} ·{" "}
              {game.position} of {game.total} completed · {game.xp} completion
              XP
            </p>
          </>
        )}
        {(!over || feedback) && current && (
          <>
            <span className={s.muted}>
              {game.mode === "ten" ? "Activity" : "Question"}{" "}
              {game.position + (feedback ? 0 : 1)} of {game.total} ·{" "}
              {current.topic} · {current.kind}
            </span>
            <h2 tabIndex={-1} ref={prompt}>
              {current.question}
            </h2>
            {current.visual && (
              <ReviewDiagram
                visual={current.visual}
                reveal={revealed || !!feedback}
              />
            )}
            {["flashcard", "viva"].includes(current.activity) ? (
              feedback ? null : (
                <div className={s.form}>
                  {current.activity === "viva" && (
                    <label>
                      Explain the concept in your own words
                      <textarea
                        value={response}
                        maxLength={2500}
                        disabled={revealed}
                        onChange={(e) => setResponse(e.target.value)}
                      />
                    </label>
                  )}
                  {!revealed ? (
                    <Button
                      disabled={current.activity === "viva" && !response.trim()}
                      onClick={() => setRevealed(true)}
                    >
                      Reveal reference answer
                    </Button>
                  ) : (
                    <>
                      <p className={s.answer}>{current.reference}</p>
                      <div className={s.row}>
                        <Button
                          disabled={busy || !!feedback}
                          onClick={() =>
                            submit({ rating: "again", explanation: response })
                          }
                        >
                          Need more practice
                        </Button>
                        <Button
                          disabled={busy || !!feedback}
                          onClick={() =>
                            submit({ rating: "good", explanation: response })
                          }
                        >
                          Recalled it
                        </Button>
                      </div>
                    </>
                  )}
                </div>
              )
            ) : (
              <div className={s.stack}>
                {current.choices.map((option, i) => (
                  <Button
                    variant={selected === i ? "primary" : "secondary"}
                    aria-pressed={selected === i}
                    key={i}
                    disabled={busy || !!feedback}
                    onClick={() =>
                      game.mode === "challenge"
                        ? submit({ choice: i })
                        : setSelected(i)
                    }
                  >
                    {option}
                  </Button>
                ))}
                {game.mode !== "challenge" && !feedback && (
                  <>
                    <AnswerConfidence
                      value={confidence}
                      onChange={setConfidence}
                      disabled={busy || !!feedback}
                    />
                    <Button
                      disabled={busy || selected === null}
                      onClick={() => submit({ choice: selected, confidence })}
                    >
                      Check answer
                    </Button>
                  </>
                )}
              </div>
            )}
          </>
        )}
        {result && (
          <div className={s.stack} role="status">
            <strong>
              {result.self_rated
                ? "Review saved"
                : result.correct
                  ? "Correct"
                  : "Review this answer"}
            </strong>
            <div className={s.answer}>{result.answer}</div>
            <p>{result.explanation}</p>
            <ConfidenceFeedback key={game.position} result={result} />
            {result.citation && (
              <SourceCitation key={game.position} {...result.citation} />
            )}
            {!over && <Button onClick={advance}>Next question</Button>}
          </div>
        )}
        {over && game.sequence && (
          <div className={s.stack}>
            <h3>Needs another look</h3>
            {game.sequence
              .filter((i) => i.result && !i.result.correct)
              .map((i, n) => (
                <details key={n}>
                  <summary>{i.question}</summary>
                  <p>{i.result.answer}</p>
                  {i.result.selected && (
                    <p>Your choice · {i.result.selected}</p>
                  )}
                  {i.result.response && (
                    <p>Your response · {i.result.response}</p>
                  )}
                  <p>{i.result.explanation}</p>
                </details>
              ))}
            {!game.sequence.some((i) => i.result && !i.result.correct) && (
              <p>No misses among your completed activities.</p>
            )}
          </div>
        )}
        {over && <Button to="/recall">Return to decks</Button>}
      </section>
      {game.challenge && <Scoreboard code={game.challenge} />}
    </>
  );
}
