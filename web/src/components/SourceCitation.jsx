import { useEffect, useRef, useState } from "react";
import { api } from "../context/AppContext";
import useData from "../hooks/useData";
import Button from "./Button";
import { ErrorState, PageSkeleton } from "./States";
import s from "../pages/Studio.module.css";

export function SourceReader({ params }) {
  const id = encodeURIComponent(params.get("source"));
  const index = Number(params.get("card"));
  const page = Math.max(0, Number(params.get("page")) || 0);
  const source = useData("/recall/decks/" + id + "/source?index=" + index);
  const [pdf, setPdf] = useState(""),
    [error, setError] = useState("");
  const mark = useRef(null);
  useEffect(() => {
    if (!page || !source.data) return;
    let active = true,
      url;
    api
      .blob("/recall/decks/" + id + "/pdf")
      .then((blob) => {
        if (active) {
          url = URL.createObjectURL(blob);
          setPdf(url + "#page=" + page);
        }
      })
      .catch((e) => active && setError(e.message));
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [id, page, source.data]);
  useEffect(() => {
    if (!page) mark.current?.scrollIntoView({ block: "center" });
  }, [source.data, page]);
  if (source.error)
    return <ErrorState message={source.error} onRetry={source.reload} />;
  if (!source.data) return <PageSkeleton />;
  const { title, text, quote } = source.data;
  const start = params.has("offset")
    ? Array.from(text).slice(0, Number(params.get("offset"))).join("").length
    : text.indexOf(quote);
  const end = start + (Number(params.get("length")) || quote.length);
  return (
    <section className={s.panel + " " + s.stack}>
      <h1>{title}</h1>
      {page > 0 && (
        <>
          <h2>PDF page {page}</h2>
          {pdf && (
            <>
              <a href={pdf} target="_blank" rel="noreferrer">
                Open original PDF at page {page}
              </a>
              <iframe
                title={"Original PDF, page " + page}
                src={pdf}
                style={{ width: "100%", height: "65vh", border: 0 }}
              />
            </>
          )}
          {error && <p role="alert">{error}</p>}
        </>
      )}
      <h2>Source passage</h2>
      <p className={s.text}>
        {start >= 0 && start < text.length ? (
          <>
            {text.slice(page ? Math.max(0, start - 250) : 0, start)}
            <mark ref={mark}>{text.slice(start, end)}</mark>
            {text.slice(end, page ? end + 250 : undefined)}
          </>
        ) : (
          text
        )}
      </p>
    </section>
  );
}

export default function SourceCitation({
  deck,
  index,
  quote,
  location = {},
  flag,
  onSaved,
  allowFlag = true,
}) {
  const [open, setOpen] = useState(false),
    [saved, setSaved] = useState(flag);
  const [reason, setReason] = useState(flag?.reason || "Ambiguous wording"),
    [note, setNote] = useState(flag?.note || "");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const query = new URLSearchParams({
    source: deck,
    card: index,
    length: quote.trim().split(/\s+/u).join(" ").length,
  });
  if (location.offset != null) query.set("offset", location.offset);
  if (location.page) query.set("page", location.page);
  const label = location.page
    ? "PDF page " + location.page
    : location.seconds != null
      ? "Video at " +
        Math.floor(location.seconds / 60) +
        ":" +
        String(location.seconds % 60).padStart(2, "0")
      : location.url
        ? "Textbook source"
        : "Saved source passage";
  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      setSaved(
        await api.put("/recall/decks/" + deck + "/flag", {
          index,
          reason,
          note,
        }),
      );
      setOpen(false);
      onSaved?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className={s.stack}>
      <a
        href={location.url || "/recall?" + query}
        target="_blank"
        rel="noreferrer"
      >
        <q>{quote}</q> · {label} ↗
      </a>
      {allowFlag && (
        <div>
          <Button small variant="ghost" onClick={() => setOpen(!open)}>
            {saved ? "Flag saved · edit" : "Flag this question"}
          </Button>
        </div>
      )}
      {open && (
        <form className={s.form} onSubmit={submit}>
          <label>
            Reason
            <select value={reason} onChange={(e) => setReason(e.target.value)}>
              <option>Ambiguous wording</option>
              <option>Unsupported answer</option>
            </select>
          </label>
          <label>
            Details (optional)
            <textarea
              value={note}
              maxLength={1000}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
          {error && <p role="alert">{error}</p>}
          <Button type="submit" disabled={busy}>
            Save flag
          </Button>
        </form>
      )}
    </div>
  );
}
