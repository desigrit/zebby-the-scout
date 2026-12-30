import { STORED_INTERVIEW_TYPES, REJECTION_STAGES, type ApplicationOutcome, type ApplicationStatus } from "./application-types.ts";

export type FlowNode = {
  label: string;
  status: ApplicationStatus;
  count: number;
  children: FlowNode[];
  detail?: string;
};

function endpoint(label: string, status: ApplicationStatus, count: number, detail?: string): FlowNode {
  return { label, status, count, children: [], detail };
}

function milestone(status: ApplicationStatus, branches: FlowNode[], label: string = status): FlowNode {
  const children = branches.filter((branch) => branch.count > 0);
  return { label, status, children, count: children.reduce((sum, branch) => sum + branch.count, 0) };
}

// A saved application has one current outcome, not a log of interview rounds.
// Count each once at its endpoint and derive earlier milestones from those paths.
export function applicationFlow(applications: readonly ApplicationOutcome[]): FlowNode {
  let awaiting = 0, replies = 0, offers = 0;
  const interviews = new Map<string, number>(), rejections = new Map<string, number>();
  const declines = new Map<string, number>();
  for (const item of applications) {
    switch (item.status) {
      case "Applied": awaiting++; break;
      case "Heard back": replies++; break;
      case "Offer received": offers++; break;
      case "Declined": {
        const prior = item.declinedFrom || "Applied";
        declines.set(prior, (declines.get(prior) ?? 0) + 1);
        break;
      }
      case "Interview scheduled": {
        const type = item.interviewType ?? "Type unspecified";
        interviews.set(type, (interviews.get(type) ?? 0) + 1);
        break;
      }
      case "Rejected": {
        const stage = item.rejectionStage ?? "Stage unspecified";
        rejections.set(stage, (rejections.get(stage) ?? 0) + 1);
        break;
      }
    }
  }

  function rejected(stages: string[]) {
    const present = stages.filter((stage) => rejections.has(stage));
    const count = present.reduce((total, stage) => total + rejections.get(stage)!, 0);
    return endpoint("Rejected", "Rejected", count, present.map((stage) => `${stage} ${rejections.get(stage)}`).join(" · "));
  }

  function declined(from: string) {
    return endpoint("Declined", "Declined", declines.get(from) ?? 0);
  }
  function stage(from: string, status: "Interview scheduled" | "Offer received", active: number) {
    const label = from === "Custom" ? "Other interviews" : from;
    if (!declines.has(from)) return endpoint(label, status, active);
    return milestone(status, [
      endpoint(status === "Offer received" ? "Open offers" : "Scheduled", status, active),
      declined(from),
    ], label);
  }
  const scheduled = milestone("Interview scheduled", [
    stage("Offer received", "Offer received", offers),
    ...[...STORED_INTERVIEW_TYPES, "Type unspecified"].map(type => stage(type, "Interview scheduled", interviews.get(type) ?? 0)),
    declined("Interview scheduled"),
    rejected(REJECTION_STAGES.slice(1)),
  ]);
  const heard = milestone("Heard back", [scheduled, endpoint("No interview yet", "Heard back", replies), declined("Heard back")]);
  return milestone("Applied", [
    heard,
    endpoint("Awaiting reply", "Applied", awaiting),
    declined("Applied"),
    rejected([REJECTION_STAGES[0], "Stage unspecified"]),
  ]);
}
