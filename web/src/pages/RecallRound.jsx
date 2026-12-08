import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import Button from "../components/Button";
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
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const [now, setNow] = useState(Date.now);
  const game = latest || session.data;
  useEffect(() => {
    if (!game?.deadline || game.done) return;
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [game?.deadline, game?.done]);
  async function choose(choice) {
    setBusy(true);
    setFailure("");
    try {
      const next = await api.post("/recall/rounds/" + id + "/answer", {
        position: game.position,
        choice,
      });
      setLatest(next);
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
              {game.score} correct · {game.position} of {game.total} answered ·{" "}
              {game.xp} completion XP
            </p>
          </>
        )}
        {result && (
          <div className={s.stack} role="status">
            <strong>{result.correct ? "Correct" : "Review this answer"}</strong>
            <div className={s.answer}>{result.answer}</div>
            <p>{result.explanation}</p>
            {!over && (
              <Button onClick={() => setFeedback(null)}>Next question</Button>
            )}
          </div>
        )}
        {!over && !feedback && (
          <>
            <span className={s.muted}>
              Question {game.position + 1} of {game.total} ·{" "}
              {game.current.topic} · {game.current.kind}
            </span>
            <h2>{game.current.question}</h2>
            <div className={s.stack}>
              {game.current.choices.map((option, i) => (
                <Button
                  variant="secondary"
                  key={i}
                  disabled={busy}
                  onClick={() => choose(i)}
                >
                  {option}
                </Button>
              ))}
            </div>
          </>
        )}
        {over && <Button to="/recall">Return to decks</Button>}
      </section>
      {game.challenge && <Scoreboard code={game.challenge} />}
    </>
  );
}
