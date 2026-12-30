import { usePopupHost } from "./FocusWindow";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { Check, ChevronDown, ChevronRight, Pencil, Plus } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  APPLICATION_STATUSES, INTERVIEW_TYPES, REJECTION_STAGES, CUSTOM_INTERVIEW_LIMIT, declineOrigin,
  type ApplicationOutcome, type ApplicationStatus, type InterviewType, type RejectionStage,
} from "../../lib/application-types";

type Props = {
  value: ApplicationOutcome;
  onChange: (outcome: ApplicationOutcome) => void;
  label: string;
  disabled?: boolean;
  compact?: boolean;
};

function Choice({ value, label = value }: { value: string; label?: string }) {
  return <Menu.RadioItem className="status-menu-item" value={value}>
    {label}<Menu.ItemIndicator><Check size={14} aria-hidden="true" /></Menu.ItemIndicator>
  </Menu.RadioItem>;
}

export default function ApplicationStatusPicker({ value, onChange, label, disabled, compact }: Props) {
  const host = usePopupHost();
  const { status, rejectionStage, interviewType, customInterviewType, declinedFrom } = value;
  const [draft, setDraft] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const editing = draft !== null;
  useLayoutEffect(() => {
    const node = dialog.current;
    if (!node || !editing) return;
    node.showModal();
    node.querySelector("input")?.select();
    return () => node.close();
  }, [editing]);
  function closeEditor() {
    dialog.current?.close();
    setDraft(null);
    trigger.current?.focus({ preventScroll: true });
  }
  function finish(name: string | null) {
    if (disabled || name === "") return;
    closeEditor();
    if (!customInterviewType && name) {
      onChange({ status: "Interview scheduled", interviewType: "Custom", customInterviewType: name, rejectionStage: null, declinedFrom: null });
    } else {
      onChange({ status, rejectionStage, declinedFrom, interviewType: !name && interviewType === "Custom" ? null : interviewType,
        customInterviewType: name });
    }
  }
  function choose(next: ApplicationOutcome) {
    onChange({ ...next, customInterviewType, declinedFrom: next.status === "Declined" ? declineOrigin(value) : null });
  }
  const key = status === "Rejected" ? rejectionStage : status === "Interview scheduled" ? interviewType : null;
  const stage = key === "Custom" ? customInterviewType : key;
  const caption = stage ? `${status} · ${stage}` : status;
  return <><Menu.Root modal={false}>
    <Menu.Trigger ref={trigger} type="button" disabled={disabled} className={compact ? "status-select" : "status-field"}
      data-status={status} data-staged={stage ? "true" : undefined} aria-label={`${label}, ${caption}`} title={caption}>
      <span className="status-selection">{status}{stage && <small>{stage}</small>}</span>
      <ChevronDown size={14} aria-hidden="true" />
    </Menu.Trigger>
    <Menu.Portal container={host}><Menu.Content className="status-menu" align="start" sideOffset={4} collisionPadding={8}
      onCloseAutoFocus={event => { if (dialog.current?.open) event.preventDefault(); }}>
      <Menu.RadioGroup value={status} onValueChange={(next) => choose({ status: next as ApplicationStatus, rejectionStage: null, interviewType: null })}>
        {APPLICATION_STATUSES.map((option) => option === "Rejected" || option === "Interview scheduled" ? <Menu.Sub key={option}>
          <Menu.SubTrigger className="status-menu-item">{option}<ChevronRight size={14} aria-hidden="true" /></Menu.SubTrigger>
          <Menu.Portal container={host}><Menu.SubContent className="status-menu" sideOffset={3} collisionPadding={8}>
            <Menu.RadioGroup value={status === option ? key ?? "" : undefined}
              onValueChange={(next) => choose(option === "Rejected"
                ? { status: option, rejectionStage: next ? next as RejectionStage : null, interviewType: null }
                : { status: option, interviewType: next ? next as InterviewType : null, rejectionStage: null })}>
              {(option === "Rejected" ? REJECTION_STAGES : INTERVIEW_TYPES).map((stageName) => <Choice key={stageName} value={stageName} />)}
              {option === "Interview scheduled" && customInterviewType && <Choice value="Custom" label={customInterviewType} />}
              <Menu.Separator className="status-menu-separator" />
              <Choice value="" label={option === "Rejected" ? "Stage unspecified" : "Type unspecified"} />
            </Menu.RadioGroup>
            {option === "Interview scheduled" && <Menu.Item className="status-menu-item custom-interview-action"
              onSelect={() => setDraft(customInterviewType ?? "")}>
              {customInterviewType ? <><Pencil size={14} aria-hidden="true" />Edit custom type</> : <><Plus size={14} aria-hidden="true" />Add custom type</>}
            </Menu.Item>}
          </Menu.SubContent></Menu.Portal>
        </Menu.Sub> : <Choice key={option} value={option} />)}
      </Menu.RadioGroup>
    </Menu.Content></Menu.Portal>
  </Menu.Root>
  {draft !== null && createPortal(<dialog ref={dialog} className="interview-editor" aria-label="Interview type"
    onCancel={event => { event.preventDefault(); event.stopPropagation(); closeEditor(); }}
    onClick={event => event.stopPropagation()} onKeyDown={event => {
      event.stopPropagation();
      if (event.key === "Enter" && event.target instanceof HTMLInputElement && !event.nativeEvent.isComposing) {
        event.preventDefault();
        finish(draft.trim());
      }
    }}>
    <label>Interview type
      <input type="text" maxLength={CUSTOM_INTERVIEW_LIMIT} value={draft} onChange={event => setDraft(event.target.value)} />
    </label>
    <div className="interview-actions">
      {customInterviewType && <button type="button" className="interview-delete" disabled={disabled}
        onClick={() => finish(null)}>Delete custom type</button>}
      <button type="button" className="button button-secondary" onClick={closeEditor}>Cancel</button>
      <button type="button" className="button button-primary" disabled={disabled || !draft.trim()} onClick={() => finish(draft.trim())}>Save</button>
    </div>
  </dialog>, host ?? document.body)}
  </>;
}
