import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../context/AppContext";
import useData from "../hooks/useData";
import Button from "./Button";
import { ErrorState, PageSkeleton } from "./States";
import s from "../pages/Atlas.module.css";
function Plan({ initial }) {
  const [saved, setSaved] = useState(initial),
    [date, setDate] = useState(initial.date),
    [text, setText] = useState(initial.topics.map((r) => r.name).join("\n"));
  const [busy, working] = useState(false),
    [error, fail] = useState("");
  async function store(topics) {
    working(true);
    fail("");
    try {
      const d = await api.put("/syllabus", { date, topics });
      setSaved(d);
      setText(d.topics.map((r) => r.name).join("\n"));
    } catch (e) {
      fail(e.message);
    } finally {
      working(false);
    }
  }
  return (
    <section className={s.paper}>
      <p className={s.kicker}>Exam preparation</p>
      <h1>My syllabus</h1>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          store(
            text
              .split(/\r?\n/)
              .map((t) => t.trim())
              .filter(Boolean)
              .map(
                (name) =>
                  saved.topics.find(
                    (r) => r.name.toLowerCase() === name.toLowerCase(),
                  ) || { name },
              ),
          );
        }}
      >
        <label>
          Exam date
          <input
            type="date"
            value={date}
            required
            onChange={(e) => setDate(e.target.value)}
          />
        </label>
        <label>
          Topics, one per line
          <textarea
            rows={4}
            maxLength={48000}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </label>
        <Button type="submit" disabled={busy}>
          Save syllabus
        </Button>
      </form>
      {error && <p role="alert">{error}</p>}
      {saved.topics.map((row) => (
        <article key={row.name} className={s.sheet}>
          <small>{row.status}</small>
          <h2>{row.name}</h2>
          {row.match && (
            <Link to={"/mcqs?set=5&topic=" + encodeURIComponent(row.match)}>
              Practise {row.match}
            </Link>
          )}
          <label>
            Study material for {row.name}
            <select
              value={row.match || ""}
              disabled={busy}
              onChange={(e) =>
                store(
                  saved.topics.map((r) =>
                    r === row ? { ...r, match: e.target.value || null } : r,
                  ),
                )
              }
            >
              <option value="">Unlinked</option>
              {saved.materials.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </label>
        </article>
      ))}
    </section>
  );
}
export default function Syllabus() {
  const d = useData("/syllabus");
  return d.data ? (
    <Plan initial={d.data} />
  ) : d.error ? (
    <ErrorState message={d.error} onRetry={d.reload} />
  ) : (
    <PageSkeleton />
  );
}
