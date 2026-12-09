import { useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { api } from "../context/AppContext";
import useData from "../hooks/useData";
import { createRequestId } from "../utils/requestId";
import Button from "./Button";
import { HeartPlate } from "./HeartPlate";
import { ErrorState, PageSkeleton } from "./States";
import s from "../pages/Atlas.module.css";

function shuffle(items) {
  const order = [...items];
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}
function Practical({ structures }) {
  const { state } = useLocation(),
    engine = useRef(null),
    lock = useRef(false),
    request = useRef(null);
  const [order, setOrder] = useState(() => shuffle(structures)),
    [history, setHistory] = useState([]);
  const [mode, setMode] = useState("heart-3d"),
    [pick, setPick] = useState(null),
    [result, setResult] = useState(null),
    [focus, setFocus] = useState("target");
  const [alternate, setAlternate] = useState(false);
  const [missed, setMissed] = useState(false),
    [draft, setDraft] = useState(""),
    [reference, showReference] = useState(false);
  const [busy, setBusy] = useState(false),
    [error, fail] = useState("");
  const target = order[history.length],
    chosen = structures.find((v) => v.id === pick);
  const compared = result && !result.correct && focus === "both";
  const primary = result ? (focus === "choice" ? chosen : target) : chosen;
  const labels = result ? (compared ? [target, chosen] : [primary]) : [];
  function choose(id) {
    if (result || lock.current) return;
    setPick(id);
    request.current = null;
  }
  async function submit() {
    if (lock.current || !pick || result) return;
    lock.current = true;
    setBusy(true);
    fail("");
    request.current ??= createRequestId();
    try {
      const r = await api.post("/spotters/attempt", {
        request_id: request.current,
        target: target.id,
        answer: pick,
        mode,
      });
      setResult(r);
      if (!r.correct) setMissed(true);
      setFocus("target");
    } catch (e) {
      fail(e.message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function clear() {
    setPick(null);
    setResult(null);
    setDraft("");
    showReference(false);
    request.current = null;
    setFocus("target");
  }
  function retry() {
    clear();
    setAlternate((v) => !v);
    engine.current?.rotate(0.92, 0.12);
    engine.current?.wake();
  }
  function finish(recalled) {
    setHistory([
      ...history,
      {
        id: target.id,
        name: target.name,
        located: !missed && result.correct,
        recalled,
        mode,
      },
    ]);
    setMissed(false);
    clear();
  }
  if (!target)
    return (
      <section className={s.paper}>
        <p className={s.kicker}>Practical complete</p>
        <h1>Heart spotter results</h1>
        <p>
          {history.filter((h) => h.located).length} of {history.length} located
          on the first try
        </p>
        {history.map((h) => (
          <p key={h.id}>
            {h.name} · {h.located ? "Located" : "Missed"} ·{" "}
            {h.recalled ? "Function recalled" : "Function needs practice"}
          </p>
        ))}
        <Button
          onClick={() => {
            setOrder(shuffle(structures));
            setHistory([]);
          }}
        >
          Rehearse again
        </Button>
      </section>
    );
  return (
    <main className={s.plate}>
      <div className={s.mast}>
        <strong>Practical atlas</strong>
        <span>
          Structure {history.length + 1} of {order.length}
        </span>
      </div>
      <div className={s.practical}>
        <div>
          <h1>The human heart</h1>
          <HeartPlate
            alternate={alternate}
            engine={engine}
            initialView={state?.view}
            structures={structures}
            onPick={choose}
            onMode={setMode}
            selected={primary?.id}
            compare={compared ? chosen.id : null}
            labels={labels}
            frameKey={result ? focus : null}
          />
        </div>
        <section className={s.notes}>
          <small className={s.kicker}>
            {result ? "Answer review" : "Identification"}
          </small>
          <h2>
            {result
              ? result.correct
                ? "Correctly located"
                : "Compare your selection"
              : "Locate the " + target.name.toLowerCase()}
          </h2>
          {!result ? (
            <>
              <p>Select a region on the specimen, then check your choice.</p>
              <label>
                Structure selection
                <select
                  value={pick || ""}
                  disabled={busy}
                  onChange={(e) => choose(e.target.value)}
                >
                  <option value="">Choose a numbered region</option>
                  {structures.map((v, i) => (
                    <option key={v.id} value={v.id}>
                      Region {i + 1}
                    </option>
                  ))}
                </select>
              </label>
              <Button disabled={!pick || busy} onClick={submit}>
                {busy ? "Saving…" : "Check structure"}
              </Button>
            </>
          ) : (
            <>
              <div role="status">
                <p>
                  <strong>Target · {target.name}</strong>
                  <br />
                  {target.description} {target.clinical_note}
                </p>
                {!result.correct && (
                  <p className={s.thread}>
                    <strong>Your choice · {chosen.name}</strong>
                    <br />
                    {chosen.description}
                    <br />
                    <small>Target added to review.</small>
                  </p>
                )}
              </div>
              <a href={target.source_url} target="_blank" rel="noreferrer">
                OpenStax · Heart anatomy ↗
              </a>
              {!result.correct && (
                <>
                  <div className={s.row}>
                    {[
                      ["both", "Compare both"],
                      ["choice", "Focus on my choice"],
                      ["target", "Focus on target"],
                    ].map(([v, t]) => (
                      <button
                        className={s.tool}
                        key={v}
                        aria-pressed={focus === v}
                        onClick={() => setFocus(v)}
                      >
                        {t}
                      </button>
                    ))}
                  </div>
                  <Button onClick={retry}>Retry from another angle</Button>
                </>
              )}
              <details open={result.correct || undefined}>
                <summary>Rehearse the function</summary>
                <label>
                  Explain its function
                  <textarea
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                  />
                </label>
                {!reference ? (
                  <Button
                    variant="secondary"
                    disabled={!draft.trim()}
                    onClick={() => showReference(true)}
                  >
                    Check the reference
                  </Button>
                ) : (
                  <>
                    <p>
                      {target.description} {target.clinical_note}
                    </p>
                    <div className={s.row}>
                      <Button onClick={() => finish(true)}>Recalled it</Button>
                      <Button variant="secondary" onClick={() => finish(false)}>
                        Needs practice
                      </Button>
                    </div>
                  </>
                )}
              </details>
            </>
          )}
          {error && <p role="alert">{error}</p>}
        </section>
      </div>
    </main>
  );
}
export default function HeartSpotters() {
  const data = useData("/anatomy");
  return data.data ? (
    <Practical structures={data.data.structures} />
  ) : data.error ? (
    <ErrorState message={data.error} onRetry={data.reload} />
  ) : (
    <PageSkeleton />
  );
}
