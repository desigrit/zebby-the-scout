export const APPLICATION_STATUSES = [
  "Applied",
  "Heard back",
  "Interview scheduled",
  "Rejected",
  "Declined",
  "Offer received",
] as const;

export const MAX_APPLICATION_NOTES_CHARS = 200_000;

export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

export const INTERVIEW_TYPES = ["Recruiter screen", "Pre-loop", "Assignment", "Full loop"] as const;
export const STORED_INTERVIEW_TYPES = [...INTERVIEW_TYPES, "Custom"] as const;
export type InterviewType = (typeof STORED_INTERVIEW_TYPES)[number];
export const CUSTOM_INTERVIEW_LIMIT = 60;
export const DECLINE_ORIGINS = ["Applied", "Heard back", "Interview scheduled", ...STORED_INTERVIEW_TYPES, "Offer received"] as const;
export type DeclineOrigin = (typeof DECLINE_ORIGINS)[number];

export const REJECTION_STAGES = [
  "After application",
  "After recruiter screen",
  "After pre-loop",
  "After full loop",
] as const;
export type RejectionStage = (typeof REJECTION_STAGES)[number];

export type ApplicationOutcome = {
  status: ApplicationStatus;
  interviewType?: InterviewType | null;
  customInterviewType?: string | null;
  declinedFrom?: DeclineOrigin | null;
  rejectionStage?: RejectionStage | null;
};

export function declineOrigin(value: ApplicationOutcome): DeclineOrigin {
  if (value.status === "Declined") return value.declinedFrom ?? "Applied";
  if (value.status === "Interview scheduled") return value.interviewType ?? "Interview scheduled";
  if (value.status === "Rejected") {
    switch (value.rejectionStage) {
      case "After recruiter screen": return "Recruiter screen";
      case "After pre-loop": return "Pre-loop";
      case "After full loop": return "Full loop";
      default: return "Applied";
    }
  }
  return value.status;
}

export type Resume = {
  id: string;
  filename: string;
  contentType: string;
  size: number;
  createdAt: string;
};

export type Application = ApplicationOutcome & {
  id: string;
  company: string;
  title: string;
  team: string;
  locations: string;
  listingUrl: string;
  jobDescription: string;
  notes: string;
  snapshotText: string;
  snapshotCapturedAt: string;
  snapshotSource: "page" | "manual" | "saved" | "";
  appliedDate: string;
  matchStrength: number | null;
  matchNotes: string;
  matchAnalyzedAt: string;
  resumeId: string;
  resumeName: string;
  createdAt: string;
  updatedAt: string;
};

export type ApplicationInput = Pick<
  Application,
  | "company"
  | "title"
  | "team"
  | "locations"
  | "listingUrl"
  | "jobDescription"
  | "notes"
  | "snapshotText"
  | "snapshotSource"
  | "appliedDate"
  | "matchStrength"
  | "resumeId"
  | "status"
  | "interviewType"
  | "customInterviewType"
  | "declinedFrom"
  | "rejectionStage"
>;
