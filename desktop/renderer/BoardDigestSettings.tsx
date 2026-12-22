import { useEffect, useRef, useState, type FormEvent, type MouseEvent } from "react";
import { Clock3, Info, LoaderCircle } from "lucide-react";
import lottie from "lottie-web/build/player/lottie_light";
import { defaultSchedule, nextBoardCheck, type BoardSchedule, type ScheduleStatus } from "../../shared/board-digest";
import { BoardTooltipButton } from "./BoardsView";
import SettingsAction from "./SettingsAction";
import touch from "./board-touch.json";
import "./board-digest.css";

const providers = [
  { label: "Gmail", host: "smtp.gmail.com", port: 465 },
  { label: "iCloud Mail", host: "smtp.mail.me.com", port: 587 },
  { label: "Yahoo Mail", host: "smtp.mail.yahoo.com", port: 465 },
  { label: "Other SMTP", host: "", port: 587 },
] as const;
const weekdays = [1,2,3,4,5,6,0];
const dayNames = ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
const initial: ScheduleStatus = { schedule: defaultSchedule, verified: false, next: null, running: false, notice: "", error: "" };
const nextLabel = (date: number) => new Date(date).toLocaleString(undefined,
  { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const zone = new Intl.DateTimeFormat(undefined, { timeZoneName: "short" }).formatToParts().find(p => p.type === "timeZoneName")?.value;
function message(error: unknown) {
  return error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, "") : "Couldn’t save the schedule.";
}

function DigestSwitch({ checked, disabled, onChange }: { checked: boolean; disabled: boolean; onChange(): void }) {
  const ripple = useRef<HTMLSpanElement>(null);
  const timer = useRef<ReturnType<typeof lottie.loadAnimation> | null>(null);
  useEffect(() => () => timer.current?.destroy(), []);
  function toggle(event: MouseEvent<HTMLButtonElement>) {
    if (disabled) return;
    onChange();
    const node = ripple.current;
    if (!node || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    node.style.left = (event.detail ? event.clientX - bounds.left : 18) + "px";
    node.style.top = (event.detail ? event.clientY - bounds.top : bounds.height/2) + "px";
    timer.current?.destroy();
    timer.current = lottie.loadAnimation({ container: node, renderer: "svg", loop: false, autoplay: true,
      animationData: structuredClone(touch), rendererSettings: { focusable: false } });
  }
  return <button type="button" className="digest-toggle" role="switch" aria-checked={checked}
    aria-controls="digest-options" disabled={disabled} onClick={toggle}>
    <span className="thinking-switch" aria-hidden="true" aria-checked={checked} />
    Check all boards automatically<span aria-hidden="true" className="digest-ripple" ref={ripple} />
  </button>;
}

export default function BoardDigestSettings() {
  const [status, setStatus] = useState(initial);
  const [draft, setDraft] = useState(defaultSchedule);
  const [provider, setProvider] = useState("");
  const [editing, setEditing] = useState(false);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [confirmRemove, setConfirmRemove] = useState(false);
  const saved = status.schedule;
  const setup = !status.verified || editing;
  const changed = JSON.stringify(draft) !== JSON.stringify(saved) || editing;
  const next = changed ? nextBoardCheck(draft, new Date()) : status.next;

  function reset(value: ScheduleStatus) {
    setStatus(value);
    setDraft(value.schedule);
    setProvider(providers.find(item => item.host === value.schedule.smtp.host && item.port === value.schedule.smtp.port)?.host || "");
    setEditing(false); setPassword(""); setConfirmRemove(false); setError("");
  }
  useEffect(() => {
    let live = true;
    const unsubscribe = window.desktop!.onBoardSchedule(value => { if (live) setStatus(value); });
    window.desktop!.boardSchedule().then(value => { if (live) reset(value); })
      .catch(cause => { if (live) setError(message(cause)); }).finally(() => { if (live) setBusy(false); });
    return () => { live = false; unsubscribe(); };
  }, []);

  const change = (fields: Partial<BoardSchedule>) => { setDraft(old => ({...old, ...fields})); setError(""); };
  const smtp = (fields: Partial<BoardSchedule["smtp"]>) => change({ smtp: { ...draft.smtp, ...fields } });
  async function persist(value: BoardSchedule | null, secret?: string) {
    if (busy) return;
    setBusy(true); setError("");
    try {
      const result = value ? await window.desktop!.saveBoardSchedule(value, secret) : await window.desktop!.removeBoardSchedule();
      reset(result);
    } catch (cause) { setError(message(cause)); }
    finally { setBusy(false); }
  }
  function toggle() {
    if (!status.verified) {
      if (draft.enabled) reset(status);
      else change({enabled:true});
    } else void persist({...saved, enabled:!saved.enabled});
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!changed || status.running || !draft.enabled || busy) return;
    if (!draft.days.length) { setError("Choose at least one day."); return; }
    const from = draft.smtp.from.trim() || draft.email.trim();
    const username = (provider ? "" : draft.smtp.username.trim()) || from;
    void persist({...draft, smtp:{...draft.smtp,from,username}}, setup ? password : undefined);
  }
  const mailEditor = <div className="digest-mail">
    <div className="digest-grid">
      <label className="field"><span>Send with</span>
        <select value={provider} onChange={event => {
          const choice = providers.find(p => p.host === event.target.value)!;
          setProvider(choice.host); setPassword("");
          smtp({host:choice.host,port:choice.port,username:""});
        }}>
          {providers.map(p => <option key={p.label} value={p.host}>{p.label}</option>)}
        </select>
      </label>
      <label className="field"><span>Sender email</span><input type="email" autoComplete="off"
        placeholder={draft.email || "Same as recipient"} value={draft.smtp.from} onChange={e => smtp({from:e.target.value})} /></label>
      <label className="field"><span>App password</span>
        <input type="password" autoComplete="new-password" required maxLength={2048} value={password} placeholder="Mail app password"
          onChange={e => { setPassword(e.target.value); setError(""); }} /></label>
      {!provider && <>
        <label className="field"><span>SMTP server</span><input required type="text" autoComplete="off" value={draft.smtp.host}
          onChange={e => smtp({host:e.target.value})} placeholder="smtp.example.com" /></label>
        <label className="field"><span>Port</span><select value={draft.smtp.port} onChange={e => smtp({port:e.target.value==="465"?465:587})}>
          <option value="587">587 · STARTTLS</option><option value="465">465 · TLS</option></select></label>
        <label className="field"><span>Username</span><input autoComplete="off" placeholder="Same as sender" value={draft.smtp.username}
          onChange={e => smtp({username:e.target.value})} /></label>
      </>}
    </div>
  </div>;
  return <section className="settings-section" aria-labelledby="digest-heading">
    <div className="settings-section-heading digest-heading"><h2 id="digest-heading">Boards</h2>
      <BoardTooltipButton label="About scheduled checks" className="digest-info"
        content="Your PC must be awake and Zebby must be running. You can minimize Zebby.">
        <Info size={15} strokeWidth={1.7} aria-hidden="true" />
      </BoardTooltipButton>
    </div>
    <form className="settings-content digest-settings" onSubmit={submit}>
      <DigestSwitch checked={draft.enabled} disabled={busy} onChange={toggle} />
      <fieldset id="digest-options" hidden={!draft.enabled} disabled={busy || !draft.enabled}>
        <div className="digest-grid">
          <label className="field"><span>Frequency</span><select value={draft.frequency} onChange={event => {
            const frequency = event.target.value as BoardSchedule["frequency"];
            change({frequency, days:frequency==="weekly"?[draft.days[0] ?? 1]:frequency==="custom"?draft.days:defaultSchedule.days});
          }}>
            <option value="weekdays">Weekdays</option><option value="daily">Every day</option>
            <option value="weekly">Weekly</option><option value="custom">Custom days</option>
          </select></label>
          <label className="field"><span>Time{zone ? " ("+zone+")" : ""}</span>
            <input type="time" required value={draft.time} onChange={e => change({time:e.target.value})} /></label>
          <label className="field"><span>Email new openings to</span>
            <input type="email" required maxLength={254} autoComplete="off" placeholder="you@example.com"
              value={draft.email} onChange={e => {
                const email = e.target.value;
                change({email});
                if (!status.verified && !provider && !draft.smtp.host && !password) {
                  const choice=providers.find(p=> p.host && [p.host.split(".")[1]+".com", ...(p.label==="iCloud Mail"?["icloud.com"]:[])].includes(email.split("@")[1]?.toLowerCase()));
                  if (choice) { setProvider(choice.host); change({smtp:{...draft.smtp,host:choice.host,port:choice.port}}); }
                }
              }} /></label>
          {draft.frequency === "weekly" && <label className="field"><span>Day</span>
            <select value={draft.days[0]} onChange={e=>change({days:[Number(e.target.value)]})}>
              {weekdays.map(day => <option key={day} value={day}>{dayNames[day]}</option>)}
            </select>
          </label>}
          {draft.frequency === "custom" && <div className="digest-days" role="group" aria-label="Check on">
            {weekdays.map(day => <button type="button" key={day} aria-label={dayNames[day]} aria-pressed={draft.days.includes(day)}
              onClick={() => change({days:weekdays.filter(d => d===day ? !draft.days.includes(d) : draft.days.includes(d))})}>
              {dayNames[day].slice(0,3)}
            </button>)}
          </div>}
        </div>
        {setup && mailEditor}
        {!setup && <div className="digest-sender">Sending from {saved.smtp.from}
          <button type="button" className="digest-link" onClick={() => setEditing(true)}>Edit</button></div>}
        {changed && <div className="settings-actions">
          <SettingsAction variant="primary" type="submit" busy={busy} disabled={status.running || busy || !draft.days.length}>
            {setup ? "Verify and save" : "Save schedule"}
          </SettingsAction>
          {status.verified && <button type="button" className="digest-link" onClick={()=>reset(status)}>Cancel</button>}
        </div>}
        <div className="digest-next" role="status">
          {status.running ? <><LoaderCircle size={14} className="spin" />Checking boards</> :
            next ? <><Clock3 size={14} aria-hidden="true" />{changed ? "First check if saved" : "Next check"} · {nextLabel(next)}</> :
              !draft.days.length ? "Choose at least one day." : "Choose a time."}
        </div>
        {!!status.notice && !changed && !status.running && <div className="digest-note">{status.notice}</div>}
      </fieldset>
      {!draft.enabled && status.verified && <div className="digest-sender">
        {confirmRemove ? <>Remove your schedule and saved mail password?
          <button className="digest-link" type="button" disabled={busy} onClick={()=>void persist(null)}>Remove</button>
          <button className="digest-link" type="button" onClick={()=>setConfirmRemove(false)}>Cancel</button></> :
          <>Paused · {saved.email}<button className="digest-link" type="button" onClick={()=>setConfirmRemove(true)}>Remove schedule</button></>}
      </div>}
      {(error || (!changed && status.error)) && <div className="digest-warning" role="alert">{error || status.error}</div>}
    </form>
  </section>;
}
