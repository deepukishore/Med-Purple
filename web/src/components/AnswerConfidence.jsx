import { useState, useEffect, useRef } from "react";
import Button from "./Button";
import s from "../pages/Studio.module.css";

export default function AnswerConfidence({ value, onChange, disabled }) {
  return (
    <div role="group" aria-label="Answer confidence" className={s.row}>
      <span>How confident are you?</span>
      {["sure", "guessed"].map((option) => (
        <Button
          small
          key={option}
          disabled={disabled}
          aria-pressed={value === option}
          variant={value === option ? "primary" : "secondary"}
          onClick={() => onChange(option)}
        >
          {option === "sure" ? "Sure" : "Guessed"}
        </Button>
      ))}
    </div>
  );
}

export function ConfidenceFeedback({ result }) {
  const [draft, setDraft] = useState(""),
    [reveal, setReveal] = useState(false);
  const field = useRef(null);
  useEffect(() => {if(result.follow_up) field.current?.focus({preventScroll:true});},[result.follow_up]);
  if (result.correct && result.confidence === "guessed")
    return (
      <p>Correct on a guess. {result.review_due ? "Next review · "+new Date(result.review_due+"T12:00:00").toLocaleDateString(undefined,{dateStyle:"long"}) : "Saved for review."}</p>
    );
  if (!result.follow_up) return null;
  return (
    <section className={s.form}>
      <h3>Try the same concept again</h3>
      <label>
        {result.follow_up}
        <textarea ref={field}
          value={draft}
          maxLength={2500}
          onChange={(e) => setDraft(e.target.value)}
        />
      </label>
      {reveal ? (
        <p>
          <strong>Compare your reasoning</strong> {result.explanation}
        </p>
      ) : (
        <Button
          small
          variant="secondary"
          disabled={!draft.trim()}
          onClick={() => setReveal(true)}
        >
          Compare with the explanation
        </Button>
      )}
    </section>
  );
}
