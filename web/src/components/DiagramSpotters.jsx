import { useRef, useState } from "react";
import useData from "../hooks/useData";
import { api } from "../context/AppContext";
import { createRequestId } from "../utils/requestId";
import Button from "./Button";
import s from "../pages/Atlas.module.css";

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const rect = (m) => ({
  left: m.x * 100 + "%",
  top: m.y * 100 + "%",
  width: m.w * 100 + "%",
  height: m.h * 100 + "%",
});
const makeMask = () => ({
  id: createRequestId(),
  x: 0.35,
  y: 0.45,
  w: 0.22,
  h: 0.09,
  answers: [""],
});
export function MaskedImage({
  src,
  masks,
  target,
  reveal = false,
  zoom = false,
  onPointerDown,
  editing = false,
}) {
  const active = masks.find((m) => m.id === target);
  const scale =
    zoom && active ? Math.min(2.5, 0.85 / active.w, 0.85 / active.h) : 1;
  const dx = active
    ? clamp(0.5 - scale * (active.x + active.w / 2), 1 - scale, 0)
    : 0;
  const dy = active
    ? clamp(0.5 - scale * (active.y + active.h / 2), 1 - scale, 0)
    : 0;
  return (
    <div className={s.imageCrop}>
      <div
        className={s.imagePlane}
        onPointerDown={onPointerDown}
        style={{
          transform: `translate(${dx * 100}%,${dy * 100}%) scale(${scale})`,
          touchAction: editing ? "none" : "pan-y",
        }}
      >
        <img
          src={src}
          alt="Lecture diagram with covered labels"
          draggable={false}
        />
        {masks.map((m, i) => (
          <div
            key={m.id}
            data-mask={m.id}
            className={[
              s.mask,
              m.id === target ? s.activeMask : "",
              m.id === target && reveal ? s.uncover : "",
            ].join(" ")}
            style={rect(m)}
          >
            <span>{i + 1}</span>
            {editing && m.id === target && <i data-resize="true" />}
          </div>
        ))}
      </div>
    </div>
  );
}
export function ReviewDiagram({ visual, reveal = false }) {
  const { data, error } = useData("/spotters/diagrams/" + visual.diagram);
  return data ? (
    <MaskedImage
      src={data.image}
      masks={visual.masks}
      target={visual.target}
      reveal={reveal}
    />
  ) : (
    <p role="status">{error || "Loading diagram…"}</p>
  );
}
async function raster(file) {
  if (
    !file ||
    !["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
    file.size > 12000000
  )
    throw Error("Choose a PNG, JPEG or WebP under 12 MB.");
  const bmp = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 1800 / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * scale);
    c.height = Math.round(bmp.height * scale);
    const g = c.getContext("2d");
    g.fillStyle = "white";
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(bmp, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", 0.88);
  } finally {
    bmp.close();
  }
}
export default function DiagramSpotters() {
  const library = useData("/spotters/diagrams");
  const [doc, setDoc] = useState(null),
    [active, setActive] = useState(null),
    [practice, setPractice] = useState(false),
    [whole, setWhole] = useState(false);
  const [answer, setAnswer] = useState(""),
    [result, setResult] = useState(null),
    [busy, setBusy] = useState(false),
    [error, fail] = useState(""),
    [rights, permit] = useState(false);
  const drag = useRef(null),
    receipt = useRef(null),
    lock = useRef(false);
  const masks = doc?.masks || [],
    index = masks.findIndex((m) => m.id === active),
    mask = masks[index];
  const change = (values) => setDoc((d) => ({ ...d, ...values }));
  const update = (id, values) =>
    setDoc((d) => ({
      ...d,
      masks: d.masks.map((m) => (m.id === id ? { ...m, ...values } : m)),
    }));
  function select(id) {
    setActive(id);
    setAnswer("");
    setResult(null);
    setWhole(false);
    receipt.current = null;
  }
  async function run(fn) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    fail("");
    try {
      await fn();
    } catch (e) {
      fail(e.message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function startDrag(e) {
    if (practice || busy || e.button !== 0) return;
    const plane = e.currentTarget,
      box = plane.getBoundingClientRect(),
      x = clamp((e.clientX - box.left) / box.width, 0, 1),
      y = clamp((e.clientY - box.top) / box.height, 0, 1);
    const hit = e.target.closest("[data-mask]"),
      existing = masks.find((m) => m.id === hit?.dataset.mask);
    if (!existing && masks.length >= 40) return;
    const m = existing || {
      ...makeMask(),
      x: Math.min(x, 0.98),
      y: Math.min(y, 0.98),
      w: 0.02,
      h: 0.02,
    };
    if (!existing) change({ masks: [...masks, m] });
    setActive(m.id);
    drag.current = {
      m,
      x,
      y,
      box,
      mode: existing ? (e.target.dataset.resize ? "size" : "move") : "draw",
    };
    plane.setPointerCapture(e.pointerId);
    e.preventDefault();
  }
  function move(e) {
    if (!drag.current) return;
    const { m, x, y, box, mode } = drag.current,
      px = clamp((e.clientX - box.left) / box.width, 0, 1),
      py = clamp((e.clientY - box.top) / box.height, 0, 1);
    if (mode === "move")
      update(m.id, {
        x: clamp(m.x + px - x, 0, 1 - m.w),
        y: clamp(m.y + py - y, 0, 1 - m.h),
      });
    else if (mode === "size")
      update(m.id, {
        w: clamp(m.w + px - x, 0.01, 1 - m.x),
        h: clamp(m.h + py - y, 0.01, 1 - m.y),
      });
    else {
      const left = Math.min(0.99, x, px),
        top = Math.min(0.99, y, py);
      update(m.id, {
        x: left,
        y: top,
        w: clamp(Math.abs(px - x), 0.01, 1 - left),
        h: clamp(Math.abs(py - y), 0.01, 1 - top),
      });
    }
  }
  async function save() {
    await run(async () => {
      const fields = {
        title: doc.title.trim(),
        masks: masks.map((m) => ({
          ...m,
          answers: m.answers.map((a) => a.trim()).filter(Boolean),
        })),
        version: doc.version || 0,
      };
      const saved = doc.id
        ? await api.put("/spotters/diagrams/" + doc.id, fields)
        : await api.post("/spotters/diagrams", {
            ...fields,
            image: doc.image.split(",")[1],
            permission: rights,
          });
      change({ ...fields, ...saved });
      library.reload();
      setPractice(true);
      select(masks[0].id);
    });
  }
  async function submit() {
    await run(async () => {
      receipt.current ??= createRequestId();
      setResult(
        await api.post("/spotters/attempt", {
          request_id: receipt.current,
          mode: "image",
          diagram: doc.id,
          version: doc.version,
          target: active,
          answer: answer.trim(),
        }),
      );
    });
  }
  return (
    <main className={s.paper}>
      <p className={s.kicker}>Practical atlas</p>
      <h1>Image spotters</h1>
      {(error || library.error) && <p role="alert">{error || library.error}</p>}
      {!doc ? (
        <>
          <p>
            Cover the labels on a lecture diagram, then identify each one from
            memory.
          </p>
          <label>
            <span>
              <input
                type="checkbox"
                checked={rights}
                onChange={(e) => permit(e.target.checked)}
              />{" "}
              I have permission to use this diagram.
            </span>
          </label>
          <label>
            Upload diagram
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              disabled={!rights || busy}
              onChange={(e) => {
                const file = e.target.files[0];
                run(async () => {
                  const image = await raster(file);
                  setDoc({
                    title: file.name.replace(/\.[^.]+$/, ""),
                    image,
                    masks: [],
                  });
                  setPractice(false);
                });
              }}
            />
          </label>
          {library.data?.map((d) => (
            <button
              className={s.choice}
              key={d.id}
              disabled={busy}
              onClick={() =>
                run(async () => {
                  const saved = await api.get("/spotters/diagrams/" + d.id);
                  setDoc(saved);
                  setPractice(true);
                  select(saved.masks[0].id);
                })
              }
            >
              {d.title}
            </button>
          ))}
        </>
      ) : (
        <>
          <div className={s.row}>
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => {
                setDoc(null);
                select(null);
              }}
            >
              Diagram library
            </Button>
            {practice && (
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() => {
                  setPractice(false);
                  setResult(null);
                }}
              >
                Edit masks
              </Button>
            )}
          </div>
          {practice ? (
            <h2>
              {doc.title} · Label {index + 1} of {masks.length}
            </h2>
          ) : (
            <>
              <label>
                Diagram title
                <input
                  maxLength={100}
                  value={doc.title}
                  onChange={(e) => change({ title: e.target.value })}
                />
              </label>
              <p>
                Drag across a label to cover it. Drag its corner to resize, or
                use the percentage fields below.
              </p>
            </>
          )}
          <div
            onPointerMove={move}
            onPointerUp={() => (drag.current = null)}
            onPointerCancel={() => (drag.current = null)}
          >
            <MaskedImage
              src={doc.image}
              masks={masks}
              target={active}
              zoom={practice && !whole}
              reveal={!!result}
              editing={!practice}
              onPointerDown={startDrag}
            />
          </div>
          {practice ? (
            <>
              <Button variant="secondary" onClick={() => setWhole(!whole)}>
                {whole ? "Focus on label" : "Show whole diagram"}
              </Button>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!result && answer.trim()) submit();
                }}
              >
                <label>
                  Your label
                  <input
                    value={answer}
                    disabled={!!result || busy}
                    onChange={(e) => {
                      receipt.current = null;
                      setAnswer(e.target.value);
                    }}
                  />
                </label>
                {!result && (
                  <Button type="submit" disabled={!answer.trim() || busy}>
                    Check label
                  </Button>
                )}
              </form>
              {result && (
                <div role="status">
                  <p>
                    <strong>
                      {result.correct ? "Correct" : "Added to review"}
                    </strong>{" "}
                    · {result.answer}
                  </p>
                  <Button
                    onClick={() => {
                      if (index + 1 < masks.length) select(masks[index + 1].id);
                      else {
                        setDoc(null);
                        select(null);
                      }
                    }}
                  >
                    {index + 1 < masks.length
                      ? "Next label"
                      : "Finish practice"}
                  </Button>
                </div>
              )}
            </>
          ) : (
            <>
              <div className={s.row}>
                <Button
                  variant="secondary"
                  disabled={masks.length >= 40}
                  onClick={() => {
                    const m = makeMask();
                    change({ masks: [...masks, m] });
                    setActive(m.id);
                  }}
                >
                  Add mask
                </Button>
                {masks.map((m, i) => (
                  <button
                    className={s.tool}
                    key={m.id}
                    aria-pressed={m.id === active}
                    onClick={() => setActive(m.id)}
                  >
                    Mask {i + 1}
                  </button>
                ))}
              </div>
              {mask && (
                <>
                  <label>
                    Accepted answers (separate with commas)
                    <input
                      value={mask.answers.join(",")}
                      onChange={(e) =>
                        update(active, { answers: e.target.value.split(",") })
                      }
                    />
                  </label>
                  <div className={s.fields}>
                    {Object.entries({
                      x: "Left",
                      y: "Top",
                      w: "Width",
                      h: "Height",
                    }).map(([key, label]) => (
                      <label key={key}>
                        {label} %
                        <input
                          type="number"
                          min={key === "x" || key === "y" ? 0 : 1}
                          max="100"
                          step=".1"
                          value={+(mask[key] * 100).toFixed(1)}
                          onChange={(e) => {
                            const max = {
                              x: 1 - mask.w,
                              y: 1 - mask.h,
                              w: 1 - mask.x,
                              h: 1 - mask.y,
                            }[key];
                            update(active, {
                              [key]: clamp(
                                Number(e.target.value) / 100,
                                ["w", "h"].includes(key) ? 0.01 : 0,
                                max,
                              ),
                            });
                          }}
                        />
                      </label>
                    ))}
                  </div>
                  <Button
                    variant="secondary"
                    onClick={() => {
                      const rest = masks.filter((m) => m.id !== active);
                      change({ masks: rest });
                      setActive(rest[0]?.id);
                    }}
                  >
                    Delete mask
                  </Button>
                </>
              )}
              <Button
                disabled={
                  busy ||
                  !doc.title.trim() ||
                  !masks.length ||
                  masks.some((m) => !m.answers.some((a) => a.trim()))
                }
                onClick={save}
              >
                Save and practise
              </Button>
            </>
          )}
        </>
      )}
    </main>
  );
}
