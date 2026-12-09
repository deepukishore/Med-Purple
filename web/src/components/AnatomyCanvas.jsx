import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { createHeartScene, createReferenceScene } from "@med-purple/anatomy";
import { isLowEndDevice } from "../utils/graphics";
export default function AnatomyCanvas({
  selected,
  onSelect,
  controlsRef,
  compact = false,
  exploded = false,
  showVessels = true,
  modelId = "heart",
  autoRotate = false,
  resetOnLeave = true,
  spotter = false,
  onUnavailable,
  plate = false,
  initialView,
  labels,
  compare,
  frameKey,
}) {
  const initial = useRef(initialView),
    labelLayer = useRef(null),
    dirty = useRef(0);
  const host = useRef(),
    engine = useRef(),
    selectCallback = useRef(onSelect);
  selectCallback.current = onSelect;
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const el = host.current;
    let renderer, raf, model;
    setFailed(false);
    if (isLowEndDevice() && !spotter && !plate) {
      setFailed(true);
      return undefined;
    }
    try {
      model =
        modelId === "heart"
          ? createHeartScene()
          : createReferenceScene(modelId);
      if (plate) {
        Object.assign(
          model.targets,
          initial.current || { x: -0.1, y: -0.42, zoom: 7.9 },
        );
        model.targets.still = true;
        model.frame(0, true, 1);
      }
      engine.current = model;
      if (controlsRef)
        controlsRef.current = {
          ...model,
          wake: () => {
            dirty.current = performance.now() + 850;
          },
        };
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: "low-power",
      });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
      renderer.setClearColor(0x000000, 0);
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.15;
      el.appendChild(renderer.domElement);
    } catch {
      setFailed(true);
      onUnavailable?.();
      renderer?.dispose();
      model?.dispose();
      engine.current = null;
      if (controlsRef) controlsRef.current = null;
      return;
    }
    const resize = () => {
      const w = el.clientWidth,
        h = el.clientHeight;
      renderer.setSize(w, h);
      model.resize(w, h);
      dirty.current = performance.now() + 650;
    };
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    resize();
    let visible = true;
    const intersection = new IntersectionObserver((entries) => {
      visible = entries[0].isIntersecting;
      if (visible) dirty.current = performance.now() + 850;
    });
    intersection.observe(el);
    const motionPreference = matchMedia("(prefers-reduced-motion: reduce)");
    let reduced = motionPreference.matches;
    const updateMotion = (event) => {
      reduced = event.matches;
    };
    motionPreference.addEventListener("change", updateMotion);
    let previousTime = 0;
    const animate = (time) => {
      raf = requestAnimationFrame(animate);
      if (!visible || document.hidden) return;
      const delta = previousTime
        ? Math.min((time - previousTime) / 1000, 0.05)
        : 0;
      previousTime = time;
      if (plate && time > dirty.current && el.dataset.view) return;
      model.frame(time, reduced, delta);
      renderer.render(model.scene, model.camera);
      if (plate) {
        const view = model.view();
        el.dataset.view = [view.x, view.y, view.zoom]
          .map((n) => n.toFixed(3))
          .join(",");
        for (const group of labelLayer.current?.children || []) {
          const [x, y] = model.anchor(group.dataset.id);
          const w = el.clientWidth,
            h = el.clientHeight,
            left = group.dataset.side === "left",
            end = left ? 12 : w - 12;
          const ey = left ? h * 0.78 : h * 0.17;
          group.children[0].setAttribute(
            "points",
            [
              [x * w, y * h],
              [left ? w * 0.24 : w * 0.76, ey],
              [end, ey],
            ]
              .map((p) => p.join(","))
              .join(" "),
          );
          group.children[1].setAttribute("cx", x * w);
          group.children[1].setAttribute("cy", y * h);
          group.children[2].setAttribute("x", end);
          group.children[2].setAttribute("y", ey - 6);
        }
      }
    };
    raf = requestAnimationFrame(animate);
    const points = new Map();
    let start = null,
      lastDistance = 0;
    const down = (e) => {
      model.interrupt?.();
      dirty.current = performance.now() + 650;
      el.setPointerCapture(e.pointerId);
      points.set(e.pointerId, [e.clientX, e.clientY]);
      start = [e.clientX, e.clientY];
      if (points.size === 2) {
        const a = [...points.values()];
        lastDistance = Math.hypot(a[0][0] - a[1][0], a[0][1] - a[1][1]);
      }
    };
    const move = (e) => {
      if (points.size) dirty.current = performance.now() + 650;
      const last = points.get(e.pointerId);
      if (compact && points.size > 1) {
        if (last) points.set(e.pointerId, [e.clientX, e.clientY]);
        const current = [...points.values()];
        const distance = Math.hypot(
          current[0][0] - current[1][0],
          current[0][1] - current[1][1],
        );
        if (lastDistance) model.zoom((lastDistance - distance) * 0.018);
        lastDistance = distance;
        return;
      }
      if (compact) {
        if (last) {
          points.set(e.pointerId, [e.clientX, e.clientY]);
          model.rotate(
            (e.clientX - last[0]) * 0.009,
            (e.clientY - last[1]) * 0.008,
          );
          return;
        }
        if (!plate && e.pointerType === "mouse" && !reduced) {
          const b = el.getBoundingClientRect();
          model.targets.y =
            ((e.clientX - b.left - b.width / 2) / b.width) * 0.4;
          model.targets.x =
            ((e.clientY - b.top - b.height / 2) / b.height) * 0.15;
        }
        return;
      }
      if (!last) return;
      points.set(e.pointerId, [e.clientX, e.clientY]);
      if (points.size === 2) {
        const a = [...points.values()],
          d = Math.hypot(a[0][0] - a[1][0], a[0][1] - a[1][1]);
        model.zoom((lastDistance - d) * 0.02);
        lastDistance = d;
      } else
        model.rotate(
          (e.clientX - last[0]) * 0.009,
          (e.clientY - last[1]) * 0.008,
        );
    };
    const up = (e) => {
      if (
        e.type === "pointerup" &&
        start &&
        points.size === 1 &&
        Math.hypot(e.clientX - start[0], e.clientY - start[1]) < 6
      ) {
        const b = el.getBoundingClientRect();
        const id = model.pick(
          ((e.clientX - b.left) / b.width) * 2 - 1,
          (-(e.clientY - b.top) / b.height) * 2 + 1,
        );
        if (id) selectCallback.current?.(id);
      }
      points.delete(e.pointerId);
      if (points.size < 2) lastDistance = 0;
      start = null;
    };
    const leave = () => {
      if (compact && resetOnLeave && points.size === 0) model.reset();
    };
    const wheel = (e) => {
      if (compact) return;
      e.preventDefault();
      dirty.current = performance.now() + 650;
      model.zoom(e.deltaY * 0.005);
    };
    const contextLost = (event) => {
      event.preventDefault();
      cancelAnimationFrame(raf);
      setFailed(true);
      onUnavailable?.();
    };
    renderer.domElement.addEventListener(
      "webglcontextlost",
      contextLost,
      false,
    );
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    el.addEventListener("pointerleave", leave);
    el.addEventListener("wheel", wheel, { passive: false });
    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      intersection.disconnect();
      motionPreference.removeEventListener("change", updateMotion);
      for (const [type, handler] of [
        ["pointerdown", down],
        ["pointermove", move],
        ["pointerup", up],
        ["pointercancel", up],
        ["pointerleave", leave],
        ["wheel", wheel],
      ])
        el.removeEventListener(type, handler);
      renderer.domElement.removeEventListener("webglcontextlost", contextLost);
      renderer.dispose();
      model.dispose();
      renderer.domElement.remove();
      engine.current = null;
      if (controlsRef) controlsRef.current = null;
    };
  }, [compact, modelId, resetOnLeave, spotter, onUnavailable, plate]);
  useEffect(() => {
    dirty.current = performance.now() + 850;
    engine.current?.select(selected, compare, plate, !plate || !!frameKey);
    if (frameKey && selected)
      engine.current?.frameStructures?.(selected, compare);
  }, [selected, compare, frameKey, modelId, plate]);
  useEffect(() => {
    engine.current?.explode(exploded);
  }, [exploded, modelId]);
  useEffect(() => {
    engine.current?.vessels(showVessels);
  }, [showVessels, modelId]);
  useEffect(() => {
    engine.current?.autoRotate?.(autoRotate);
  }, [autoRotate, modelId]);
  return (
    <div
      ref={host}
      role={failed ? "img" : "application"}
      aria-label={
        failed
          ? spotter
            ? "3D heart model unavailable"
            : `Static ${modelId} anatomy view. Use the structure list to study.`
          : compact
            ? "Interactive schematic 3D heart preview. Drag to rotate, pinch to zoom, or focus this model and use arrow keys. Press R to reset."
            : `Interactive ${modelId} model. Drag to rotate, pinch or scroll to zoom. Arrow keys rotate; plus and minus zoom; R resets.`
      }
      tabIndex={0}
      onKeyDown={(e) => {
        const m = engine.current;
        if (!m) return;
        const actions = {
          ArrowLeft: () => m.rotate(-0.2, 0),
          ArrowRight: () => m.rotate(0.2, 0),
          ArrowUp: () => m.rotate(0, -0.2),
          ArrowDown: () => m.rotate(0, 0.2),
          "+": () => m.zoom(-0.5),
          "-": () => m.zoom(0.5),
          r: () => m.reset(),
        };
        if (actions[e.key]) {
          e.preventDefault();
          dirty.current = performance.now() + 850;
          actions[e.key]();
        }
      }}
      style={{
        width: "100%",
        height: "100%",
        minHeight: plate ? 0 : compact ? 160 : 340,
        touchAction: compact ? "pan-y" : "none",
        cursor: "grab",
        position: "relative",
      }}
    >
      {plate && (
        <svg
          ref={labelLayer}
          aria-hidden="true"
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            pointerEvents: "none",
            zIndex: 1,
          }}
        >
          {labels?.map((l, i) => (
            <g
              key={l.id}
              data-id={l.id}
              data-side={i ? "left" : "right"}
              fill={i ? "#964418" : "#422940"}
            >
              <polyline fill="none" stroke="currentColor" />
              <circle r="3" />
              <text
                fontFamily="Georgia,serif"
                fontSize="15"
                textAnchor={i ? "start" : "end"}
                paintOrder="stroke"
                stroke="#f7f0e2"
                strokeWidth="4"
              >
                {l.name}
              </text>
            </g>
          ))}
        </svg>
      )}
      {failed && spotter && !plate && (
        <p>
          3D rendering is unavailable on this device. You can still rehearse the
          function prompts.
        </p>
      )}
      {failed && !spotter && !plate && (
        <>
          <img
            src={`/anatomy-previews/${modelId === "heart" ? "heart-anatomy" : "body-systems"}.webp`}
            alt=""
            style={{
              position: "absolute",
              inset: 0,
              width: "100%",
              height: "100%",
              objectFit: "contain",
            }}
          />
          <div
            style={{
              position: "absolute",
              inset: 20,
              display: "grid",
              placeContent: "end center",
              textAlign: "center",
              pointerEvents: "none",
            }}
          >
            <strong>Static anatomy view.</strong>
            <p>Use the structure list to keep studying.</p>
          </div>
        </>
      )}
    </div>
  );
}
