import { useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  BookOpen,
  Brain,
  Lightning,
  Notebook,
  Target,
} from "@phosphor-icons/react";
import usePageMeta from "../hooks/usePageMeta";
import useData from "../hooks/useData";
import { api } from "../context/AppContext";
import Syllabus from "../components/Syllabus";
import Button from "../components/Button";
import TiltCard from "../components/TiltCard";
import s from "./FeatureHub.module.css";

const tracks = ["NEET PG","USMLE","FMGE"];
const pyqs = [
  ["2025", "Anatomy", "Axillary artery branches", "3 min"],
  ["2024", "Medicine", "Approach to metabolic acidosis", "5 min"],
  ["2023", "Pharmacology", "Beta blocker contraindications", "4 min"],
  ["2022", "Pathology", "Nephrotic syndrome patterns", "6 min"],
];
const revision = [
  ["Cushing reflex", "Raised ICP causes hypertension, bradycardia and irregular respiration."],
  ["Starling forces", "Net filtration = hydrostatic pressure minus oncotic pressure across the capillary."],
  ["Anion gap", "Na⁺ − (Cl⁻ + HCO₃⁻); use it to uncover unmeasured anions."],
];

export default function ExamPrep() {
  usePageMeta("Exam prep", "A focused workspace for NEET PG, USMLE and FMGE preparation.");
  const [track, setTrack] = useState(() => localStorage.getItem("mp:exam-track") || "NEET PG");
  const [year, setYear] = useState("All years");
  const [subject, setSubject] = useState("All subjects");
  const [revealed, setRevealed] = useState(null);
  const [practice, setPractice] = useState("");
  const { data: featureState } = useData("/features");
  useEffect(() => {
    if (!featureState) return;
    if (tracks.includes(featureState.exam_track)) setTrack(featureState.exam_track);
  }, [featureState]);
  useEffect(() => localStorage.setItem("mp:exam-track", track), [track]);
  function chooseTrack(value) {
    setTrack(value);
    api.patch("/features", { exam_track: value }).catch(() => {});
  }
  const visiblePyqs = useMemo(
    () => pyqs.filter((item) => (year === "All years" || item[0] === year) && (subject === "All subjects" || item[1] === subject)),
    [year, subject],
  );
  return (
    <div className={s.page}>
      <section className={s.hero}>
        <div>
          <span className={s.eyebrow}>YOUR EXAM, YOUR DAILY EDGE</span>
          <h1>Prep that remembers where you get stuck.</h1>
          <p>One home for your target track, weak areas, previous year questions and the mistakes worth revisiting.</p>
        </div>
        <div className={s.heroActions}>
          <Button to="/notebook" variant="white" small><Notebook size={17} /> Mistake notebook</Button>
          <Button to="/planner" variant="secondary" small>Open planner <ArrowRight size={16} /></Button>
        </div>
      </section>
      <div className={s.trackPicker} aria-label="Choose exam track">
        {tracks.map((name) => <button key={name} aria-pressed={track === name} onClick={() => chooseTrack(name)}>{name}</button>)}
      </div>
      <Syllabus/>
      <div className={s.layout}>
        <div className={s.stack}>
          <TiltCard as="section" className={s.card}>
            <div className={s.cardHeader}><div><h2>Previous year questions</h2><p>Do a timed set, then read the explanation.</p></div><span className={s.iconTile}><BookOpen size={22} /></span></div>
            <div className={s.filterRow}><label>Year<select value={year} onChange={(e) => setYear(e.target.value)}><option>All years</option>{["2025", "2024", "2023", "2022"].map((x) => <option key={x}>{x}</option>)}</select></label><label>Subject<select value={subject} onChange={(e) => setSubject(e.target.value)}><option>All subjects</option>{["Anatomy", "Medicine", "Pharmacology", "Pathology"].map((x) => <option key={x}>{x}</option>)}</select></label></div>
            <div className={s.questionList}>{visiblePyqs.map(([itemYear, itemSubject, title, time]) => <div className={s.questionItem} key={title}><span className={s.iconTile}><span style={{ fontWeight: 800 }}>{itemYear.slice(2)}</span></span><div><strong>{title}</strong><small>{itemSubject} · {time} read</small></div><button className={s.compactButton} onClick={() => setPractice(title)}>Start <ArrowRight size={14} /></button></div>)}</div>
          </TiltCard>
          <TiltCard as="section" className={s.card}>
            <div className={s.cardHeader}><div><h2>Mistake notebook</h2><p>Add the reason behind the miss so the next recall sticks.</p></div><span className={s.iconTile}><Brain size={22} /></span></div>
            <Button to="/notebook">Open my notebook</Button>
            {Object.values(featureState?.mistake_notes||{}).some(Boolean)&&<details><summary>Earlier notebook notes</summary>{Object.entries(featureState.mistake_notes).filter(([,v])=>v).map(([k,v])=><p key={k}>{v}</p>)}</details>}
          </TiltCard>
        </div>
        <aside className={s.stack}>
          <TiltCard as="section" className={s.card}><div className={s.cardHeader}><div><h2>Rapid revision</h2><p>High-yield one-liners for the night before.</p></div><span className={s.iconTile}><Lightning size={22} /></span></div><div className={s.revisionList}>{revision.map(([title, copy], index) => <div className={s.revisionItem} key={title}><div><strong>{title}</strong>{revealed === index && <div className={s.revealed}>{copy}</div>}</div><button className={s.compactButton} onClick={() => setRevealed(revealed === index ? null : index)}>{revealed === index ? "Hide" : "Reveal"}</button></div>)}</div></TiltCard>
          <TiltCard as="section" className={s.card}><div className={s.cardHeader}><div><h2>Track signal</h2><p>Accuracy is trending up this week.</p></div><span className={s.iconTile}><Target size={22} /></span></div><strong style={{ fontSize: "2rem" }}>+12%</strong><p className={s.muted}>Compared with your previous 50 answers</p><div className={s.progress} style={{ marginTop: 14 }}><span style={{ width: "72%" }} /></div></TiltCard>
        </aside>
      </div>
    </div>
  );
}
