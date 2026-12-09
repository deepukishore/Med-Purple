import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../context/AppContext";
import useData from "../hooks/useData";
import Button from "../components/Button";
import s from "./Atlas.module.css";

function Room({ id }) {
  const [room, setRoom] = useState(null),
    [error, fail] = useState(""),
    [busy, setBusy] = useState(false),
    [checks, setChecks] = useState([]),
    [time, tick] = useState(0);
  const generation = useRef(0),
    offset = useRef(0);
  function accept(r) {
    offset.current = Date.parse(r.server_time) - Date.now();
    setRoom(r);
    tick(Date.now() + offset.current);
    fail("");
  }
  useEffect(() => {
    let active = true,
      timer;
    async function poll() {
      const token = generation.current;
      try {
        const r = await api.get("/stations/" + id);
        if (active && token === generation.current) accept(r);
      } catch (e) {
        if (active) fail(e.message);
      } finally {
        if (active) timer = setTimeout(poll, 1500);
      }
    }
    poll();
    const clock = setInterval(() => tick(Date.now() + offset.current), 500);
    return () => {
      active = false;
      clearTimeout(timer);
      clearInterval(clock);
    };
  }, [id]);
  async function act(path, body = {}) {
    setBusy(true);
    generation.current++;
    try {
      const r = await api.post("/stations/" + id + "/" + path, body);
      generation.current++;
      accept(r);
    } catch (e) {
      fail(e.message);
    } finally {
      setBusy(false);
    }
  }
  const seconds = Math.max(
    0,
    Math.ceil((Date.parse(room?.deadline) - time) / 1000),
  );
  return (
    <>
      {error && <p role="alert">{error} · Reconnecting…</p>}
      {room && (
        <>
          <small>{room.editorial}</small>
          <h2>{room.title}</h2>
          {room.role && (
            <p>
              Your role ·{" "}
              <strong>
                {room.role === "patient" ? "Simulated patient" : "Candidate"}
              </strong>
            </p>
          )}
          {room.phase === "invited" ? (
            <Button disabled={busy} onClick={() => act("join")}>
              Join as simulated patient
            </Button>
          ) : (
            <>
              {room.brief && (
                <section className={s.sheet}>
                  <h3>
                    {room.role === "patient"
                      ? "Private patient brief"
                      : "Candidate task"}
                  </h3>
                  <p>{room.brief}</p>
                </section>
              )}
              {room.phase === "waiting" && (
                <>
                  <label>
                    Classmate invitation
                    <input
                      readOnly
                      value={window.location.href}
                      onFocus={(e) => e.target.select()}
                    />
                  </label>
                  <p>
                    {room.joined
                      ? "Both classmates have joined."
                      : "Waiting for a simulated patient."}{" "}
                    Practise together in person or on your own call.
                  </p>
                  {room.role === "candidate" && (
                    <Button
                      disabled={busy || !room.joined}
                      onClick={() => act("start")}
                    >
                      Start four-minute station
                    </Button>
                  )}
                </>
              )}
              {room.phase === "active" && (
                <>
                  <h2 role="timer">
                    {Math.floor(seconds / 60)}:
                    {String(seconds % 60).padStart(2, "0")}
                  </h2>
                  <Button disabled={busy} onClick={() => act("finish")}>
                    Finish encounter
                  </Button>
                </>
              )}
              {room.phase === "feedback" && room.role === "candidate" && (
                <p>Waiting for your classmate’s feedback.</p>
              )}
              {room.checklist && (
                <section className={s.sheet}>
                  <h3>Feedback checklist</h3>
                  {room.checklist.map((v, i) =>
                    room.feedback ? (
                      <p key={v}>
                        <strong>
                          {room.feedback[i] ? "✓ Observed" : "— Unobserved"}
                        </strong>{" "}
                        · {v}
                      </p>
                    ) : (
                      <label key={v}>
                        <span>
                          <input
                            type="checkbox"
                            checked={checks.includes(i)}
                            onChange={(e) =>
                              setChecks(
                                e.target.checked
                                  ? [...checks, i]
                                  : checks.filter((c) => c !== i),
                              )
                            }
                          />{" "}
                          {v}
                        </span>
                      </label>
                    ),
                  )}
                  {!room.feedback && (
                    <Button
                      disabled={busy}
                      onClick={() =>
                        act("feedback", {
                          observed: room.checklist.map((_, i) =>
                            checks.includes(i),
                          ),
                        })
                      }
                    >
                      Share feedback
                    </Button>
                  )}
                </section>
              )}
            </>
          )}
        </>
      )}
    </>
  );
}
export default function PairedStation() {
  const [params, set] = useSearchParams(),
    id = params.get("room"),
    list = useData("/stations");
  const [busy, working] = useState(false),
    [error, fail] = useState("");
  return (
    <main className={s.paper}>
      <p className={s.kicker}>Clinical lab</p>
      <h1>Paired clinical practice</h1>
      {id ? (
        <Room key={id} id={id} />
      ) : (
        <>
          <h2>Opening a clinical history</h2>
          <p>
            One candidate, one simulated patient. Invite a classmate for a
            four-minute encounter and a shared feedback checklist.
          </p>
          <p>Fictional teaching case · Awaiting clinical editorial review</p>
          <Button
            disabled={busy}
            onClick={async () => {
              working(true);
              try {
                const r = await api.post("/stations", {});
                set({ room: r.id });
              } catch (e) {
                fail(e.message);
              } finally {
                working(false);
              }
            }}
          >
            Create invitation
          </Button>
          {list.data?.map((r) => (
            <button
              className={s.choice}
              key={r.id}
              onClick={() => set({ room: r.id })}
            >
              Resume as {r.role} · {r.phase}
            </button>
          ))}
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </main>
  );
}
