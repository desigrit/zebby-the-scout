import { useEffect, useRef, useState, type FormEvent, type MouseEvent } from "react";
import { Clock3, Info, LoaderCircle } from "lucide-react";
import lottie from "lottie-web/build/player/lottie_light";
import { defaultSchedule, nextBoardCheck, type BoardSchedule, type ScheduleStatus } from "../../shared/board-digest";
import { BoardTooltipButton } from "./BoardsView";
import SettingsAction from "./SettingsAction";
import touch from "./board-touch.json";
import "./board-digest.css";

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
  const [sentTo, setSentTo] = useState("");
  const [code, setCode] = useState("");
  const [cooldown, setCooldown] = useState(0);
  const codeInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [confirmRemove, setConfirmRemove] = useState(false);
  const saved = status.schedule;
  const email = draft.email.trim();
  const setup = !status.verified || email !== saved.email;
  const verifying = setup && !!email && sentTo === email;
  const changed = JSON.stringify(draft) !== JSON.stringify(saved);
  const next = changed ? nextBoardCheck(draft, new Date()) : status.next;

  function reset(value: ScheduleStatus) {
    setStatus(value);
    setDraft(value.schedule);
    setSentTo(""); setCode(""); setConfirmRemove(false); setError("");
  }
  useEffect(() => {
    let live = true;
    const unsubscribe = window.desktop!.onBoardSchedule(value => {
      if (!live) return;
      if (!value.verified && value.error && !value.schedule.enabled) reset(value);
      else setStatus(value);
    });
    window.desktop!.boardSchedule().then(value => { if (live) reset(value); })
      .catch(cause => { if (live) setError(message(cause)); }).finally(() => { if (live) setBusy(false); });
    return () => { live = false; unsubscribe(); };
  }, []);

  const change = (fields: Partial<BoardSchedule>) => { setDraft(old => ({...old, ...fields})); setError(""); };
  useEffect(() => {
    if (!cooldown) return;
    const id = setTimeout(() => setCooldown(seconds => seconds - 1), 1000);
    return () => clearTimeout(id);
  }, [cooldown]);
  useEffect(() => { if (verifying && !busy) codeInput.current?.focus(); }, [verifying, busy]);
  async function sendCode() {
    if (busy) return;
    setBusy(true); setError("");
    try {
      await window.desktop!.requestBoardCode(email);
      setSentTo(email); setCode(""); setCooldown(60);
    } catch (cause) { setError(message(cause)); }
    finally { setBusy(false); }
  }
  async function persist(value: BoardSchedule | null, verification?: string) {
    if (busy) return;
    setBusy(true); setError("");
    try {
      const result = value ? await window.desktop!.saveBoardSchedule(value, verification) : await window.desktop!.removeBoardSchedule();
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
    if (setup && !verifying) void sendCode();
    else void persist({...draft, email}, setup ? code : undefined);
  }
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
              value={draft.email} onChange={e => { change({email:e.target.value}); setCode(""); }} /></label>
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
        {verifying && <div className="digest-mail">
          <label className="field"><span>Code sent to {sentTo}</span>
            <input inputMode="numeric" autoComplete="one-time-code" aria-label="Verification code" ref={codeInput}
              placeholder="6 digits" maxLength={6} value={code} required pattern="[0-9]{6}"
              onChange={e => { setCode(e.target.value.replace(/\D/g, "")); setError(""); }} />
          </label>
          <button type="button" className="digest-link" disabled={cooldown > 0} onClick={() => void sendCode()}>
            {cooldown ? "Resend in " + cooldown + "s" : "Resend code"}
          </button>
        </div>}
        {changed && <div className="settings-actions">
          <SettingsAction variant="primary" type="submit" busy={busy} disabled={status.running || busy || !draft.days.length || (verifying && code.length !== 6)}>
            {setup ? verifying ? "Verify and save" : "Send code" : "Save schedule"}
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
      {!draft.enabled && !!saved.email && <div className="digest-sender">
        {confirmRemove ? <>Remove your schedule and email?
          <button className="digest-link" type="button" disabled={busy} onClick={()=>void persist(null)}>Remove</button>
          <button className="digest-link" type="button" onClick={()=>setConfirmRemove(false)}>Cancel</button></> :
          <>{status.verified ? "Paused" : "Verification needed"} · {saved.email}<button className="digest-link" type="button" onClick={()=>setConfirmRemove(true)}>Remove schedule</button></>}
      </div>}
      {(error || (!changed && status.error)) && <div className="digest-warning" role="alert">{error || status.error}</div>}
    </form>
  </section>;
}
