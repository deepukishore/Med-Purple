import { useEffect, useCallback, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowRight, ArrowUpRight } from "@phosphor-icons/react";
import Button from "./Button";
import oblique from "./heartObliquePoints.json";
import anterior from "./heartPlatePoints.json";
import s from "../pages/Atlas.module.css";

const image = "/anatomy-previews/heart-plate.webp";
export function HeartPlate({
  engine,
  initialView,
  structures = [],
  onPick,
  selected,
  compare,
  labels,
  frameKey,
  onMode,
  alternate = false,
  home = false,
}) {
  const points = alternate ? oblique : anterior;
  const [flat, setFlat] = useState(false);
  const fallback = useCallback(() => {
    setFlat(true);
    onMode?.("heart-image");
  }, [onMode]);
  const [Canvas, setCanvas] = useState(null);
  useEffect(() => {
    let active = true;
    import("./AnatomyCanvas")
      .then((module) => {
        if (active) setCanvas(() => module.default);
      })
      .catch(() => {
        if (active) fallback();
      });
    return () => {
      active = false;
    };
  }, [fallback]);
  function command(method, ...args) {
    engine.current?.[method]?.(...args);
    engine.current?.wake();
  }
  return (
    <figure className={s.figure}>
      <div className={s.figureHead}>
        <span>Cardiovascular system</span>
        <span>Fig. H–01</span>
      </div>
      <div className={s.specimen}>
        {flat ? (
          <div className={s.staticHeart}>
            <img
              src={alternate ? "/anatomy-previews/heart-oblique.webp" : image}
              alt="Oblique diagram of the heart"
            />
            {structures.map((v, i) => (
              <button
                key={v.id}
                style={{
                  left: points[v.id][0] * 100 + "%",
                  top: points[v.id][1] * 100 + "%",
                }}
                className={s.pin}
                aria-label={"Select region " + (i + 1)}
                aria-pressed={selected === v.id || compare === v.id}
                onClick={() => onPick?.(v.id)}
              >
                {i + 1}
              </button>
            ))}
            {labels?.map((v, i) => (
              <div
                key={v.id}
                className={s.flatLabel}
                style={{ [i ? "left" : "right"]: 4, [i ? "bottom" : "top"]: 4 }}
              >
                {structures.findIndex((x) => x.id === v.id) + 1} · {v.name}
              </div>
            ))}
          </div>
        ) : Canvas ? (
          <Canvas
            plate
            spotter
            compact={home}
            resetOnLeave={false}
            controlsRef={engine}
            initialView={initialView}
            onUnavailable={fallback}
            onSelect={onPick}
            selected={selected}
            compare={compare}
            labels={labels}
            frameKey={frameKey}
          />
        ) : (
          <img className={s.poster} src={image} alt="Heart reference loading" />
        )}
      </div>
      <figcaption className={s.figcap}>
        <span>{flat ? "Image plate" : "Drag to rotate"} · schematic heart</span>
        {!flat && (
          <span className={s.row}>
            <button aria-label="Zoom in" onClick={() => command("zoom", -0.6)}>
              +
            </button>
            <button aria-label="Zoom out" onClick={() => command("zoom", 0.6)}>
              −
            </button>
            <button onClick={() => command("reset")}>Reset</button>
          </span>
        )}
      </figcaption>
    </figure>
  );
}
export function HomePlate({ answered }) {
  const engine = useRef(null),
    navigate = useNavigate();
  return (
    <header className={s.plate}>
      <div className={s.mast}>
        <strong>Med Purple</strong>
        <span>Student atlas</span>
      </div>
      <div className={s.spread}>
        <section className={s.intro}>
          <span className={s.kicker}>The study desk</span>
          <h1>
            Your daily
            <br />
            <em>practical.</em>
          </h1>
          <p>
            Start with a short review, or turn the heart to trace its chambers
            and great vessels.
          </p>
          <Button to="/recall?session=ten">
            I have 10 minutes <ArrowRight size={17} />
          </Button>
          <div className={s.marginNote}>
            <small>Personal study record</small>
            <a href="/notebook">
              Mistake notebook <ArrowUpRight size={14} />
            </a>
            {answered > 0 && <small>{answered} answers recorded</small>}
          </div>
        </section>
        <div>
          <div className={s.specTitle}>
            <h2>The human heart</h2>
          </div>
          <HeartPlate home engine={engine} />
          <button
            className={s.plateLink}
            onClick={() =>
              navigate("/anatomy?mode=spotters", {
                state: { view: engine.current?.view() },
              })
            }
          >
            Practise on this heart <ArrowRight size={18} />
          </button>
        </div>
      </div>
    </header>
  );
}
