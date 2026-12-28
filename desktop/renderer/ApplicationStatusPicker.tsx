import { usePopupHost } from "./FocusWindow";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { Check, ChevronDown, ChevronRight } from "lucide-react";
import {
  APPLICATION_STATUSES, INTERVIEW_TYPES, REJECTION_STAGES,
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
  const { status, rejectionStage, interviewType } = value;
  const stage = status === "Rejected" ? rejectionStage : status === "Interview scheduled" ? interviewType : null;
  const caption = stage ? `${status} · ${stage}` : status;
  return <Menu.Root modal={false}>
    <Menu.Trigger type="button" disabled={disabled} className={compact ? "status-select" : "status-field"}
      data-status={status} data-staged={stage ? "true" : undefined} aria-label={`${label}, ${caption}`} title={caption}>
      <span className="status-selection">{status}{stage && <small>{stage}</small>}</span>
      <ChevronDown size={14} aria-hidden="true" />
    </Menu.Trigger>
    <Menu.Portal container={host}><Menu.Content className="status-menu" align="start" sideOffset={4} collisionPadding={8}>
      <Menu.RadioGroup value={status} onValueChange={(next) => onChange({ status: next as ApplicationStatus, rejectionStage: null, interviewType: null })}>
        {APPLICATION_STATUSES.map((option) => option === "Rejected" || option === "Interview scheduled" ? <Menu.Sub key={option}>
          <Menu.SubTrigger className="status-menu-item">{option}<ChevronRight size={14} aria-hidden="true" /></Menu.SubTrigger>
          <Menu.Portal container={host}><Menu.SubContent className="status-menu" sideOffset={3} collisionPadding={8}>
            <Menu.RadioGroup value={status === option ? stage ?? "" : undefined}
              onValueChange={(next) => onChange(option === "Rejected"
                ? { status: option, rejectionStage: next ? next as RejectionStage : null, interviewType: null }
                : { status: option, interviewType: next ? next as InterviewType : null, rejectionStage: null })}>
              {(option === "Rejected" ? REJECTION_STAGES : INTERVIEW_TYPES).map((stageName) => <Choice key={stageName} value={stageName} />)}
              <Menu.Separator className="status-menu-separator" />
              <Choice value="" label={option === "Rejected" ? "Stage unspecified" : "Type unspecified"} />
            </Menu.RadioGroup>
          </Menu.SubContent></Menu.Portal>
        </Menu.Sub> : <Choice key={option} value={option} />)}
      </Menu.RadioGroup>
    </Menu.Content></Menu.Portal>
  </Menu.Root>;
}
