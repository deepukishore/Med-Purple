import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import useData from "../hooks/useData";
import { api } from "../context/AppContext";
import Button from "../components/Button";
import AnswerConfidence from "../components/AnswerConfidence";
import { ErrorState, PageSkeleton } from "../components/States";
import { createRequestId } from "../utils/requestId";
import s from "./Atlas.module.css";

const countLabel = (n) => `Retry ${n} mistake${n === 1 ? "" : "s"}`;
export function NotebookAction() {
  const { data } = useData("/notebook");
  return data?.eligible.length ? (
    <Button to="/notebook?retry=1">{countLabel(data.eligible.length)}</Button>
  ) : (
    <Button variant="secondary" to="/notebook">
      Mistake notebook
    </Button>
  );
}
function Outcome({ entry }) {
  return (
    <p>
      <strong>{entry.selected}</strong> · {entry.correct ? "Correct" : "Missed"}{" "}
      ·{" "}
      {entry.confidence === "sure"
        ? "Sure"
        : entry.confidence === "guessed"
          ? "Guessed"
          : "Confidence unrecorded"}
      <br />
      <small>{new Date(entry.date).toLocaleString()}</small>
    </p>
  );
}
export default function Notebook() {
  const data = useData("/notebook"),
    [params, setParams] = useSearchParams();
  const [queue, setQueue] = useState([]),
    [selected, choose] = useState(null),
    [confidence, rate] = useState(null);
  const [result, setResult] = useState(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const request = useRef(null),
    anchor = useRef(null);
  const item = queue[0];
  function begin(ids) {
    anchor.current = ids[0];
    setQueue(
      ids
        .map((id) => data.data.entries.find((e) => e.id === id))
        .filter(Boolean),
    );
    request.current = createRequestId();
    choose(null);
    rate(null);
    setResult(null);
  }
  useEffect(() => {
    if (params.has("retry") && data.data) {
      begin(data.data.eligible);
      setParams({}, { replace: true });
    }
  }, [params, data.data, setParams]);
  async function check() {
    if (busy || selected === null) return;
    setBusy(true);
    setError("");
    try {
      setResult(
        await api.post("/mcqs/" + item.question_id + "/answer", {
          retry_of: item.id,
          selected_index: selected,
          confidence,
          request_id: request.current,
        }),
      );
      data.reload();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  function next() {
    if (queue.length > 1) {
      setQueue(queue.slice(1));
      request.current = createRequestId();
      choose(null);
      rate(null);
      setResult(null);
    } else {
      setQueue([]);
      requestAnimationFrame(() => {
        const el = document.getElementById(anchor.current);
        el?.focus({ preventScroll: true });
        el?.scrollIntoView({ block: "center" });
      });
    }
  }
  if (!data.data)
    return data.error ? (
      <ErrorState message={data.error} onRetry={data.reload} />
    ) : (
      <PageSkeleton />
    );
  return (
    <main className={s.paper}>
      <p className={s.kicker}>Exam preparation</p>
      <h1>Mistake notebook</h1>
      {error && <p role="alert">{error}</p>}
      {item ? (
        <section className={s.sheet}>
          <small>
            {item.variant && !item.retries.length
              ? "New question on this concept"
              : "Repeat question"}{" "}
            · {item.topic}
          </small>
          <h2>{item.variant || item.stem}</h2>
          {item.options.map((v, i) => (
            <button
              key={v}
              className={s.choice}
              aria-pressed={selected === i}
              disabled={busy || !!result}
              onClick={() => choose(i)}
            >
              {v}
            </button>
          ))}
          {!result ? (
            <>
              <AnswerConfidence
                value={confidence}
                onChange={rate}
                disabled={busy}
              />
              <Button onClick={check} disabled={busy || selected === null}>
                Check retry
              </Button>
            </>
          ) : (
            <div role="status">
              <h3>
                {result.correct ? "Correct" : "Review the answer"} ·{" "}
                {item.answer}
              </h3>
              <p>{result.explanation}</p>
              <Button onClick={next}>
                {queue.length > 1 ? "Next mistake" : "Return to notebook"}
              </Button>
            </div>
          )}
        </section>
      ) : (
        <>
          {data.data.eligible.length > 0 && (
            <Button onClick={() => begin(data.data.eligible)}>
              {countLabel(data.data.eligible.length)}
            </Button>
          )}
          {!data.data.entries.length && (
            <section>
              <p>
                Your missed questions will appear here after you answer a quiz.
              </p>
              <Button to="/mcqs">Start your first quiz</Button>
            </section>
          )}
          {data.data.entries.map((e) => (
            <article id={e.id} key={e.id} tabIndex={-1} className={s.sheet}>
              <small>{e.topic}</small>
              <h2>{e.stem}</h2>
              <Outcome entry={e} />
              <p>
                <strong>{e.answer}</strong> · {e.explanation}
              </p>
              <a href={e.source} target="_blank" rel="noreferrer">
                Read the source
              </a>
              <label>
                Why I missed it
                <select
                  defaultValue={e.reason || ""}
                  onChange={async (ev) => {
                    const el = ev.target;
                    el.disabled = true;
                    try {
                      await api.put("/notebook/" + e.id + "/reason", {
                        reason: el.value,
                      });
                      data.reload();
                    } catch (err) {
                      setError(err.message);
                      el.value = e.reason || "";
                    } finally {
                      el.disabled = false;
                    }
                  }}
                >
                  {[
                    "",
                    "Mixed up two terms",
                    "Misread the question",
                    "Forgot the concept",
                    "Guessed",
                  ].map((v) => (
                    <option key={v} value={v}>
                      {v || "Choose a reason"}
                    </option>
                  ))}
                </select>
              </label>
              {e.retries.map((r, i) => (
                <div className={s.thread} key={r.id}>
                  <small>Retry {i + 1}</small>
                  <h3>{e.variant || e.stem}</h3>
                  <Outcome entry={r} />
                </div>
              ))}
            </article>
          ))}
        </>
      )}
    </main>
  );
}
