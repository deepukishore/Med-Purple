import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import useData from "../hooks/useData";
import { api } from "../context/AppContext";
import Button from "./Button";
import { ErrorState, PageSkeleton } from "./States";
import { createRequestId } from "../utils/requestId";
import s from "../pages/Studio.module.css";

export default function TenMinutePreview() {
  const plan = useData("/recall/ten"),
    navigate = useNavigate(),
    request = useRef(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  if (plan.error)
    return <ErrorState message={plan.error} onRetry={plan.reload} />;
  if (!plan.data) return <PageSkeleton />;
  async function start() {
    setBusy(true);
    setError("");
    request.current ??= createRequestId();
    try {
      const result = await api.post("/recall/ten", {
        version: plan.data.version,
        request_id: request.current,
      });
      navigate("/recall?round=" + result.id);
    } catch (e) {
      setError(e.message);
      if (e.status === 409) {
        request.current = null;
        plan.reload();
      }
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className={s.panel + " " + s.stack}>
      <h1>Your ten-minute session</h1>
      <p>
        {plan.data.sample
          ? "Try the foundation sampler with this study session."
          : "Selected from your study history and review schedule."}{" "}
        The timer starts when you begin.
      </p>
      <ol>
        {plan.data.items.map((item, i) => (
          <li key={i} className={s.text}>
            <strong>{item.label}</strong> · {item.title}
            <br />
            {item.question}
          </li>
        ))}
      </ol>
      {error && <p role="alert">{error}</p>}
      <Button disabled={busy || plan.loading} onClick={start}>
        Start this session
      </Button>
    </section>
  );
}
