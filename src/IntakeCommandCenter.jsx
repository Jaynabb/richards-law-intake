import { useState, useCallback, useRef, useEffect } from "react";

// ============================================================
// Richards & Law — Intake Command Center v2
// Multi-Document Support + Voice Assistant
// ============================================================

// -- Config --
const EXTRACTION_WEBHOOK = "/api/proxy?target=extract";
const PIPELINE_WEBHOOK = "/api/proxy?target=pipeline";
const MATTER_ID = "1766883203";
const CONTACT_ID = "2344135988";
const CONTACT_EMAIL = "talent.legal-engineer.hackathon.automation-email@swans.co";

// -- Voice Config --
const ELEVENLABS_API_KEY = "ELEVENLABS_API_KEY";
const ELEVENLABS_VOICE_ID = "21m00Tcm4TlvDq8ikWAM";
const ANTHROPIC_API_KEY_FOR_VOICE = "ANTHROPIC_API_KEY";

// -- Supported file types --
const ACCEPTED_TYPES = {
  "application/pdf": { icon: "📄", label: "PDF", color: "#ef4444" },
  "image/png": { icon: "🖼️", label: "PNG", color: "#8b5cf6" },
  "image/jpeg": { icon: "🖼️", label: "JPG", color: "#8b5cf6" },
  "image/jpg": { icon: "🖼️", label: "JPG", color: "#8b5cf6" },
  "image/tiff": { icon: "🖼️", label: "TIFF", color: "#8b5cf6" },
  "image/webp": { icon: "🖼️", label: "WEBP", color: "#8b5cf6" },
  "application/msword": { icon: "📝", label: "DOC", color: "#2563eb" },
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": { icon: "📝", label: "DOCX", color: "#2563eb" },
  "text/plain": { icon: "📃", label: "TXT", color: "#64748b" },
};
const ACCEPT_STRING = Object.keys(ACCEPTED_TYPES).join(",") + ",.pdf,.png,.jpg,.jpeg,.tiff,.webp,.doc,.docx,.txt";

// -- Pipeline stages --
const STAGES = [
  { key: "uploaded", label: "Uploaded", icon: "📄" },
  { key: "extracted", label: "Extracted", icon: "🤖" },
  { key: "verified", label: "Verified", icon: "✓" },
  { key: "clio_updated", label: "Clio Updated", icon: "⚖️" },
  { key: "agreement", label: "Agreement", icon: "📝" },
  { key: "email_sent", label: "Email Sent", icon: "✉️" },
];

// ============================================================
// HELPERS
// ============================================================

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(",")[1]);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function formatFileSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function getFileTypeInfo(file) {
  const info = ACCEPTED_TYPES[file.type];
  if (info) return info;
  const ext = file.name.split(".").pop().toLowerCase();
  if (ext === "pdf") return { icon: "📄", label: "PDF", color: "#ef4444" };
  if (["png", "jpg", "jpeg", "webp", "tiff"].includes(ext)) return { icon: "🖼️", label: ext.toUpperCase(), color: "#8b5cf6" };
  if (["doc", "docx"].includes(ext)) return { icon: "📝", label: ext.toUpperCase(), color: "#2563eb" };
  return { icon: "📎", label: ext.toUpperCase() || "FILE", color: "#64748b" };
}

function computeDerived(data) {
  if (!data) return {};
  const accidentDate = data.accident?.date;
  let solDate = "", accidentDateIso = "", solDateIso = "";
  if (accidentDate) {
    const parts = accidentDate.split("/");
    if (parts.length === 3) {
      const [month, day, year] = parts.map(Number);
      accidentDateIso = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      solDateIso = `${year + 8}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      solDate = `${parts[0]}/${parts[1]}/${year + 8}`;
    }
  }
  const formatName = (raw) => {
    if (!raw) return "";
    // Handle "LAST, FIRST" format from police reports
    let name = raw;
    if (raw.includes(",")) {
      const [last, first] = raw.split(",").map((s) => s.trim());
      name = `${first} ${last}`;
    }
    // Clean up: remove underscores, extra spaces, title case
    return name
      .replace(/_/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .split(" ")
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
      .join(" ");
  };
  const plaintiffDisplay = formatName(data.vehicle1?.driver_name);
  const defendantDisplay = formatName(data.vehicle2?.driver_name);
  const parties = (data.persons_involved || []).map((p) => `${p.name} - Age ${p.age} - ${p.sex}`).join("; ");
  const currentMonth = new Date().getMonth() + 1;
  return {
    solDate, solDateIso, accidentDateIso, plaintiffDisplay, defendantDisplay,
    plaintiffFirstName: plaintiffDisplay.split(" ")[0],
    allPartiesString: parties,
    bookingType: currentMonth >= 3 && currentMonth <= 8 ? "in-office" : "virtual",
    locationFull: [data.accident?.road, data.accident?.intersecting_street && `at ${data.accident.intersecting_street}`, data.accident?.borough].filter(Boolean).join(", "),
  };
}

function getNestedValue(obj, path) {
  return path.split(".").reduce((o, k) => (o || {})[k], obj) ?? "";
}

function setNestedValue(obj, path, value) {
  const clone = JSON.parse(JSON.stringify(obj));
  const keys = path.split(".");
  let current = clone;
  for (let i = 0; i < keys.length - 1; i++) {
    if (!current[keys[i]]) current[keys[i]] = {};
    current = current[keys[i]];
  }
  current[keys[keys.length - 1]] = value;
  return clone;
}

// ============================================================
// FIELD CONFIG
// ============================================================

const FIELD_SECTIONS = [
  {
    title: "Accident Details", icon: "🚗", color: "#dc2626",
    fields: [
      { key: "accident.date", label: "Accident Date" },
      { key: "accident.day_of_week", label: "Day of Week" },
      { key: "accident.time", label: "Time" },
      { key: "accident.report_number", label: "Report Number" },
      { key: "accident.precinct", label: "Precinct" },
      { key: "accident.borough", label: "Borough" },
      { key: "accident.road", label: "Road" },
      { key: "accident.intersecting_street", label: "Intersecting Street" },
      { key: "accident.num_vehicles", label: "Vehicles" },
      { key: "accident.num_injured", label: "Injured" },
      { key: "accident.num_killed", label: "Killed" },
      { key: "accident.diagram_type", label: "Diagram Type" },
      { key: "accident.description", label: "Officer's Description", type: "textarea" },
    ],
  },
  {
    title: "Plaintiff (Vehicle 1)", icon: "👤", color: "#2563eb",
    fields: [
      { key: "vehicle1.driver_name", label: "Driver Name" },
      { key: "vehicle1.license_id", label: "License ID" },
      { key: "vehicle1.license_state", label: "License State" },
      { key: "vehicle1.dob", label: "Date of Birth" },
      { key: "vehicle1.sex", label: "Sex" },
      { key: "vehicle1.address_street", label: "Street" },
      { key: "vehicle1.address_city", label: "City" },
      { key: "vehicle1.address_state", label: "State" },
      { key: "vehicle1.address_zip", label: "Zip" },
      { key: "vehicle1.registration_name", label: "Registration Name" },
      { key: "vehicle1.plate_number", label: "Plate Number" },
      { key: "vehicle1.plate_state", label: "Plate State" },
      { key: "vehicle1.vehicle_year_make", label: "Vehicle Year & Make" },
      { key: "vehicle1.vehicle_type", label: "Vehicle Type" },
      { key: "vehicle1.insurance_code", label: "Insurance Code" },
    ],
  },
  {
    title: "Defendant (Vehicle 2)", icon: "👤", color: "#d97706",
    fields: [
      { key: "vehicle2.driver_name", label: "Driver Name" },
      { key: "vehicle2.license_id", label: "License ID" },
      { key: "vehicle2.license_state", label: "License State" },
      { key: "vehicle2.dob", label: "Date of Birth" },
      { key: "vehicle2.sex", label: "Sex" },
      { key: "vehicle2.address_street", label: "Street" },
      { key: "vehicle2.address_city", label: "City" },
      { key: "vehicle2.address_state", label: "State" },
      { key: "vehicle2.address_zip", label: "Zip" },
      { key: "vehicle2.registration_name", label: "Registration Name" },
      { key: "vehicle2.plate_number", label: "Plate Number" },
      { key: "vehicle2.plate_state", label: "Plate State" },
      { key: "vehicle2.vehicle_year_make", label: "Vehicle Year & Make" },
      { key: "vehicle2.vehicle_type", label: "Vehicle Type" },
      { key: "vehicle2.insurance_code", label: "Insurance Code" },
    ],
  },
  { title: "Persons Involved", icon: "👥", color: "#7c3aed", fields: [], special: "persons" },
];

// ============================================================
// SUB-COMPONENTS
// ============================================================

function PipelineTracker({ currentStage }) {
  const currentIdx = STAGES.findIndex((s) => s.key === currentStage);
  return (
    <div style={{ display: "flex", alignItems: "flex-start", padding: "14px 32px", background: "linear-gradient(135deg, #0f172a, #1e293b)", borderBottom: "1px solid #334155" }}>
      {STAGES.map((stage, idx) => {
        const done = idx < currentIdx, active = idx === currentIdx;
        return (
          <div key={stage.key} style={{ display: "flex", alignItems: "flex-start", flex: 1 }}>
            <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 5, width: 80 }}>
              <div style={{ width: 32, height: 32, borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 14, fontWeight: 700, background: done ? "#22c55e" : active ? "#3b82f6" : "#334155", color: done || active ? "#fff" : "#64748b", border: active ? "2px solid #60a5fa" : "2px solid transparent", boxShadow: active ? "0 0 12px rgba(59,130,246,0.5)" : "none", transition: "all 0.3s" }}>
                {done ? "✓" : stage.icon}
              </div>
              <span style={{ fontSize: 9, fontWeight: 600, color: done ? "#22c55e" : active ? "#93c5fd" : "#64748b", textTransform: "uppercase", letterSpacing: "0.04em", textAlign: "center", lineHeight: 1.2 }}>{stage.label}</span>
            </div>
            {idx < STAGES.length - 1 && <div style={{ flex: 1, height: 2, background: done ? "#22c55e" : "#334155", marginTop: 15, transition: "background 0.3s" }} />}
          </div>
        );
      })}
    </div>
  );
}

function DocumentCard({ doc, isSelected, onClick, onRemove }) {
  const typeInfo = getFileTypeInfo(doc.file);
  return (
    <div onClick={onClick} style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 12px", background: isSelected ? "linear-gradient(135deg, #1e3a5f, #1e40af22)" : "#0f172a", border: `1px solid ${isSelected ? "#3b82f6" : doc.status === "extracted" ? "#22c55e33" : doc.status === "error" ? "#ef444466" : "#1e293b"}`, borderRadius: 10, cursor: "pointer", transition: "all 0.2s" }}>
      <div style={{ width: 44, height: 44, borderRadius: 8, background: `${typeInfo.color}18`, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 22, flexShrink: 0, border: `1px solid ${typeInfo.color}33`, overflow: "hidden" }}>
        {doc.thumbnail ? <img src={doc.thumbnail} alt="" style={{ width: "100%", height: "100%", objectFit: "cover", borderRadius: 7 }} /> : typeInfo.icon}
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 12, fontWeight: 600, color: "#e2e8f0", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{doc.file.name.replace(/[-_]/g, " ").replace(/\.[^.]+$/, "")}</div>
        <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 2 }}>
          <span style={{ fontSize: 9, fontWeight: 700, padding: "1px 5px", borderRadius: 3, background: `${typeInfo.color}22`, color: typeInfo.color, textTransform: "uppercase" }}>{typeInfo.label}</span>
          <span style={{ fontSize: 10, color: "#64748b" }}>{formatFileSize(doc.file.size)}</span>
          {doc.status === "extracting" && <span style={{ fontSize: 10, color: "#f59e0b" }}>⏳ Extracting...</span>}
          {doc.status === "extracted" && <span style={{ fontSize: 10, color: "#22c55e" }}>✓ Extracted</span>}
          {doc.status === "error" && <span style={{ fontSize: 10, color: "#ef4444" }}>⚠ Error</span>}
        </div>
      </div>
      <button onClick={(e) => { e.stopPropagation(); onRemove(); }} style={{ background: "none", border: "none", color: "#475569", cursor: "pointer", fontSize: 14, padding: 4 }}>✕</button>
    </div>
  );
}

function FieldInput({ label, value, onChange, type = "text" }) {
  const isEmpty = !value || value === "null" || value === "";
  const isUnclear = typeof value === "string" && value.includes("[UNCLEAR]");
  const dotColor = isUnclear ? "#f59e0b" : isEmpty ? "#ef4444" : "#22c55e";
  const borderColor = isUnclear ? "#f59e0b" : isEmpty ? "#ef444466" : "#334155";
  const base = { width: "100%", padding: "7px 10px", background: "#1e293b", border: `1px solid ${borderColor}`, borderRadius: 6, color: "#e2e8f0", fontSize: 13, fontFamily: "'JetBrains Mono', 'Fira Code', monospace", outline: "none", boxSizing: "border-box" };
  return (
    <div style={{ marginBottom: 10 }}>
      <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, fontWeight: 600, color: "#94a3b8", textTransform: "uppercase", letterSpacing: "0.05em", marginBottom: 4 }}>
        <span style={{ width: 6, height: 6, borderRadius: "50%", background: dotColor, flexShrink: 0 }} />{label}
      </label>
      {type === "textarea" ? <textarea value={value || ""} onChange={(e) => onChange(e.target.value)} rows={3} style={{ ...base, resize: "vertical" }} /> : <input type="text" value={value || ""} onChange={(e) => onChange(e.target.value)} style={base} />}
    </div>
  );
}

function SectionCard({ title, icon, color, children, defaultOpen = true }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div style={{ marginBottom: 12, borderRadius: 8, overflow: "hidden", border: "1px solid #1e293b", background: "#0f172a" }}>
      <button onClick={() => setOpen(!open)} style={{ width: "100%", display: "flex", alignItems: "center", gap: 8, padding: "10px 14px", background: `linear-gradient(135deg, ${color}15, ${color}08)`, border: "none", borderBottom: open ? "1px solid #1e293b" : "none", cursor: "pointer", textAlign: "left" }}>
        <span style={{ fontSize: 16 }}>{icon}</span>
        <span style={{ fontSize: 13, fontWeight: 700, color: "#e2e8f0", flex: 1 }}>{title}</span>
        <span style={{ fontSize: 12, color: "#64748b", transform: open ? "rotate(180deg)" : "rotate(0)", transition: "transform 0.2s" }}>▼</span>
      </button>
      {open && <div style={{ padding: "12px 14px" }}>{children}</div>}
    </div>
  );
}

function PersonsTable({ persons, onChange }) {
  const update = (i, f, v) => { const u = [...persons]; u[i] = { ...u[i], [f]: v }; onChange(u); };
  const s = { width: "100%", padding: "5px 8px", background: "#1e293b", border: "1px solid #334155", borderRadius: 4, color: "#e2e8f0", fontSize: 12, fontFamily: "'JetBrains Mono', monospace", outline: "none", boxSizing: "border-box" };
  return (
    <table style={{ width: "100%", borderCollapse: "collapse" }}>
      <thead><tr>{["Name", "Age", "Sex", "Vehicle #"].map((h) => <th key={h} style={{ padding: "6px 8px", textAlign: "left", color: "#64748b", fontWeight: 600, borderBottom: "1px solid #334155", fontSize: 10, textTransform: "uppercase" }}>{h}</th>)}</tr></thead>
      <tbody>{persons.map((p, i) => <tr key={i}>{["name", "age", "sex", "vehicle_number"].map((f) => <td key={f} style={{ padding: "4px" }}><input type="text" value={p[f] || ""} onChange={(e) => update(i, f, e.target.value)} style={s} /></td>)}</tr>)}</tbody>
    </table>
  );
}

// ============================================================
// VOICE ASSISTANT
// ============================================================

function VoiceAssistant({ extractedData, currentStage, derived }) {
  const [isOpen, setIsOpen] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isThinking, setIsThinking] = useState(false);
  const [transcript, setTranscript] = useState([]);
  const [currentInput, setCurrentInput] = useState("");
  const [textInput, setTextInput] = useState("");
  const audioRef = useRef(null);
  const scrollRef = useRef(null);

  useEffect(() => { scrollRef.current && (scrollRef.current.scrollTop = scrollRef.current.scrollHeight); }, [transcript]);

  const buildContext = useCallback(() => {
    if (!extractedData) return "No police report loaded yet.";
    const a = extractedData.accident || {}, v1 = extractedData.vehicle1 || {}, v2 = extractedData.vehicle2 || {};
    return `Stage: ${currentStage} | Accident: ${a.date || "?"} ${a.day_of_week || ""} ${a.time || ""} | Location: ${a.road || "?"} at ${a.intersecting_street || "?"}, ${a.borough || "?"} | Plaintiff: ${derived?.plaintiffDisplay || v1.driver_name || "?"} | Defendant: ${derived?.defendantDisplay || v2.driver_name || "?"} | Description: ${a.description || "none"} | Vehicles: ${a.num_vehicles}, Injured: ${a.num_injured}, Killed: ${a.num_killed} | SOL: ${derived?.solDate || "?"} | Persons: ${derived?.allPartiesString || "?"}`;
  }, [extractedData, currentStage, derived]);

  const getAIResponse = useCallback(async (msg) => {
    try {
      const r = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-api-key": ANTHROPIC_API_KEY_FOR_VOICE, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" },
        body: JSON.stringify({ model: "claude-sonnet-4-20250514", max_tokens: 300, system: `You are a voice assistant in a legal intake command center. Help paralegals review police report data. Be concise (1-3 sentences).\n\nCurrent matter: ${buildContext()}`, messages: [{ role: "user", content: msg }] }),
      });
      const d = await r.json();
      return d.content?.[0]?.text || "Could you try again?";
    } catch { return "Connection issue. Please try again."; }
  }, [buildContext]);

  const speak = useCallback(async (text) => {
    if (ELEVENLABS_API_KEY === "ELEVENLABS_API_KEY") return;
    setIsSpeaking(true);
    try {
      const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${ELEVENLABS_VOICE_ID}`, {
        method: "POST", headers: { "Content-Type": "application/json", "xi-api-key": ELEVENLABS_API_KEY },
        body: JSON.stringify({ text, model_id: "eleven_turbo_v2_5", voice_settings: { stability: 0.5, similarity_boost: 0.75, style: 0.1 } }),
      });
      if (!r.ok) throw new Error();
      const blob = await r.blob();
      const url = URL.createObjectURL(blob);
      if (audioRef.current) { audioRef.current.src = url; audioRef.current.onended = () => { setIsSpeaking(false); URL.revokeObjectURL(url); }; await audioRef.current.play(); }
    } catch { setIsSpeaking(false); }
  }, []);

  const processMessage = useCallback(async (text) => {
    if (!text.trim()) return;
    setTranscript((p) => [...p, { role: "user", text }]);
    setIsThinking(true);
    const response = await getAIResponse(text);
    setIsThinking(false);
    setTranscript((p) => [...p, { role: "assistant", text: response }]);
    await speak(response);
  }, [getAIResponse, speak]);

  const startListening = useCallback(() => {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { setTranscript((p) => [...p, { role: "system", text: "Speech recognition not supported." }]); return; }
    const rec = new SR(); rec.continuous = false; rec.interimResults = true; rec.lang = "en-US";
    rec.onstart = () => setIsListening(true);
    rec.onresult = (e) => setCurrentInput(e.results[e.results.length - 1][0].transcript);
    rec.onend = () => { setIsListening(false); if (currentInput.trim()) { processMessage(currentInput); setCurrentInput(""); } };
    rec.onerror = () => setIsListening(false);
    rec.start();
  }, [currentInput, processMessage]);

  if (!isOpen) return <button onClick={() => setIsOpen(true)} style={{ position: "fixed", bottom: 24, right: 24, width: 56, height: 56, borderRadius: "50%", background: "linear-gradient(135deg, #1e40af, #7c3aed)", border: "none", color: "#fff", fontSize: 22, cursor: "pointer", boxShadow: "0 4px 20px rgba(124,58,237,0.4)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1000 }}>⚖️</button>;

  return (
    <div style={{ position: "fixed", bottom: 24, right: 24, width: 380, height: 480, borderRadius: 16, background: "linear-gradient(180deg, #0f172a, #1a1f35)", border: "1px solid #334155", boxShadow: "0 8px 32px rgba(0,0,0,0.6)", display: "flex", flexDirection: "column", overflow: "hidden", zIndex: 1000 }}>
      <div style={{ padding: "12px 16px", borderBottom: "1px solid #1e293b", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <div style={{ width: 8, height: 8, borderRadius: "50%", background: isSpeaking ? "#22c55e" : isListening ? "#ef4444" : isThinking ? "#f59e0b" : "#3b82f6" }} />
          <span style={{ fontSize: 13, fontWeight: 700, color: "#e2e8f0" }}>Legal AI Assistant</span>
          <span style={{ fontSize: 10, color: "#64748b" }}>{isListening ? "Listening..." : isSpeaking ? "Speaking..." : isThinking ? "Thinking..." : "Ready"}</span>
        </div>
        <button onClick={() => setIsOpen(false)} style={{ background: "none", border: "none", color: "#64748b", cursor: "pointer", fontSize: 18 }}>✕</button>
      </div>
      <div ref={scrollRef} style={{ flex: 1, overflow: "auto", padding: "12px 16px", display: "flex", flexDirection: "column", gap: 8 }}>
        {transcript.length === 0 && <div style={{ textAlign: "center", padding: "40px 20px", color: "#475569" }}><div style={{ fontSize: 32, marginBottom: 8 }}>⚖️</div><div style={{ fontSize: 13 }}>Ask about this case</div><div style={{ fontSize: 11, marginTop: 4, color: "#334155" }}>Try: "Summarize the accident"</div></div>}
        {transcript.map((m, i) => <div key={i} style={{ alignSelf: m.role === "user" ? "flex-end" : "flex-start", maxWidth: "85%", padding: "8px 12px", borderRadius: m.role === "user" ? "12px 12px 2px 12px" : "12px 12px 12px 2px", background: m.role === "user" ? "#1e40af" : "#1e293b", color: "#e2e8f0", fontSize: 12, lineHeight: 1.5 }}>{m.text}</div>)}
        {isThinking && <div style={{ alignSelf: "flex-start", padding: "8px 12px", borderRadius: "12px 12px 12px 2px", background: "#1e293b", color: "#64748b", fontSize: 12 }}>● ● ●</div>}
      </div>
      <div style={{ padding: "12px 16px", borderTop: "1px solid #1e293b", display: "flex", gap: 8 }}>
        <button onClick={startListening} disabled={isListening || isSpeaking || isThinking} style={{ width: 40, height: 40, borderRadius: "50%", border: "none", background: isListening ? "#ef4444" : "linear-gradient(135deg, #1e40af, #3b82f6)", color: "#fff", fontSize: 16, cursor: "pointer", flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center" }}>🎙️</button>
        <input type="text" value={textInput} onChange={(e) => setTextInput(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && textInput.trim()) { processMessage(textInput); setTextInput(""); } }} placeholder="Type or speak..." style={{ flex: 1, padding: "8px 12px", background: "#1e293b", border: "1px solid #334155", borderRadius: 20, color: "#e2e8f0", fontSize: 12, outline: "none" }} />
        <button onClick={() => { if (textInput.trim()) { processMessage(textInput); setTextInput(""); } }} style={{ width: 40, height: 40, borderRadius: "50%", border: "none", background: textInput.trim() ? "#22c55e" : "#334155", color: "#fff", fontSize: 14, cursor: "pointer", flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center" }}>↑</button>
      </div>
      <audio ref={audioRef} style={{ display: "none" }} />
    </div>
  );
}

// ============================================================
// MAIN APP
// ============================================================

export default function IntakeCommandCenter() {
  const [documents, setDocuments] = useState([]);
  const [selectedDocId, setSelectedDocId] = useState(null);
  const [checkedDocs, setCheckedDocs] = useState(new Set());
  const [currentStage, setCurrentStage] = useState("uploaded");
  const [isProcessing, setIsProcessing] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");
  const [error, setError] = useState(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const fileInputRef = useRef(null);

  const selectedDoc = documents.find((d) => d.id === selectedDocId);
  const extractedData = selectedDoc?.extractedData || null;
  const derived = extractedData ? computeDerived(extractedData) : {};

  const addFiles = useCallback(async (files) => {
    const newDocs = [];
    for (const file of files) {
      const thumbnail = file.type.startsWith("image/") ? URL.createObjectURL(file) : null;
      newDocs.push({ id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, file, thumbnail, url: URL.createObjectURL(file), status: "pending", extractedData: null });
    }
    setDocuments((prev) => [...prev, ...newDocs]);
    if (!selectedDocId && newDocs.length > 0) setSelectedDocId(newDocs[0].id);
    setStatusMessage(`Added ${newDocs.length} document${newDocs.length > 1 ? "s" : ""}`);
  }, [selectedDocId]);

  const handleFileInput = useCallback((e) => { if (e.target.files?.length) addFiles(Array.from(e.target.files)); e.target.value = ""; }, [addFiles]);
  const handleDrop = useCallback((e) => { e.preventDefault(); setIsDragOver(false); if (e.dataTransfer.files?.length) addFiles(Array.from(e.dataTransfer.files)); }, [addFiles]);
  const removeDoc = useCallback((id) => { setDocuments((p) => p.filter((d) => d.id !== id)); if (selectedDocId === id) { const remaining = documents.filter((d) => d.id !== id); setSelectedDocId(remaining.length > 0 ? remaining[0].id : null); } }, [selectedDocId, documents]);

  const extractDocument = useCallback(async (docId) => {
    const doc = documents.find((d) => d.id === docId);
    if (!doc) return;
    setDocuments((p) => p.map((d) => d.id === docId ? { ...d, status: "extracting" } : d));
    setError(null);
    setStatusMessage(`Extracting: ${doc.file.name}...`);
    try {
      const base64 = await fileToBase64(doc.file);
      const response = await fetch(EXTRACTION_WEBHOOK, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pdf_base64: base64, matter_id: MATTER_ID, contact_id: CONTACT_ID }) });
      if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
      const data = await response.json();
      setDocuments((p) => p.map((d) => d.id === docId ? { ...d, status: "extracted", extractedData: data } : d));
      setCurrentStage("extracted");
      setStatusMessage(`Extracted: ${doc.file.name}`);
    } catch (err) {
      setDocuments((p) => p.map((d) => d.id === docId ? { ...d, status: "error" } : d));
      setError(`Extraction failed: ${err.message}`);
    }
  }, [documents]);

  const extractAll = useCallback(async () => {
    const toExtract = documents.filter((d) => checkedDocs.has(d.id) && d.status === "pending");
    for (const doc of toExtract) await extractDocument(doc.id);
    setCheckedDocs(new Set());
  }, [documents, checkedDocs, extractDocument]);

  const toggleCheck = useCallback((id) => {
    setCheckedDocs((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }, []);

  const toggleAllPending = useCallback(() => {
    const pendingIds = documents.filter((d) => d.status === "pending").map((d) => d.id);
    const allChecked = pendingIds.every((id) => checkedDocs.has(id));
    if (allChecked) {
      setCheckedDocs(new Set());
    } else {
      setCheckedDocs(new Set(pendingIds));
    }
  }, [documents, checkedDocs]);

  const handleFieldChange = useCallback((path, value) => {
    if (!selectedDocId) return;
    setDocuments((p) => p.map((d) => d.id !== selectedDocId ? d : { ...d, extractedData: setNestedValue(d.extractedData, path, value) }));
  }, [selectedDocId]);

  const handlePersonsChange = useCallback((persons) => {
    if (!selectedDocId) return;
    setDocuments((p) => p.map((d) => d.id !== selectedDocId ? d : { ...d, extractedData: { ...d.extractedData, persons_involved: persons } }));
  }, [selectedDocId]);

  const handleApprove = useCallback(async () => {
    if (!extractedData) return;
    setIsProcessing(true); setCurrentStage("verified"); setStatusMessage("Pushing to Clio..."); setError(null);
    try {
      const d = computeDerived(extractedData);
      const payload = {
        matter_id: MATTER_ID, contact_id: CONTACT_ID, contact_email: CONTACT_EMAIL,
        contact_first_name: d.plaintiffFirstName, contact_last_name: d.plaintiffDisplay?.split(" ").slice(1).join(" ") || "",
        accident: { date: extractedData.accident?.date || "", date_iso: d.accidentDateIso, day_of_week: extractedData.accident?.day_of_week || "", time: extractedData.accident?.time || "", report_number: extractedData.accident?.report_number || "", precinct: extractedData.accident?.precinct || "", borough: extractedData.accident?.borough || "", road: extractedData.accident?.road || "", intersecting_street: extractedData.accident?.intersecting_street || "", location_full: d.locationFull, description: extractedData.accident?.description || "", diagram_type: extractedData.accident?.diagram_type || "", num_vehicles: extractedData.accident?.num_vehicles || "", num_injured: extractedData.accident?.num_injured || "", num_killed: extractedData.accident?.num_killed || "" },
        plaintiff: { full_name: d.plaintiffDisplay, dob: extractedData.vehicle1?.dob || "", sex: extractedData.vehicle1?.sex || "", license_id: extractedData.vehicle1?.license_id || "", address: extractedData.vehicle1?.address_street || "", city: extractedData.vehicle1?.address_city || "", state: extractedData.vehicle1?.address_state || "", zip: extractedData.vehicle1?.address_zip || "", vehicle_year_make: extractedData.vehicle1?.vehicle_year_make || "", vehicle_type: extractedData.vehicle1?.vehicle_type || "", plate_number: extractedData.vehicle1?.plate_number || "", insurance_code: extractedData.vehicle1?.insurance_code || "", registration_name: extractedData.vehicle1?.registration_name || "" },
        defendant: { full_name: d.defendantDisplay, dob: extractedData.vehicle2?.dob || "", sex: extractedData.vehicle2?.sex || "", license_id: extractedData.vehicle2?.license_id || "", address: extractedData.vehicle2?.address_street || "", city: extractedData.vehicle2?.address_city || "", state: extractedData.vehicle2?.address_state || "", zip: extractedData.vehicle2?.address_zip || "", vehicle_year_make: extractedData.vehicle2?.vehicle_year_make || "", vehicle_type: extractedData.vehicle2?.vehicle_type || "", plate_number: extractedData.vehicle2?.plate_number || "", insurance_code: extractedData.vehicle2?.insurance_code || "", registration_name: extractedData.vehicle2?.registration_name || "" },
        all_parties_involved: d.allPartiesString, statute_of_limitations_date_iso: d.solDateIso,
        email_summary: `On ${extractedData.accident?.date || "the date of the accident"}, while traveling on ${extractedData.accident?.road || "the roadway"}${extractedData.accident?.intersecting_street ? ` near ${extractedData.accident.intersecting_street}` : ""} in ${extractedData.accident?.borough || "New York"}, your vehicle was involved in a ${(extractedData.accident?.diagram_type || "motor vehicle accident").toLowerCase()}.`,
      };
      const response = await fetch(PIPELINE_WEBHOOK, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      if (!response.ok) throw new Error(`${response.status}`);
      setCurrentStage("clio_updated"); setStatusMessage("Clio updated — generating agreement...");
      await new Promise((r) => setTimeout(r, 3000));
      setCurrentStage("agreement"); setStatusMessage("Agreement generated — sending email...");
      await new Promise((r) => setTimeout(r, 2000));
      setCurrentStage("email_sent"); setStatusMessage("✅ Complete! Email sent with retainer agreement.");
    } catch (err) { setError(`Processing failed: ${err.message}`); } finally { setIsProcessing(false); }
  }, [extractedData]);

  const renderPreview = () => {
    if (!selectedDoc) return null;
    const { file, url } = selectedDoc;
    if (file.type === "application/pdf") return <iframe src={url} style={{ width: "100%", height: "100%", border: "none" }} title="Doc" />;
    if (file.type.startsWith("image/")) return <img src={url} alt={file.name} style={{ maxWidth: "100%", maxHeight: "100%", objectFit: "contain" }} />;
    return <div style={{ padding: 20, color: "#94a3b8", fontSize: 13 }}>Preview not available for this file type. AI extraction will still process it.</div>;
  };

  const pendingCount = documents.filter((d) => d.status === "pending").length;
  const extractedCount = documents.filter((d) => d.status === "extracted").length;

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100vh", background: "#0a0f1a", color: "#e2e8f0", fontFamily: "'Geist', 'SF Pro Display', -apple-system, sans-serif" }} onDragOver={(e) => { e.preventDefault(); setIsDragOver(true); }} onDragLeave={() => setIsDragOver(false)} onDrop={handleDrop}>

      {isDragOver && (
        <div style={{ position: "fixed", inset: 0, zIndex: 999, background: "rgba(59,130,246,0.15)", border: "3px dashed #3b82f6", display: "flex", alignItems: "center", justifyContent: "center", pointerEvents: "none" }}>
          <div style={{ background: "#1e293b", padding: "24px 40px", borderRadius: 12, boxShadow: "0 8px 32px rgba(0,0,0,0.5)", textAlign: "center" }}>
            <div style={{ fontSize: 32, marginBottom: 8 }}>📎</div>
            <div style={{ fontSize: 16, fontWeight: 700, color: "#e2e8f0" }}>Drop files here</div>
            <div style={{ fontSize: 12, color: "#64748b", marginTop: 4 }}>PDF, images, Word docs, text files</div>
          </div>
        </div>
      )}

      {/* HEADER */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "12px 24px", background: "linear-gradient(135deg, #0f172a, #1a1f35)", borderBottom: "1px solid #1e293b" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <div style={{ width: 36, height: 36, borderRadius: 8, background: "linear-gradient(135deg, #1a3a5c, #2563eb)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 18 }}>⚖️</div>
          <div>
            <div style={{ fontSize: 15, fontWeight: 800, color: "#f1f5f9" }}>Richards & Law</div>
            <div style={{ fontSize: 10, fontWeight: 500, color: "#64748b", textTransform: "uppercase", letterSpacing: "0.1em" }}>Intake Command Center</div>
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          {documents.length > 0 && <div style={{ fontSize: 11, color: "#64748b" }}>{documents.length} doc{documents.length !== 1 ? "s" : ""} • {extractedCount} extracted</div>}
          {derived.plaintiffDisplay && <div style={{ textAlign: "right" }}><div style={{ fontSize: 13, fontWeight: 700 }}>{derived.plaintiffDisplay} vs. {derived.defendantDisplay}</div><div style={{ fontSize: 11, color: "#64748b" }}>SOL: {derived.solDate}</div></div>}
        </div>
      </div>

      <PipelineTracker currentStage={currentStage} />

      {(statusMessage || error) && (
        <div style={{ padding: "8px 24px", background: error ? "#7f1d1d" : "#172554", borderBottom: "1px solid #1e293b", fontSize: 12, fontWeight: 500 }}>
          {error ? <span style={{ color: "#fca5a5" }}>⚠ {error}</span> : <span style={{ color: "#93c5fd" }}>◉ {statusMessage}</span>}
        </div>
      )}

      {/* MAIN */}
      <div style={{ flex: 1, display: "flex", overflow: "hidden" }}>
        {/* LEFT: Queue + Preview */}
        <div style={{ width: "45%", borderRight: "1px solid #1e293b", display: "flex", flexDirection: "column", background: "#0f172a" }}>
          {/* Document header */}
          <div style={{ padding: "10px 14px", borderBottom: "1px solid #1e293b" }}>
            {/* Top row: title + add button */}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <span style={{ fontSize: 11, fontWeight: 700, color: "#94a3b8", textTransform: "uppercase", letterSpacing: "0.05em" }}>📋 Documents ({documents.length})</span>
              <div>
                <input ref={fileInputRef} type="file" accept={ACCEPT_STRING} onChange={handleFileInput} style={{ display: "none" }} multiple />
                <button onClick={() => fileInputRef.current?.click()} style={{ padding: "5px 12px", background: "linear-gradient(135deg, #1e40af, #3b82f6)", color: "#fff", border: "none", borderRadius: 6, fontSize: 10, fontWeight: 700, cursor: "pointer" }}>+ Add Files</button>
              </div>
            </div>
            {/* Action bar: appears when there are pending docs */}
            {pendingCount > 0 && (
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: 8, padding: "6px 10px", background: "#1e293b", borderRadius: 6 }}>
                <button onClick={toggleAllPending} style={{ padding: "3px 10px", background: "none", border: "1px solid #475569", borderRadius: 4, fontSize: 10, color: "#94a3b8", cursor: "pointer", fontWeight: 600 }}>
                  {documents.filter((d) => d.status === "pending").every((d) => checkedDocs.has(d.id)) && pendingCount > 0 ? "Deselect All" : "Select All"}
                </button>
                {checkedDocs.size > 0 && (() => {
                  const selectedPendingCount = [...checkedDocs].filter((id) => documents.find((d) => d.id === id)?.status === "pending").length;
                  return selectedPendingCount > 0 ? (
                    <button onClick={extractAll} style={{ padding: "4px 14px", background: "linear-gradient(135deg, #15803d, #22c55e)", color: "#fff", border: "none", borderRadius: 5, fontSize: 10, fontWeight: 700, cursor: "pointer", boxShadow: "0 2px 8px rgba(34,197,94,0.25)" }}>
                      🤖 Extract {selectedPendingCount} Selected
                    </button>
                  ) : null;
                })()}
                {checkedDocs.size === 0 && <span style={{ fontSize: 10, color: "#475569" }}>{pendingCount} pending</span>}
              </div>
            )}
          </div>

          <div style={{ overflow: "auto", padding: "6px 10px", display: "flex", flexDirection: "column", gap: 4, borderBottom: "1px solid #1e293b" }}>
            {documents.length === 0 ? (
              <div style={{ textAlign: "center", padding: "20px 16px" }}>
                <div style={{ fontSize: 28, marginBottom: 8, opacity: 0.3 }}>📎</div>
                <div style={{ fontSize: 12, color: "#64748b" }}>Drag & drop files or click "Add Files"</div>
                <div style={{ fontSize: 10, color: "#475569", marginTop: 4 }}>PDF, PNG, JPG, TIFF, DOCX, TXT</div>
              </div>
            ) : documents.map((doc) => {
              const typeInfo = getFileTypeInfo(doc.file);
              const isSelected = doc.id === selectedDocId;
              const isChecked = checkedDocs.has(doc.id);
              const isPending = doc.status === "pending";
              return (
                <div key={doc.id} onClick={() => setSelectedDocId(doc.id)} style={{ display: "flex", alignItems: "center", gap: 8, padding: "6px 8px", background: isSelected ? "#1e3a5f" : "transparent", border: `1px solid ${isSelected ? "#3b82f6" : "transparent"}`, borderRadius: 6, cursor: "pointer", transition: "all 0.15s" }}>
                  {/* Checkbox for pending docs */}
                  <div onClick={(e) => { e.stopPropagation(); if (isPending) toggleCheck(doc.id); }} style={{ width: 18, height: 18, borderRadius: 4, border: `2px solid ${isPending ? (isChecked ? "#3b82f6" : "#475569") : "#1e293b"}`, background: isChecked && isPending ? "#3b82f6" : "transparent", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, cursor: isPending ? "pointer" : "default", transition: "all 0.15s", opacity: isPending ? 1 : 0.3 }}>
                    {isChecked && isPending && <span style={{ color: "#fff", fontSize: 11, fontWeight: 700, lineHeight: 1 }}>✓</span>}
                  </div>
                  {/* File icon */}
                  <div style={{ width: 28, height: 28, borderRadius: 5, background: `${typeInfo.color}18`, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 14, flexShrink: 0, border: `1px solid ${typeInfo.color}33`, overflow: "hidden" }}>
                    {doc.thumbnail ? <img src={doc.thumbnail} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : typeInfo.icon}
                  </div>
                  <div style={{ flex: 1, minWidth: 0, display: "flex", alignItems: "center", gap: 6 }}>
                    <span style={{ fontSize: 11, fontWeight: 600, color: "#e2e8f0", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{doc.file.name.replace(/[-_]/g, " ").replace(/\.[^.]+$/, "")}</span>
                    <span style={{ fontSize: 8, fontWeight: 700, padding: "1px 4px", borderRadius: 3, background: `${typeInfo.color}22`, color: typeInfo.color, textTransform: "uppercase", flexShrink: 0 }}>{typeInfo.label}</span>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 4, flexShrink: 0 }}>
                    {doc.status === "extracting" && <span style={{ fontSize: 9, color: "#f59e0b" }}>⏳</span>}
                    {doc.status === "extracted" && <span style={{ fontSize: 9, color: "#22c55e" }}>✓</span>}
                    {doc.status === "error" && <span style={{ fontSize: 9, color: "#ef4444" }}>⚠</span>}
                    <button onClick={(e) => { e.stopPropagation(); removeDoc(doc.id); }} style={{ background: "none", border: "none", color: "#475569", cursor: "pointer", fontSize: 11, padding: 2, lineHeight: 1 }}>✕</button>
                  </div>
                </div>
              );
            })}
          </div>

          <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", overflow: "auto", position: "relative" }}>
            {selectedDoc ? (
              <>
                {renderPreview()}
                {selectedDoc.status === "pending" && <div style={{ position: "absolute", bottom: 12, left: "50%", transform: "translateX(-50%)", padding: "6px 16px", background: "#1e293bdd", borderRadius: 6, fontSize: 11, color: "#94a3b8", backdropFilter: "blur(4px)" }}>☑ Check this document to include in extraction</div>}
              </>
            ) : <div style={{ textAlign: "center", padding: 40 }}><div style={{ fontSize: 48, opacity: 0.3 }}>📄</div><div style={{ fontSize: 14, color: "#64748b", marginTop: 12 }}>Select a document to preview</div></div>}
          </div>
        </div>

        {/* RIGHT: Fields */}
        <div style={{ flex: 1, display: "flex", flexDirection: "column", overflow: "hidden" }}>
          {!extractedData ? (
            <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center" }}><div style={{ textAlign: "center", padding: 40 }}><div style={{ fontSize: 48, opacity: 0.3 }}>🤖</div><div style={{ fontSize: 14, color: "#64748b", marginTop: 12 }}>{documents.length > 0 ? "Extract a document to see data" : "Upload documents to get started"}</div></div></div>
          ) : (
            <>
              <div style={{ flex: 1, overflow: "auto", padding: "16px 16px 100px 16px" }}>
                {FIELD_SECTIONS.map((s) => (
                  <SectionCard key={s.title} title={s.title} icon={s.icon} color={s.color}>
                    {s.special === "persons" ? <PersonsTable persons={extractedData.persons_involved || []} onChange={handlePersonsChange} /> : (
                      <div style={{ display: "grid", gridTemplateColumns: s.fields.some((f) => f.type === "textarea") ? "1fr" : "1fr 1fr", gap: "0 12px" }}>
                        {s.fields.map((f) => <div key={f.key} style={{ gridColumn: f.type === "textarea" ? "1 / -1" : "auto" }}><FieldInput label={f.label} value={getNestedValue(extractedData, f.key)} onChange={(v) => handleFieldChange(f.key, v)} type={f.type || "text"} /></div>)}
                      </div>
                    )}
                  </SectionCard>
                ))}
                <SectionCard title="Computed Fields" icon="⚡" color="#06b6d4" defaultOpen={false}>
                  <div style={{ fontSize: 12, color: "#94a3b8", lineHeight: 1.8 }}>
                    <div><strong style={{ color: "#e2e8f0" }}>Plaintiff:</strong> {derived.plaintiffDisplay}</div>
                    <div><strong style={{ color: "#e2e8f0" }}>Defendant:</strong> {derived.defendantDisplay}</div>
                    <div><strong style={{ color: "#e2e8f0" }}>SOL:</strong> {derived.solDate}</div>
                    <div><strong style={{ color: "#e2e8f0" }}>Location:</strong> {derived.locationFull}</div>
                    <div><strong style={{ color: "#e2e8f0" }}>Booking:</strong> {derived.bookingType}</div>
                    <div><strong style={{ color: "#e2e8f0" }}>Parties:</strong> {derived.allPartiesString}</div>
                  </div>
                </SectionCard>
              </div>
              <div style={{ padding: 16, borderTop: "1px solid #1e293b", background: "linear-gradient(180deg, #0f172a, #0a0f1a)" }}>
                <button onClick={handleApprove} disabled={isProcessing || currentStage === "email_sent"} style={{ width: "100%", padding: 14, background: currentStage === "email_sent" ? "linear-gradient(135deg, #15803d, #22c55e)" : isProcessing ? "#334155" : "linear-gradient(135deg, #1e40af, #3b82f6)", color: "#fff", border: "none", borderRadius: 8, fontSize: 14, fontWeight: 800, cursor: isProcessing || currentStage === "email_sent" ? "not-allowed" : "pointer", boxShadow: isProcessing ? "none" : "0 4px 12px rgba(59,130,246,0.3)" }}>
                  {currentStage === "email_sent" ? "✓ Pipeline Complete — Email Sent" : isProcessing ? "⏳ Processing..." : "✓ Approve & Process"}
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      <VoiceAssistant extractedData={extractedData} currentStage={currentStage} derived={derived} />
    </div>
  );
}
