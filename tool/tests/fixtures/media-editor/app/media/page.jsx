"use client";
/*
 * A media library whose video editor only opens as a full-screen dialog over it: from a tile's menu, or from the viewer's Edit,
 * or straight away with the pin `?canvas=video-editor-open`. The viewer is a modal dialog; the editor is a dialog of its own over
 * it with no aria-modal, and its title is for screen readers only. While a clip is open, a row of related clips loads under it
 * and never finishes; that row is left out when the canvas photographs the page.
 */
import { useEffect, useState } from "react";

const CLIPS = ["Morning Walk", "Studio Tour", "Ring Close Up", "Packing Day"];
const TOOLS = { Trim: "Drag the ends to trim the clip", Crop: "Pick a frame shape", Filters: "Warm, cool or plain", Text: "Add a caption over the clip" };
const SR_ONLY = { position: "absolute", width: 1, height: 1, padding: 0, margin: -1, overflow: "hidden", clip: "rect(0,0,0,0)", whiteSpace: "nowrap", border: 0 };
const button = { font: "inherit", padding: "8px 14px", borderRadius: 8, border: "1px solid #c7ccd1", background: "#fff", cursor: "pointer" };

function Editor({ clip, onClose }) {
  const [tool, setTool] = useState(null);
  const [confirming, setConfirming] = useState(false);
  return (
    <div role="dialog" aria-labelledby="editor-title" style={{ position: "fixed", inset: 0, zIndex: 30, background: "#14181c", color: "#eef1f3", display: "flex", flexDirection: "column" }}>
      <h2 id="editor-title" style={SR_ONLY}>Edit Video</h2>
      <header style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 20px", borderBottom: "1px solid #2b3238" }}>
        <strong style={{ fontSize: 18 }}>Edit Video</strong>
        <span style={{ color: "#a9b2ba" }}>{clip}</span>
        <span style={{ flex: 1 }} />
        <button type="button" style={button} onClick={() => setConfirming(true)}>Reset all</button>
        <button type="button" style={button} onClick={onClose}>Done</button>
      </header>
      <div style={{ display: "flex", flex: 1 }}>
        <nav aria-label="Tools" style={{ display: "flex", flexDirection: "column", gap: 8, padding: 16, borderRight: "1px solid #2b3238" }}>
          {Object.keys(TOOLS).map((name) => (
            <button key={name} type="button" aria-pressed={tool === name} style={{ ...button, background: tool === name ? "#d7eef0" : "#fff" }} onClick={() => setTool(tool === name ? null : name)}>
              {name}
            </button>
          ))}
        </nav>
        <section style={{ flex: 1, display: "grid", placeItems: "center" }}>
          <div style={{ width: 480, height: 270, background: "#2b3238", display: "grid", placeItems: "center", color: "#cdd3d8" }}>{clip} preview</div>
        </section>
        {tool ? (
          <aside style={{ width: 260, padding: 16, borderLeft: "1px solid #2b3238" }}>
            <h3 style={{ marginTop: 0 }}>{tool}</h3>
            <p>{TOOLS[tool]}</p>
          </aside>
        ) : null}
      </div>
      {confirming ? (
        <div role="alertdialog" aria-modal="true" aria-label="Reset every change" style={{ position: "fixed", inset: "30% 35% auto 35%", zIndex: 40, background: "#fff", color: "#1d2329", padding: 20, borderRadius: 12 }}>
          <p style={{ marginTop: 0 }}>Reset every change to this clip?</p>
          <button type="button" style={button} onClick={() => setConfirming(false)}>Keep changes</button>{" "}
          <button type="button" style={button} onClick={() => { setTool(null); setConfirming(false); }}>Reset</button>
        </div>
      ) : null}
    </div>
  );
}

export default function MediaLibrary() {
  const [viewing, setViewing] = useState(null);
  const [editing, setEditing] = useState(null);
  const [menu, setMenu] = useState(null);
  const [capturing, setCapturing] = useState(false);
  useEffect(() => {
    setCapturing(window.__designCanvasCapture === true);
    if (new URLSearchParams(window.location.search).get("canvas") === "video-editor-open") setEditing(CLIPS[0]);
  }, []);
  const open = viewing !== null || editing !== null;
  return (
    <main style={{ padding: 24 }}>
      <h1>Media Library</h1>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 200px)", gap: 16 }}>
        {CLIPS.map((clip, at) => (
          <div key={clip} style={{ position: "relative", background: "#fff", borderRadius: 10, padding: 10 }}>
            <div role="button" tabIndex={0} aria-label={`Open ${clip}`} onClick={() => setViewing(clip)} style={{ height: 110, background: "#dfe3e7", borderRadius: 6, cursor: "pointer" }} />
            <div style={{ display: "flex", alignItems: "center", marginTop: 8 }}>
              <span style={{ flex: 1 }}>{clip}</span>
              <button type="button" aria-label="More actions" style={{ ...button, padding: "2px 8px" }} onClick={() => setMenu(menu === at ? null : at)}>⋯</button>
            </div>
            <div role="menu" hidden={menu !== at} style={{ position: "absolute", right: 10, top: 150, zIndex: 5, background: "#fff", border: "1px solid #c7ccd1", borderRadius: 8, padding: 6 }}>
              <div role="menuitem" tabIndex={0} onClick={() => { setMenu(null); setEditing(clip); }} style={{ padding: "6px 10px", cursor: "pointer" }}>Edit Video</div>
            </div>
          </div>
        ))}
      </div>
      {open && !capturing ? (
        <div aria-label="Related clips" style={{ display: "grid", gridTemplateColumns: "repeat(3, 200px)", gap: 16, marginTop: 24 }}>
          {[1, 2, 3].map((n) => (
            <div key={n} className="skeleton-tile" aria-busy="true" style={{ height: 110, borderRadius: 10, background: "#e4e7ea" }} />
          ))}
        </div>
      ) : null}
      {viewing !== null ? (
        <div role="dialog" aria-modal="true" aria-label="Media viewer" style={{ position: "fixed", inset: "10% 20%", zIndex: 20, background: "#fff", borderRadius: 12, padding: 20, boxShadow: "0 10px 40px rgba(0,0,0,.3)" }}>
          <h2 style={{ marginTop: 0 }}>{viewing}</h2>
          <div style={{ height: 220, background: "#dfe3e7", borderRadius: 8 }} />
          <p>
            <button type="button" style={button} onClick={() => setEditing(viewing)}>Edit</button>{" "}
            <button type="button" style={button} onClick={() => setViewing(null)}>Close</button>
          </p>
        </div>
      ) : null}
      {editing !== null ? <Editor clip={editing} onClose={() => setEditing(null)} /> : null}
    </main>
  );
}
