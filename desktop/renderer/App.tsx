import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ArrowRight, ArrowUpRight, Check, FileText, FolderOpen,
  LoaderCircle, Monitor, Moon, Pencil, Plus, RefreshCw, RotateCw, Search, Sparkles, Sun, Trash2, WandSparkles } from "lucide-react";
import ApplicationDashboard from "./ApplicationDashboard";
import { DatabaseFilename, useChartPreview } from "./DatabaseActivity";
import BoardsView, { BoardReaderSettings, BoardsDatabaseSettings, useBoards } from "./BoardsView";
import BoardDigestSettings, { SettingsSwitch } from "./BoardDigestSettings";
import LocationEditor from "./LocationEditor";
import ResumePicker from "./ResumePicker";
import AnalysisErrorBanner from "./AnalysisErrorBanner";
import { ErrorBanner, ErrorStyleProvider, SavedFeedbackProvider, useSavedFeedback } from "./WorkspaceFeedback";
import { pasteJobDescription } from "../../lib/job-text-paste";
import { linkedInJobId, unchangedLinkedInDescription } from "../../lib/listing-url";
import type { DesktopState } from "../bridge";
import { ACCENT_COLORS, DEFAULT_ACCENT, THEME_CANVAS, type AccentColor } from "../accent-colors";
import type { Plan, PlanInput } from "../store";
import type { Application, Resume } from "../../lib/application-types";
import { AnalysisSettings } from "./AnalysisSettings";
import AnalysisGuide from "./AnalysisGuide";
import { useTabTransition } from "./useTabTransition";
import { AnalysisFlowProvider, SidebarCredits, useAnalysisFlow } from "./AnalysisFlow";
import { CreditsSettings } from "./CreditsSettings";
import { onlineModel } from "../../shared/online-models";
import CompanyLogo from "./CompanyLogo";
import PlanMatch from "./PlanMatch";
import "./plan-reading.css";
import PlanAnalysisProgress from "./PlanAnalysisProgress";
import { BackgroundAnalysisProvider, useBackgroundAnalysis } from "./BackgroundAnalysis";
import { jobRunning } from "./analysis-jobs";
import NavigationButton from "./NavigationButton";
import UpdateButton from "./UpdateButton";
import SettingsAction from "./SettingsAction";
import { Coins, Database, Download, SlidersHorizontal, PanelsTopLeft, ScrollText } from "lucide-react";
import { LOCAL_MODELS } from "../local-model-catalog";
import { importanceForTerms } from "../plan-importance";
import { useInteractiveScrollbars, useWorkspaceShortcuts } from "./useWorkspaceShortcuts";

type Tab = "plan" | "applications" | "boards" | "settings";

function emptyPlan(currentOverview = ""): PlanInput {
  return { listingUrl: "", company: "", title: "", team: "", locations: "",
    description: "", snapshotText: "", snapshotSource: "", currentOverview,
    resumeId: "", keywords: [], themes: [], overview: "" };
}

function inputFromPlan(plan: Plan): PlanInput {
  return { listingUrl: plan.listingUrl, company: plan.company, title: plan.title,
    team: plan.team, locations: plan.locations, description: plan.description,
    snapshotText: plan.snapshotText, snapshotSource: plan.snapshotSource,
    currentOverview: plan.currentOverview, resumeId: plan.resumeId,
    keywords: plan.keywords, themes: plan.themes, overview: plan.overview };
}

async function readJson<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => ({})) as T & { error?: string };
  if (!response.ok) throw new Error(body.error || "The request could not be completed.");
  return body;
}

function errorText(error: unknown) {
  return error instanceof Error ? error.message : "Something went wrong. Try again.";
}

const planDate = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });
const planTabs = [["match", "Match"], ["job", "Job & resume"], ["edits", "Resume edits"]] as const;
type PlanTab = typeof planTabs[number][0];

function PlanView({ analysisProvider, ollamaModel, builtInModelId, builtInReady, onDirtyChange, initialSelectedId, onSelectionChange, onApplied }: {
  analysisProvider: DesktopState["analysisProvider"]; ollamaModel: string;
  builtInModelId: string; builtInReady: boolean;
  onDirtyChange: (dirty: boolean) => void;
  initialSelectedId: string | null; onSelectionChange: (id: string | null) => void;
  onApplied: (application: Application, created: boolean) => void;
}) {
  const savedFeedback = useSavedFeedback();
  const retryAction = useRef<"plan" | "resume" | (() => void)>(() => undefined);
  const [listingMessage, setListingMessage] = useState("");
  const [planTab, setPlanTab] = useState<PlanTab | null>(null);
  const [topic, setTopic] = useState<"keywords" | "themes">("keywords");
  const documentScroll = useRef<HTMLDivElement>(null);
  const listingInput = useRef<HTMLInputElement>(null);
  const summaryInput = useRef<HTMLTextAreaElement>(null);
  const descriptionInput = useRef<HTMLTextAreaElement>(null);
  const focusAfterNavigation = useRef<"link" | "summary" | "description" | null>(null);
  const tailoringSection = useRef<HTMLDivElement>(null);
  const progressSlot = useRef<HTMLDivElement>(null);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [resumes, setResumes] = useState<Resume[]>([]);
  const [resumeFile, setResumeFile] = useState<File | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<PlanInput>(() => emptyPlan());
  const [savedDraft, setSavedDraft] = useState<PlanInput>(() => emptyPlan());
  const [lastCurrentOverview, setLastCurrentOverview] = useState("");
  const [filter, setFilter] = useState("");
  const [planListExpanded, setPlanListExpanded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [moving, setMoving] = useState(false);
  const { jobs } = useBackgroundAnalysis();
  const resumeProgress = selectedId ? jobs.get({ kind: "resume", id: selectedId }) : undefined;
  const tailoring = jobRunning(resumeProgress);
  const analysisProgress = tailoring ? resumeProgress : selectedId ? jobs.get({ kind: "plan", id: selectedId }) : undefined;
  const analyzing = jobRunning(analysisProgress);
  const cancelling = Boolean(analysisProgress?.cancelling);
  const [preparing, setPreparing] = useState(false);
  const handledResults = useRef(new Set<string>());
  const initialSelection = useRef(initialSelectedId);
  const analysisFlow = useAnalysisFlow();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const builtInModel = LOCAL_MODELS.find((model) => model.id === builtInModelId);

  const listingController = useRef<AbortController | null>(null);
  const dirty = JSON.stringify(draft) !== JSON.stringify(savedDraft) || Boolean(resumeFile);
  const navigatingBusy = loading || reading || saving || preparing || moving;
  const busy = navigatingBusy || analyzing;
  const selectedPlan = plans.find((plan) => plan.id === selectedId);
  // Older plans can have suggestions or files without a current match score.
  const hasAnalysis = Boolean(selectedPlan && (selectedPlan.matchStrength != null || selectedPlan.matchAnalyzedAt ||
    selectedPlan.keywords.length || selectedPlan.themes.length || selectedPlan.overview || selectedPlan.tailoredResume));
  const activeTab = !hasAnalysis ? "job" : planTab ?? (analyzing && !tailoring ? "job" : "match");
  useLayoutEffect(() => {
    if (documentScroll.current) documentScroll.current.scrollTop = 0;
  }, [selectedId, activeTab]);
  // Focus as the requested fields mount. A later animation frame could
  // interrupt someone already typing in another field.
  useLayoutEffect(() => {
    const field = focusAfterNavigation.current;
    if (!field) return;
    focusAfterNavigation.current = null;
    const input = field === "link" ? listingInput : field === "summary" ? summaryInput : descriptionInput;
    input.current?.focus();
  });
  useLayoutEffect(() => {
    if (error && documentScroll.current) documentScroll.current.scrollTop = 0;
  }, [error]);
  useLayoutEffect(() => {
    if (!analyzing) return;
    const target = activeTab === "job" ? progressSlot.current : tailoring ? tailoringSection.current : null;
    target?.scrollIntoView({ block: "nearest", behavior: "instant" });
  }, [analyzing, tailoring, activeTab, selectedId]);
  const hasResumeReference = Boolean(resumeFile || resumes.some(resume => resume.id === draft.resumeId));
  const jobIsCurrent = selectedPlan &&
    (["listingUrl", "company", "title", "team", "locations", "description"] as const)
      .every((key) => draft[key] === selectedPlan[key]);
  const keywordImportance = importanceForTerms(selectedPlan?.keywords || [],
    jobIsCurrent ? selectedPlan.keywordImportance : [], draft.keywords);
  const themeImportance = importanceForTerms(selectedPlan?.themes || [],
    jobIsCurrent ? selectedPlan.themeImportance : [], draft.themes);
  const matchIsCurrent = selectedPlan && !resumeFile &&
    (["listingUrl", "company", "title", "team", "locations", "description",
      "currentOverview", "resumeId"] as const).every((key) => draft[key] === selectedPlan[key]);
  const matchStrength = matchIsCurrent ? selectedPlan.matchStrength : null;
  const matchNotes = matchIsCurrent ? selectedPlan.matchNotes : "";
  const overviewRationale = matchIsCurrent && draft.overview === selectedPlan.overview
    ? selectedPlan.overviewRationale : "";
  const overviewUnchanged = draft.overview.trim().replace(/\s+/g, " ") ===
    draft.currentOverview.trim().replace(/\s+/g, " ");
  const canAnalyze = Boolean(draft.listingUrl.trim() && hasResumeReference && draft.description.trim().length >= 100);
  // Saving a changed source clears the timestamp. Tailoring can still use retained keywords.
  const tailoringRequirement = !hasResumeReference ? "Choose a reference resume in Job & resume."
    : !canAnalyze ? "Add a job link and a description of at least 100 characters in Job & resume."
    : !(matchIsCurrent && selectedPlan.matchAnalyzedAt) && !draft.keywords.some(term => term.trim())
      ? "Analyze this plan before creating a tailored resume." : "";

  useEffect(() => { onDirtyChange(dirty); return () => onDirtyChange(false); }, [dirty, onDirtyChange]);
  useEffect(() => { if (!loading) onSelectionChange(selectedId); }, [loading, selectedId, onSelectionChange]);
  useEffect(() => {
    if (loading) return;
    let active = true;
    const receive = () => { if (!active) return;
    for (const job of jobs.snapshot()) {
      if ((job.kind !== "plan" && job.kind !== "resume") || jobRunning(job) || handledResults.current.has(job.requestId)) continue;
      handledResults.current.add(job.requestId);
      const plan = job.result?.plan;
      if (plan) {
        setPlans((current) => current.map((item) => item.id === plan.id && item.updatedAt <= plan.updatedAt ? plan : item)
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
        if (selectedId === plan.id && (!selectedPlan || selectedPlan.updatedAt <= plan.updatedAt)) {
          setDraft(inputFromPlan(plan)); setSavedDraft(inputFromPlan(plan)); setLastCurrentOverview(plan.currentOverview);
          if (job.kind === "plan") { setPlanTab("match"); setTopic("keywords"); }
        }
      }
      if (selectedId === job.id) {
        setError(job.error);
        setNotice("");
        if (job.status === "succeeded") savedFeedback();
        if (job.error) retryAction.current = job.kind;
      }
    } };
    const unsubscribe = jobs.subscribe(receive);
    // Replay results that finished while this page was closed or loading.
    queueMicrotask(receive);
    return () => { active = false; unsubscribe(); };
  }, [jobs, loading, selectedId, selectedPlan, savedFeedback]);

  const loadPlans = useCallback(() => {
    setLoading(true); setError("");
    retryAction.current = loadPlans;
    void Promise.all([
      fetch("/api/plans", { cache: "no-store" }).then((response) => readJson<{ plans: Plan[]; lastCurrentOverview: string }>(response)),
      fetch("/api/resumes", { cache: "no-store" }).then((response) => readJson<{ resumes: Resume[] }>(response)),
    ])
      .then(([{ plans, lastCurrentOverview }, { resumes }]) => {
        setPlans(plans); setResumes(resumes); setLastCurrentOverview(lastCurrentOverview || "");
        const initial = plans.find((plan) => plan.id === initialSelection.current) || plans[0];
        if (initial) {
        setSelectedId(initial.id); setDraft(inputFromPlan(initial)); setSavedDraft(inputFromPlan(initial));
        } else { setDraft(emptyPlan(lastCurrentOverview)); setSavedDraft(emptyPlan(lastCurrentOverview)); }
      })
      .catch((cause) => setError(errorText(cause)))
      .finally(() => setLoading(false));
  }, []);
  useEffect(() => { loadPlans(); }, [loadPlans]);

  useEffect(() => {
    if (listingMessage !== "Details added") return;
    const timer = setTimeout(() => setListingMessage(""), 2400);
    return () => clearTimeout(timer);
  }, [listingMessage]);

  const visiblePlans = useMemo(() => plans.filter((plan) =>
    `${plan.title} ${plan.company} ${plan.team} ${plan.locations} ${plan.listingUrl}`.toLowerCase().includes(filter.trim().toLowerCase())), [plans, filter]);

  function openPanel(tab: PlanTab, field?: "summary" | "description") {
    setPlanTab(tab);
    if (field && activeTab === tab) (field === "summary" ? summaryInput : descriptionInput).current?.focus();
    else if (field) focusAfterNavigation.current = field;
    else document.getElementById(`plan-tab-${tab}`)?.focus({ preventScroll: true });
  }

  function update<K extends keyof PlanInput>(key: K, value: PlanInput[K]) {
    if (analyzing) return;
    if (selectedId) jobs.dismiss({ kind: "plan", id: selectedId });
    if (typeof retryAction.current === "string") {
      if (selectedId && retryAction.current === "resume") jobs.dismiss({ kind: "resume", id: selectedId });
      setError("");
    }
    setDraft((current) => {
      if (key === "listingUrl" && value !== current.listingUrl) {
        listingController.current?.abort();
        return { ...current, listingUrl: String(value),
          description: current.description === current.snapshotText ? "" : current.description,
          snapshotText: "", snapshotSource: "" };
      }
      return { ...current, [key]: value };
    });
    setNotice("");
  }

  function choose(plan: Plan | null) {
    if (navigatingBusy) return;
    if (dirty && !window.confirm("Discard unsaved changes to this plan?")) return;
    listingController.current?.abort();
    setSelectedId(plan?.id || null);
    setPlanTab(null); setTopic("keywords");
    if (!plan) {
      setFilter("");
      focusAfterNavigation.current = "link";
    }
    setPlanListExpanded(false);
    setDraft(plan ? inputFromPlan(plan) : emptyPlan(lastCurrentOverview));
    setSavedDraft(plan ? inputFromPlan(plan) : emptyPlan(lastCurrentOverview));
    setResumeFile(null);
    const job = plan ? jobs.snapshot().filter(job => job.id === plan.id && (job.kind === "plan" || job.kind === "resume")).sort((a,b) => b.startedAt-a.startedAt)[0] : undefined;
    setError(job?.error || "");
    setNotice(""); setListingMessage("");
    if (job?.error) retryAction.current = job.kind === "resume" ? "resume" : "plan";
  }

  const readListing = useCallback(async (url: string) => {
    if (!url.trim()) return;
    listingController.current?.abort();
    const controller = new AbortController();
    listingController.current = controller;
    retryAction.current = () => void readListing(url);
    setReading(true); setError(""); setNotice(""); setListingMessage("");
    try {
      const { details, text } = await readJson<{ details: {
        company: string; title: string; team: string; locations: string;
      }; text: string }>(await fetch("/api/job-posting", { method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: url.trim() }), signal: controller.signal }));
      if (controller.signal.aborted) return;
      setDraft((current) => {
        if (current.listingUrl.trim() !== url.trim()) return current;
        const pageTitle = /\|\s*LinkedIn(?: Jobs)?$/i.test(current.title) && linkedInJobId(new URL(url));
        const refill = text && unchangedLinkedInDescription(current, current.description);
        return { ...current,
          company: current.company || details.company, title: pageTitle && details.title ? details.title : current.title || details.title,
          team: current.team || details.team, locations: current.locations || details.locations,
          description: refill ? text : current.description || text,
          snapshotText: current.snapshotSource === "page" && current.snapshotText ? current.snapshotText : text || current.snapshotText,
          snapshotSource: text ? "page" : current.snapshotSource,
        };
      });
      setListingMessage(text ? "Details added" : "Could not get the job description. Paste it below.");
    } catch (cause) {
      if (controller.signal.aborted) return;
      const message = errorText(cause);
      setError(/paste the job description/i.test(message) ? message : `${message} You can paste the job description below.`);
    } finally {
      if (listingController.current === controller) { listingController.current = null; setReading(false); }
    }
  }, []);

  useEffect(() => {
    const url = draft.listingUrl.trim();
    if (!/^https:\/\//i.test(url) || draft.snapshotText ||
        (selectedId && savedDraft.listingUrl === url)) return;
    const timer = window.setTimeout(() => { if (!listingController.current) void readListing(url); }, 650);
    return () => window.clearTimeout(timer);
  }, [draft.listingUrl, draft.snapshotText, selectedId, savedDraft.listingUrl, readListing]);

  useEffect(() => () => listingController.current?.abort(), []);

  async function save(value = draft): Promise<Plan> {
    if (selectedId && jobs.snapshot().some(job => job.id === selectedId && job.kind !== "match" && jobRunning(job))) throw new Error("Finish or cancel analysis before editing this plan.");
    if (selectedId) jobs.dismiss({ kind: "plan", id: selectedId });
    retryAction.current = () => { void save().catch((cause) => setError(errorText(cause))); };
    setSaving(true); setError("");
    try {
      try {
        if (new URL(value.listingUrl).protocol !== "https:") throw new Error();
      } catch { throw new Error("Enter a public HTTPS job listing link before saving this plan."); }
      let nextValue = value;
      if (resumeFile) {
        const form = new FormData();
        form.append("file", resumeFile);
        const { resume } = await readJson<{ resume: Resume }>(await fetch("/api/resumes", {
          method: "POST", body: form,
        }));
        setResumes((current) => [resume, ...current]);
        nextValue = { ...value, resumeId: resume.id };
        setDraft(nextValue);
        setResumeFile(null);
      }
      const response = await fetch(selectedId ? `/api/plans/${selectedId}` : "/api/plans", {
        method: selectedId ? "PUT" : "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(nextValue),
      });
      const { plan } = await readJson<{ plan: Plan }>(response);
      setPlans((current) => [plan, ...current.filter((item) => item.id !== plan.id)]
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
      setSelectedId(plan.id); setDraft(inputFromPlan(plan)); setSavedDraft(inputFromPlan(plan));
      setLastCurrentOverview(plan.currentOverview);
      savedFeedback();
      return plan;
    } finally { setSaving(false); }
  }

  async function saveClick(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    try { await save(); }
    catch (cause) { setError(errorText(cause)); }
  }

  async function moveToApplied() {
    if (busy) return;
    retryAction.current = () => void moveToApplied();
    setMoving(true); setError(""); setNotice("");
    try {
      const saved = dirty || !selectedId ? await save() : selectedPlan;
      if (!saved) throw new Error("Save this plan before moving it to Applied.");
      retryAction.current = () => void moveToApplied();
      setNotice("");
      const { application, created } = await readJson<{ application: Application; created: boolean }>(
        await fetch(`/api/plans/${saved.id}/apply`, { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ expectedUpdatedAt: saved.updatedAt }) }));
      onDirtyChange(false);
      onApplied(application, created);
    } catch (cause) { setError(errorText(cause)); }
    finally { setMoving(false); }
  }

  async function analyze(tailor = false) {
    if (busy || !canAnalyze || (tailor && tailoringRequirement)) return;
    setError(""); setNotice("");
    retryAction.current = tailor ? "resume" : "plan";
    setPreparing(true);
    try {
      const saved = dirty || !selectedId ? await save() : selectedPlan;
      if (!saved) throw new Error("Save this plan before analyzing it.");
      setNotice("");
      const modelLabel = analysisProvider === "chatgpt" ? `ChatGPT plan · ${analysisFlow.state.chatgpt?.models.find(m => m.id === analysisFlow.state.chatgpt?.model)?.name || "Selected model"}` : analysisProvider === "ollama" ? ollamaModel || "Ollama" : analysisProvider === "builtin"
        ? builtInModel?.name || "Local model" : onlineModel(analysisProvider === "credits" ? analysisFlow.state.credits.model
          : analysisProvider === "anthropic" ? analysisFlow.state.anthropicModel : analysisFlow.state.openaiModel).name;
      const source = { kind: tailor ? "resume" as const : "plan" as const, id: saved.id };
      retryAction.current = source.kind;
      void jobs.start(source, { modelLabel, prepare: (signal) => analysisFlow.prepare(source, signal) });
    } catch (cause) { setError(errorText(cause)); }
    finally { setPreparing(false); }
  }

  function retryPlanAction() {
    // A running job can finish while another plan is selected. Use this render's selection and edits.
    const action = retryAction.current;
    if (typeof action === "function") action();
    else void analyze(action === "resume");
  }

  async function cancelAnalysis() {
    if (!selectedId) return;
    setPlanTab(activeTab);
    retryAction.current = () => void cancelAnalysis();
    try { await jobs.cancel({ kind: tailoring ? "resume" : "plan", id: selectedId }); }
    catch (cause) { setError(errorText(cause)); }
  }

  async function remove() {
    if (!selectedId || analyzing || !window.confirm("Delete this saved plan?")) return;
    retryAction.current = () => void remove();
    setError("");
    try {
      const response = await fetch(`/api/plans/${selectedId}`, { method: "DELETE" });
      if (!response.ok) await readJson(response);
      jobs.dismiss({ kind: "plan", id: selectedId });
      const remaining = plans.filter((item) => item.id !== selectedId);
      setPlans(remaining);
      const next = remaining[0] || null;
      setSelectedId(next?.id || null);
      setPlanTab(null); setTopic("keywords"); setListingMessage("");
      setDraft(next ? inputFromPlan(next) : emptyPlan(lastCurrentOverview));
      setSavedDraft(next ? inputFromPlan(next) : emptyPlan(lastCurrentOverview));
      setResumeFile(null);
      setNotice("Plan deleted.");
    } catch (cause) { setError(errorText(cause)); }
  }

  const progress = analyzing && analysisProgress && <PlanAnalysisProgress key={analysisProgress.requestId}
    task={tailoring ? "resume" : "analysis"} stage={analysisProgress.stage} startedAt={analysisProgress.startedAt} />;
  const cancel = analyzing && <button className="button button-secondary" type="button" onClick={() => void cancelAnalysis()}
    disabled={cancelling || analysisProgress?.stage === "saving"}>Cancel</button>;
  const roleDetails = [draft.company, draft.team, draft.locations].filter(Boolean).join(" · ");

  return <main className="desktop-main plan-page" aria-label="Plan">
    <div className="workspace-toolbar">
      <h1>Plan</h1>
      <button className="button button-secondary plan-rail-toggle" type="button" data-command="search-toggle"
        aria-expanded={planListExpanded} aria-controls="saved-plan-list" disabled={navigatingBusy}
        onClick={() => setPlanListExpanded((value) => !value)}><FileText size={16} aria-hidden="true" /> Saved plans ({plans.length})</button>
      <button className="button button-primary" type="button" data-command="new" onClick={() => choose(null)} disabled={navigatingBusy}>
        <Plus size={18} aria-hidden="true" /> New plan
      </button>
    </div>
    <div className={`plan-layout${planListExpanded ? " plans-open" : ""}`}>
      <aside className="plan-list" id="saved-plan-list" aria-label="Saved plans">
        <label className="search-field plan-search"><Search size={16} aria-hidden="true" />
          <span className="visually-hidden">Search plans</span>
          <input data-command="search" value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="Search plans"
            onKeyDown={(event) => { if (event.key === "Escape") setFilter(""); }} />
        </label>
        {loading && <p className="rail-note">Loading plans...</p>}
        {!loading && plans.length === 0 && <div className="plan-rail-empty"><FileText size={21} aria-hidden="true" />
          <p>Your saved plans will appear here.</p></div>}
        {!loading && plans.length > 0 && visiblePlans.length === 0 && <p className="rail-note">No plans match this search.</p>}
        <div className="plan-items">{visiblePlans.map((plan, index) => {
          const current = selectedId === plan.id;
          const company = plan.company || new URL(plan.listingUrl).hostname;
          const edited = `Edited ${planDate.format(new Date(plan.updatedAt))}`;
          const title = plan.title || plan.team || "Untitled role";
          const score = current ? matchStrength : plan.matchStrength;
          const running = jobs.snapshot().some(job => job.kind !== "match" && job.id === plan.id && jobRunning(job));
          return <Fragment key={plan.id}>
            {!filter.trim() && (index === 0 || index === 2) && <h2>{index === 0 ? "Recent" : "Earlier"}</h2>}
            <button type="button" className={`plan-item${current ? " selected" : ""}`}
              title={`${company} · ${title} · ${edited}`} aria-current={current ? "page" : undefined}
              onClick={() => choose(plan)} disabled={navigatingBusy}>
              <CompanyLogo company={company} />
              <span className="plan-identity"><strong>{company}</strong>
                <span className="plan-item-meta"><span>{title}</span><small>{edited}</small></span>
              </span>
              {running ? <LoaderCircle size={14} className="spin plan-item-progress" aria-label="Analysis in progress" />
                : score != null && <span className="plan-item-score">{score}%</span>}
            </button>
          </Fragment>;
        })}</div>
      </aside>

      <form className="plan-editor" id="plan-editor" onSubmit={saveClick}>
        <div className="plan-document-scroll" ref={documentScroll}>
        <div className="plan-editor-head">
          {draft.company && <CompanyLogo company={draft.company} />}
          <div className="plan-identity"><h2>{draft.title || (hasAnalysis ? "Untitled role" : "Job & resume")}</h2>
            {roleDetails && <p>{roleDetails}</p>}</div>
          {hasAnalysis && activeTab !== "job" && <button type="button" className="plan-edit"
            aria-label="Edit job and resume" title="Edit job and resume" onClick={() => openPanel("job")}><Pencil size={16} /></button>}
        </div>
        {hasAnalysis && <div className="plan-tabs" role="tablist" aria-label="Plan sections">
          {planTabs.map(([id, label], index) => <button key={id} type="button" role="tab" id={`plan-tab-${id}`}
            aria-selected={activeTab === id} tabIndex={activeTab === id ? 0 : -1} aria-controls="plan-content"
            onClick={() => setPlanTab(id)} onKeyDown={(event) => {
              const next = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: planTabs.length - 1 }[event.key];
              if (next === undefined) return;
              event.preventDefault();
              openPanel(planTabs[(next + planTabs.length) % planTabs.length][0]);
            }}>{label}</button>)}
        </div>}
        <AnalysisErrorBanner message={error} retry={retryPlanAction} busy={busy} />
        {!error && !draft.description.trim() && listingMessage !== "Details added" && <ErrorBanner message={listingMessage}
          retry={() => void readListing(draft.listingUrl)} busy={busy}
          recovery={<button className="text-action" type="button" onClick={() => openPanel("job", "description")}>Go to description</button>} />}
        {notice && <p className="notice" role="status">{notice}</p>}
        <div className="plan-document" id="plan-content" key={`${selectedId}-${activeTab}`}
          role={hasAnalysis ? "tabpanel" : undefined} aria-labelledby={hasAnalysis ? `plan-tab-${activeTab}` : undefined}>
        {activeTab !== "job" && analyzing && !tailoring && <div className="plan-running">{progress}{cancel}</div>}
        {activeTab === "job" && <div className="plan-inputs">
        <fieldset className="plan-section" disabled={loading || analyzing || saving || moving}>
          <div className="field"><div className="plan-link-label"><label htmlFor="plan-link">Job listing link</label>
            {/^https:\/\//i.test(draft.listingUrl) && <a href={draft.listingUrl} target="_blank" rel="noopener noreferrer">Open listing <ArrowUpRight size={14} aria-hidden="true" /></a>}</div>
            <div className="listing-input-row">
            <input id="plan-link" ref={listingInput} type="url" value={draft.listingUrl} onChange={(event) => update("listingUrl", event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                event.preventDefault();
                if (!busy) void readListing(draft.listingUrl);
              }} placeholder="Paste a link" required maxLength={2000} />
            <button className="button button-secondary" type="button" onClick={() => void readListing(draft.listingUrl)}
              disabled={!draft.listingUrl || busy}>{reading ? <LoaderCircle className="spin" size={16} /> : <WandSparkles size={16} />} Fill from link</button>
          </div></div>
          {listingMessage === "Details added" && <span className="listing-feedback" role="status">Details added</span>}
          <div className="plan-meta-grid">
            <label className="field"><span>Job title</span><input value={draft.title} onChange={(event) => update("title", event.target.value)} placeholder="Product Manager" /></label>
            <label className="field"><span>Company</span><input value={draft.company} onChange={(event) => update("company", event.target.value)} placeholder="Company name" /></label>
            <label className="field"><span>Team</span><input value={draft.team} onChange={(event) => update("team", event.target.value)} placeholder="If listed" /></label>
            <LocationEditor value={draft.locations} onChange={(value) => update("locations", value)} />
          </div>
          <label className="field"><span id="plan-description-label">Job description</span>
            <textarea aria-labelledby="plan-description-label" ref={descriptionInput} className="description-area" value={draft.description}
            onChange={(event) => update("description", event.target.value)}
            onPaste={(event) => pasteJobDescription(event, (value) => update("description", value))}
            placeholder="Paste job description" maxLength={80000} /></label>
        </fieldset>
        <div className="plan-section cv-section">
          <fieldset className="plan-fields" disabled={loading || analyzing || saving || moving}>
          <ResumePicker resumes={resumes} value={draft.resumeId} file={resumeFile} disabled={busy}
            onSelect={(value) => update("resumeId", value)} onFile={setResumeFile} />
          <label className="field"><span id="current-cv-overview-label">Current summary</span>
            <textarea ref={summaryInput} className="current-overview-area" value={draft.currentOverview}
              aria-labelledby="current-cv-overview-label"
              onChange={(event) => update("currentOverview", event.target.value)}
              placeholder="Paste your resume summary" maxLength={20000} />
          </label>
          </fieldset>
          <div className="plan-analyze-actions">
            <button className="button button-primary analysis-button" type="button" onClick={() => void analyze()}
              disabled={busy || !canAnalyze} aria-label={analyzing && !tailoring ? "Analysis in progress" : "Analyze"}>
              {analyzing && !tailoring ? <LoaderCircle className="spin" size={17} aria-hidden="true" /> : <Sparkles size={17} aria-hidden="true" />}
              Analyze
            </button>
            {cancel}
            <small><button type="button" className="text-action" onClick={analysisFlow.openSettings} title="Analysis settings">
              {analyzing && analysisProgress?.modelLabel ? analysisProgress.modelLabel : analysisProvider === "chatgpt" ? "Using ChatGPT plan" : analysisProvider === "ollama" ? (ollamaModel || "Ollama") : analysisProvider === "builtin"
              ? (builtInModel?.name || "Local model") : onlineModel(analysisProvider === "credits" ? analysisFlow.state.credits.model
                : analysisProvider === "anthropic" ? analysisFlow.state.anthropicModel : analysisFlow.state.openaiModel).name}
            </button></small>
          </div>
          <div className="plan-progress-slot" ref={progressSlot}>
            {progress}
            {!analyzing && !canAnalyze && <p className="analysis-requirements">Add a job link, job description (100+ characters), and a resume to analyze.</p>}
          </div>
          {analysisProvider === "builtin" && builtInReady && builtInModel?.basic && <p className="analysis-hint">
            Compact mode uses basic keyword coverage and limited overview suggestions.</p>}
        </div>
        </div>}
        {activeTab === "match" && <PlanMatch strength={matchStrength} notes={matchNotes} analyzing={analyzing}
          busy={busy} canAnalyze={canAnalyze} onAnalyze={() => { setPlanTab("match"); void analyze(); }}
          topic={topic} onTopic={setTopic} values={draft[topic]}
          importance={topic === "keywords" ? keywordImportance : themeImportance}
          onChange={(values) => update(topic, values)} />}
        {activeTab === "edits" && <fieldset className="plan-section plan-edits" disabled={analyzing || saving || moving}>
          <h3>Resume summary</h3>
          <div className="plan-current-summary"><span>Current</span><p>{draft.currentOverview || "No summary yet"}</p></div>
          <label className="field"><span>Suggested edit</span>
            <textarea className="overview-area" value={draft.overview}
              aria-label="Suggested edits - Resume summary"
              onChange={(event) => update("overview", event.target.value)}
              placeholder="Your tailored summary will appear here." /></label>
          {overviewRationale && <div className="overview-rationale">
            <strong>{overviewUnchanged ? "No wording changes" : "What changed"}</strong>
            <p>{overviewRationale}</p>
          </div>}
          <div className="plan-summary-actions">
            <button type="button" className="text-action" disabled={busy || overviewUnchanged || !draft.overview.trim()}
              onClick={() => update("currentOverview", draft.overview)}><Check size={16} aria-hidden="true" />Use suggestion</button>
            <button type="button" className="text-action" onClick={() => openPanel("job", "summary")}>
              <Pencil size={15} aria-hidden="true" />Edit summary</button>
          </div>
        </fieldset>}
        {activeTab !== "job" && <div className="tailored-resume-section" ref={tailoringSection}>
          <div className="tailored-resume-actions"><button type="button" className="button button-secondary" disabled={busy || Boolean(tailoringRequirement)}
            aria-describedby={tailoringRequirement ? "tailored-reference-required" : undefined}
            onClick={() => void analyze(true)}>{tailoring ? <LoaderCircle size={17} className="spin" aria-hidden="true" /> : <Sparkles size={17} aria-hidden="true" />}Create tailored resume</button>
            {tailoring && cancel}
            {activeTab === "match" && <button className="text-action" type="button" onClick={() => openPanel("edits")}>
              Review edits <ArrowRight size={16} aria-hidden="true" /></button>}
          </div>
          {tailoringRequirement && <p id="tailored-reference-required" className="field-help">{tailoringRequirement}</p>}
          {tailoring && progress}
          {selectedPlan?.tailoredResume && <div className="tailored-resume-files">{(["docx", "pdf"] as const).map(format => {
            const file = selectedPlan.tailoredResume![format];
            return <button key={file.id} type="button" className="tailored-resume-file" title="Show in folder" onClick={() => {
              const reveal = () => { void window.desktop!.revealTailoredResume(selectedPlan.id, format).catch(cause => setError(errorText(cause))); };
              retryAction.current = reveal; reveal();
            }}><FileText size={18} aria-hidden="true" /><span>{file.filename}</span><span className="file-format">{format === "docx" ? "Word" : "PDF"}</span><ArrowUpRight size={15} aria-hidden="true" /></button>;
          })}</div>}
          {selectedPlan?.tailoredResume?.layoutNote && <p className="field-help">{selectedPlan.tailoredResume.layoutNote}</p>}
        </div>}
        </div>
        </div>
      </form>
    </div>
    <footer className="plan-actions">
      {selectedId && <button className="button-delete" type="button" onClick={() => void remove()} disabled={busy}>
        <Trash2 size={16} aria-hidden="true" /> Delete plan</button>}
      {dirty && <span className="save-state unsaved">Unsaved changes</span>}
      <div className="plan-save-actions">
        <button className="button button-secondary" type="submit" form="plan-editor" data-command="save" disabled={busy || !draft.listingUrl}>
          {saving ? <LoaderCircle className="spin" size={17} /> : <Check size={17} />} Save plan
        </button>
        <button className="button button-primary" type="button" disabled={busy || !draft.listingUrl}
          onClick={() => void moveToApplied()}>
          Move to Applied {moving ? <LoaderCircle className="spin" size={17} aria-hidden="true" /> : <ArrowRight size={17} aria-hidden="true" />}
        </button>
      </div>
    </footer>
  </main>;
}

const settingsSections = [
  ["data", "Your data", Database],
  ["analysis", "Analysis", Sparkles],
  ["credits", "Credits", Coins],
  ["boards", "Boards", PanelsTopLeft],
  ["appearance", "Preferences", SlidersHorizontal],
  ["updates", "Updates", Download],
  ["logs", "Logs", ScrollText],
] as const;
type SettingsSection = typeof settingsSections[number][0];

function StartupSettings({ keepInTray, onState }: { keepInTray: boolean; onState: (state: DesktopState) => void }) {
  const [atLogin, setAtLogin] = useState<boolean | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const revision = useRef(0);
  const readLogin = useCallback(() => {
    const id = ++revision.current;
    void window.desktop!.loginStartup().then(enabled => {
      if (id === revision.current) { setAtLogin(enabled); setError(""); }
    }, cause => {
      if (id === revision.current) { setAtLogin(null); setError(preferenceError(cause)); }
    });
  }, []);
  useEffect(() => {
    readLogin();
    window.addEventListener("focus", readLogin);
    return () => window.removeEventListener("focus", readLogin);
  }, [readLogin]);

  async function change(item: "tray" | "login") {
    revision.current++;
    setWorking(true); setError("");
    try {
      if (item === "login") setAtLogin(await window.desktop!.loginStartup(!atLogin));
      else onState(await window.desktop!.setKeepInTray(!keepInTray));
    } catch (cause) { setError(preferenceError(cause)); }
    finally { setWorking(false); }
  }

  return <section className="settings-section" aria-labelledby="startup-settings">
    <div className="settings-section-heading"><h2 id="startup-settings">Startup and closing</h2></div>
    <div className="settings-content startup-options">
      <SettingsSwitch checked={keepInTray} disabled={working} onChange={() => void change("tray")}>Keep Zebby running in the system tray when I close it</SettingsSwitch>
      <SettingsSwitch checked={atLogin === true} disabled={working || atLogin === null} onChange={() => void change("login")}>Start Zebby when I sign in</SettingsSwitch>
      <ErrorBanner message={error} retry={readLogin} busy={working} />
    </div>
  </section>;
}

function preferenceError(cause: unknown) {
  return errorText(cause).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, "");
}

function SettingsView({ state, onState, accentColor, onAccentChange, onUpdate, onCheckUpdates, updateWorking, section, onSection }: {
  state: DesktopState; onState: (value: DesktopState) => void; accentColor: AccentColor; onAccentChange: (value: AccentColor) => Promise<void>;
  onUpdate: () => void; onCheckUpdates: () => Promise<void>; updateWorking: boolean; section: SettingsSection; onSection: (id: SettingsSection) => void }) {
  const { openCredits } = useAnalysisFlow();
  const savedFeedback = useSavedFeedback();
  const retryAction = useRef<() => void>(() => undefined);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const boards = useBoards(Boolean(state.filePath));
  const page = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    page.current?.closest(".desktop-workspace")?.scrollTo({ top: 0, behavior: "instant" });
  }, [section]);

  async function choose(kind: "open" | "create") {
    onSection("data");
    retryAction.current = () => void choose(kind);
    setWorking(true); setError(""); setNotice("");
    try { const result = await window.desktop!.chooseDatabase(kind);
      if (result) { onState(result); setNotice(kind === "create" ? "New database created." : "Database opened."); }
    } catch (cause) { setError(errorText(cause)); }
    finally { setWorking(false); }
  }

  async function retry() {
    retryAction.current = () => void retry();
    setWorking(true); setError("");
    try { onState(await window.desktop!.retrySync()); setNotice(""); savedFeedback(); }
    catch (cause) { setError(errorText(cause)); }
    finally { setWorking(false); }
  }

  async function changeAppearance(value: DesktopState["appearance"]) {
    retryAction.current = () => void changeAppearance(value);
    setWorking(true); setError(""); setNotice("");
    onState({ ...state, appearance: value });
    try { onState(await window.desktop!.setAppearance(value)); }
    catch (cause) { onState(state); setError(errorText(cause)); }
    finally { setWorking(false); }
  }

  async function changeAccentColor(value: AccentColor) {
    retryAction.current = () => void changeAccentColor(value);
    setError(""); setNotice("");
    try { await onAccentChange(value); }
    catch (cause) { setError(errorText(cause)); }
  }

  async function openLogs() {
    retryAction.current = () => void openLogs();
    setWorking(true); setError(""); setNotice("");
    try { await window.desktop!.openLogs(); }
    catch (cause) { setError(errorText(cause)); }
    finally { setWorking(false); }
  }

  async function checkUpdates() {
    retryAction.current = () => void checkUpdates();
    setError("");
    try { await onCheckUpdates(); }
    catch (cause) { setError(errorText(cause)); }
  }

  return <ErrorStyleProvider variant="inline"><main ref={page} className="desktop-main settings-page" aria-label="Settings">
    <h1>Settings</h1>
    <ErrorBanner message={error} retry={() => retryAction.current()} busy={working} />
    <div className="settings-layout">
      <nav className="settings-directory" aria-label="Settings sections">
        {settingsSections.map(([id, label, Icon]) => <button type="button" key={id}
          aria-current={section === id ? "page" : undefined} aria-controls={`settings-${id}`}
          onClick={() => onSection(id)}>
          <Icon size={17} strokeWidth={1.7} aria-hidden="true" />{label}
        </button>)}
      </nav>
      <div className="settings-pane" id="settings-data" hidden={section !== "data"}>
        <section className="settings-section" aria-labelledby="database-settings">
          <div className="settings-section-heading"><h2 id="database-settings">Your data</h2></div>
          {notice && <p className="notice" role="status">{notice}</p>}
          <div className="settings-content">
            <div className="database-location"><span>Applications file</span><strong>{state.filename || "No database selected"}</strong>
              {state.filePath && <code title={state.filePath}>{state.filePath}</code>}</div>
            {state.filePath && <BoardsDatabaseSettings controls={boards} />}
            {state.dirty && <p className="sync-warning">Changes have not reached {state.filename || "your database file"}. Retry the save before switching computers.</p>}
            <div className="settings-actions"><SettingsAction icon={FolderOpen} onClick={() => void choose("open")} disabled={working}>Open database</SettingsAction>
              <SettingsAction icon={Plus} data-command="new" onClick={() => void choose("create")} disabled={working}>Create new database</SettingsAction>
              {state.dirty && <SettingsAction variant="primary" icon={RotateCw} onClick={() => void retry()} disabled={working}>Retry save</SettingsAction>}
            </div>
          </div>
        </section>
      </div>
      <div className="settings-pane" id="settings-analysis" hidden={section !== "analysis"}>
        <section className="settings-section" aria-labelledby="ai-settings">
          <div className="settings-section-heading"><h2 id="ai-settings">Analysis</h2><AnalysisGuide /></div>
          <div className="settings-content"><AnalysisSettings state={state} onState={onState} openCredits={openCredits} /></div>
        </section>
      </div>
      <div className="settings-pane" id="settings-credits" hidden={section !== "credits"}>
        <CreditsSettings active={section === "credits"} />
      </div>
      <div className="settings-pane" id="settings-boards" hidden={section !== "boards"}>
        {state.filePath && window.desktop?.boardSchedule ? <BoardDigestSettings key={state.filePath} />
          : <div className="settings-section-heading"><h2>Boards</h2></div>}
        {state.filePath ? <BoardReaderSettings controls={boards} />
          : <button type="button" className="settings-link" onClick={() => onSection("data")}>Choose a database</button>}
      </div>
      <div className="settings-pane" id="settings-appearance" hidden={section !== "appearance"}>
        <section className="settings-section" aria-labelledby="appearance-settings">
          <div className="settings-section-heading"><h2 id="appearance-settings">Appearance</h2></div>
          <div className="settings-content"><div className="appearance-options" role="radiogroup" aria-label="Appearance">
            {([ ["auto", "System", Monitor], ["light", "Light", Sun], ["dark", "Dark", Moon] ] as const).map(([value, label, Icon]) =>
              <label key={value} className={`appearance-option ${state.appearance === value ? "selected" : ""}`}>
                <input type="radio" name="appearance" value={value} checked={state.appearance === value}
                  onChange={() => void changeAppearance(value)} disabled={working} />
                <Icon size={17} aria-hidden="true" /><span>{label}</span>
              </label>)}</div>
            <fieldset className="accent-picker" role="radiogroup" aria-labelledby="accent-color-label">
              <legend id="accent-color-label">Theme</legend>
              <div className="accent-picker-row">
                {(Object.keys(ACCENT_COLORS) as AccentColor[]).map(color =>
                  <label key={color} className="accent-option" data-accent={color} title={ACCENT_COLORS[color]}>
                    <input type="radio" name="accent-color" aria-label={ACCENT_COLORS[color]} value={color}
                      checked={accentColor === color} onChange={() => void changeAccentColor(color)} />
                    <span className="accent-chip" aria-hidden="true"><Check size={15} strokeWidth={2.5} /></span>
                  </label>)}
                <span className="accent-name" aria-hidden="true">{ACCENT_COLORS[accentColor]}</span>
              </div>
            </fieldset>
          </div>
        </section>
        {section === "appearance" && <StartupSettings keepInTray={state.keepInTray !== false} onState={onState} />}
      </div>
      <div className="settings-pane" id="settings-updates" hidden={section !== "updates"}>
        <section className="settings-section" aria-labelledby="updates-settings">
          <div className="settings-section-heading"><h2 id="updates-settings">Updates</h2><p>Zebby {state.updates.currentVersion}</p></div>
          <div className="settings-content">
            {state.distributionChannel === "store" ? <>
              <div className="settings-actions"><SettingsAction icon={ArrowUpRight} onClick={() => void checkUpdates()}>Open Microsoft Store</SettingsAction></div>
              <p className="settings-help">Updates are managed by Microsoft Store.</p>
            </> : <>
            <div className="settings-actions">
              {!state.updates.available && !state.updates.error && <SettingsAction icon={RefreshCw} busy={state.updates.checking}
                onClick={() => void checkUpdates()} disabled={state.updates.checking}>Check for updates</SettingsAction>}
              {!state.updates.available && !state.updates.error && state.updates.checkedAt && !state.updates.checking && <span className="update-current" role="status">Up to date</span>}
              {!state.updates.download.error && <UpdateButton updates={state.updates} working={updateWorking} onClick={onUpdate} settings />}
            </div>
            {state.updates.available && <a className="settings-link" href={state.updates.available.releaseUrl} target="_blank" rel="noopener noreferrer">
              Release notes <ArrowUpRight size={15} aria-hidden="true" /></a>}
            <ErrorBanner message={state.updates.download.error || (state.updates.error ? "Could not check for updates." : "")}
              retry={state.updates.download.error ? onUpdate : () => void checkUpdates()} busy={updateWorking || state.updates.checking} />
            </>}
          </div>
        </section>
      </div>
      <div className="settings-pane" id="settings-logs" hidden={section !== "logs"}>
        <section className="settings-section" aria-labelledby="logs-settings">
          <div className="settings-section-heading"><h2 id="logs-settings">Logs</h2></div>
          <div className="settings-content">
            <div className="settings-links">
              <button className="settings-link" type="button" onClick={() => void openLogs()} disabled={working}>
                Open logs folder <ArrowUpRight size={15} aria-hidden="true" /></button>
              <a className="settings-link" href="https://github.com/desigrit/zebby-the-scout/issues/new" target="_blank" rel="noopener noreferrer">
                Report an issue <ArrowUpRight size={15} aria-hidden="true" /></a>
            </div>
          </div>
        </section>
      </div>
    </div>
  </main></ErrorStyleProvider>;
}

function Welcome({ state, onState }: { state: DesktopState; onState: (value: DesktopState) => void }) {
  const [error, setError] = useState(state.startupError);
  const retryAction = useRef<(() => void) | null>(null);
  const [working, setWorking] = useState(false);
  async function choose(kind: "open" | "create") {
    retryAction.current = () => void choose(kind);
    setWorking(true); setError("");
    try { const result = await window.desktop!.chooseDatabase(kind); if (result) onState(result); }
    catch (cause) { setError(errorText(cause)); }
    finally { setWorking(false); }
  }
  return <main className="welcome-page" aria-label="Welcome"><img className="welcome-graphic" src="./icon.png" alt="" />
    <div className="welcome-copy"><h1>Your search, in one place.</h1>
      <p>Plan for the roles you want, then track every application and resume you send.</p></div>
    <ErrorBanner message={error} retry={() => retryAction.current ? retryAction.current() : void choose("open")} busy={working} />
    <div className="welcome-actions"><button className="button button-primary" onClick={() => void choose("create")} disabled={working}>
      <Plus size={18} aria-hidden="true" /> Create database</button>
      <button className="button button-secondary" onClick={() => void choose("open")} disabled={working}>
      <FolderOpen size={18} aria-hidden="true" /> Open existing database</button></div>
    <p className="welcome-foot">Choose one name and folder. Zebby keeps your applications and Boards history in two files together.</p>
  </main>;
}

export default function App() {
  useInteractiveScrollbars();
  const [state, setState] = useState<DesktopState | null>(null);
  const appearance = state?.appearance;
  const [pendingAccent, setPendingAccent] = useState<AccentColor | null>(null);
  const accentRequest = useRef(0);
  const accentColor = pendingAccent ?? state?.accentColor ?? DEFAULT_ACCENT;
  const [lastTab, lastSection] = window.location.hash.slice(1).split("/");
  const [tab, setTab, settleTab] = useTabTransition<Tab>(
    lastTab === "applications" || lastTab === "boards" || lastTab === "settings" ? lastTab : "plan");
  useWorkspaceShortcuts(settleTab);
  const [settingsSection, setSettingsSection] = useState<SettingsSection>(() =>
    settingsSections.find(([id]) => id === lastSection)?.[0] ?? "data");
  const [dirtyPlan, setDirtyPlan] = useState(false);
  const [dirtyBoard, setDirtyBoard] = useState(false);
  useLayoutEffect(() => {
    window.desktop?.setWindowContext?.(tab, settingsSection, dirtyPlan || dirtyBoard);
  }, [tab, settingsSection, dirtyPlan, dirtyBoard]);
  const [selectedPlanId, setSelectedPlanId] = useState<string | null>(null);
  const [applicationSelection, setApplicationSelection] = useState<{ id: string; notice: string } | null>(null);
  const [databaseVersion, setDatabaseVersion] = useState(0);
  const chartPreview = useChartPreview(state?.filePath, databaseVersion);
  const [sidebarSaving, setSidebarSaving] = useState(false);
  const [shellError, setShellError] = useState("");
  const shellRetry = useRef<() => void>(() => undefined);
  const [updateWorking, setUpdateWorking] = useState(false);
  const loaded = state !== null;
  useEffect(() => {
    if (loaded) void window.desktop!.confirmUpdateLoaded().catch(() => { /* Main process records cleanup errors. */ });
  }, [loaded]);
  const navigate = useCallback((target: Tab) => {
    if (target !== "plan" && dirtyPlan && !window.confirm("Discard unsaved changes to this plan?")) return false;
    if (target !== "boards" && dirtyBoard && !window.confirm("Discard unsaved changes to this board?")) return false;
    if (target === "settings") setSettingsSection("data");
    setApplicationSelection(null); setTab(target);
    return true;
  }, [dirtyPlan, dirtyBoard, setTab]);
  function openAnalysisSettings() {
    if (navigate("settings")) setSettingsSection("analysis");
  }

  async function toggleSidebar() {
    if (!state || sidebarSaving) return;
    shellRetry.current = () => void toggleSidebar();
    const collapsed = !state.sidebarCollapsed;
    setShellError(""); setSidebarSaving(true);
    setState((current) => current ? { ...current, sidebarCollapsed: collapsed } : current);
    try { await window.desktop!.setSidebarCollapsed(collapsed); }
    catch {
      setState((current) => current ? { ...current, sidebarCollapsed: !collapsed } : current);
      setShellError("Could not save the navigation preference. Try again.");
    } finally { setSidebarSaving(false); }
  }

  async function applyUpdate() {
    if (!state || updateWorking) return;
    shellRetry.current = () => void applyUpdate();
    const restart = state.updates.download.phase === "ready";
    if (restart && document.querySelector('[role="dialog"], dialog[open]')) {
      setShellError("Finish editing the open form or dialog before updating."); return;
    }
    if (restart && dirtyBoard && !window.confirm("Restart to update and discard unsaved changes to this board?")) return;
    if (restart && dirtyPlan && !window.confirm("Restart to update and discard unsaved changes to this plan?")) return;
    setUpdateWorking(true); setShellError("");
    try {
      if (restart) await window.desktop!.installUpdate();
      else { const updates = await window.desktop!.downloadUpdate(); setState((current) => current ? { ...current, updates } : current); }
    } catch (cause) { setShellError(errorText(cause)); }
    finally { setUpdateWorking(false); }
  }

  async function checkUpdates() {
    if (state?.distributionChannel === "store") { await window.desktop!.openStoreUpdates(); return; }
    const updates = await window.desktop!.checkForUpdates();
    setState((current) => current ? { ...current, updates } : current);
  }

  useEffect(() => {
    void window.desktop!.state().then(setState);
    const removeChanged = window.desktop!.onDatabaseChanged((next) => {
      setSettingsSection("data");
      setState(next); setDatabaseVersion((current) => current + 1); setSelectedPlanId(null); setApplicationSelection(null); setTab("plan");
    });
    const removeNavigate = window.desktop!.onNavigate((target) => {
      if (target === "plan" || target === "applications" || target === "boards" || target === "settings") navigate(target);
    });
    const removeModelsChanged = window.desktop!.onLocalModelsChanged((next) => {
      setState((current) => current ? { ...current, builtInModelId: next.builtInModelId,
        localModels: next.localModels, acceptedModelTerms: next.acceptedModelTerms,
        modelsFolder: next.modelsFolder, localEngine: next.localEngine, localCompute: next.localCompute,
        totalMemory: next.totalMemory, availableMemory: next.availableMemory } : next);
    });
    const removeCreditsChanged = window.desktop!.onCreditsChanged((next) => {
      setState((current) => current ? { ...current, credits: next.credits } : next);
    });
    const removeUpdatesChanged = window.desktop!.onUpdatesChanged((updates) => {
      setState((current) => current ? { ...current, updates } : current);
    });
    const removeChatGPTChanged = window.desktop!.onChatGPTChanged?.(next => setState(current => current ? { ...current, chatgpt: next.chatgpt } : next));
    return () => { removeChanged(); removeNavigate(); removeModelsChanged(); removeUpdatesChanged(); removeCreditsChanged(); removeChatGPTChanged?.(); };
  }, [navigate, setTab]);

  async function saveAccentColor(value: AccentColor) {
    const request = ++accentRequest.current;
    setPendingAccent(value);
    try {
      await window.desktop!.setAccentColor(value);
      setState(current => current ? { ...current, accentColor: value } : current);
    } catch (cause) {
      if (request === accentRequest.current) throw cause;
    } finally {
      if (request === accentRequest.current) setPendingAccent(null);
    }
  }

  useLayoutEffect(() => {
    document.documentElement.dataset.accent = accentColor;
    const { light, dark } = THEME_CANVAS[accentColor];
    document.documentElement.style.setProperty("--theme-canvas", `light-dark(${light}, ${dark})`);
  }, [accentColor]);

  useLayoutEffect(() => {
    if (!appearance) return;
    const system = window.matchMedia("(prefers-color-scheme: dark)");
    const update = () => { document.documentElement.dataset.theme = appearance === "auto"
      ? (system.matches ? "dark" : "light") : appearance; };
    update();
    system.addEventListener("change", update);
    return () => system.removeEventListener("change", update);
  }, [appearance]);

  if (!state) return <div className="desktop-loading"><LoaderCircle className="spin" size={24} /> Opening workspace...</div>;
  return <SavedFeedbackProvider><AnalysisFlowProvider state={state} onState={setState} onOpenSettings={openAnalysisSettings}><BackgroundAnalysisProvider key={databaseVersion}><div className={`desktop-shell ${state.platform === "darwin" ? "platform-mac" : "platform-windows"}${state.sidebarCollapsed ? " sidebar-collapsed" : ""}`}>
    <header className="desktop-titlebar" aria-label="Window title bar">
      <div className="titlebar-sidebar" aria-hidden="true" />
      <div className="titlebar-caption">Zebby</div>
    </header>
    <aside className="desktop-sidebar" inert={updateWorking && state.updates.download.phase === "ready" || state.updates.download.phase === "installing"}>
      <div className="sidebar-brand"><button className="sidebar-toggle" type="button" onClick={() => void toggleSidebar()}
        disabled={sidebarSaving} aria-expanded={!state.sidebarCollapsed} aria-controls="desktop-navigation"
        aria-label={state.sidebarCollapsed ? "Expand navigation" : "Collapse navigation"}
        title={state.sidebarCollapsed ? "Expand navigation" : "Collapse navigation"}>
        <img className="brand-mark" src="./icon.png" alt="" /></button></div>
      <nav id="desktop-navigation" className="sidebar-nav" aria-label="Workspace">
        <NavigationButton kind="plan" label="Plan" selected={tab === "plan"} collapsed={state.sidebarCollapsed} onActivate={() => navigate("plan")} />
        <NavigationButton kind="applications" label="Applications" selected={tab === "applications"} collapsed={state.sidebarCollapsed} onActivate={() => navigate("applications")} />
        <NavigationButton kind="boards" label="Boards" selected={tab === "boards"} collapsed={state.sidebarCollapsed} onActivate={() => navigate("boards")} />
        <NavigationButton kind="settings" label="Settings" selected={tab === "settings"} collapsed={state.sidebarCollapsed} onActivate={() => navigate("settings")} />
      </nav>
      {(state.updates.available || state.credits.wallet?.purchased || state.filePath && !state.sidebarCollapsed) && <div className="sidebar-footer">
        <SidebarCredits />
        {state.distributionChannel !== "store" && <UpdateButton updates={state.updates} collapsed={state.sidebarCollapsed} working={updateWorking} onClick={() => void applyUpdate()} />}
        {state.filePath && !state.sidebarCollapsed && <div className="sidebar-database" title={state.filePath}>
        <span>Current database</span><DatabaseFilename name={state.filename} />
        {state.dirty && <small>Save pending</small>}
        </div>}
      </div>}
    </aside>
    <div className="desktop-workspace" inert={updateWorking && state.updates.download.phase === "ready" || state.updates.download.phase === "installing"}>
      <ErrorBanner message={shellError} className="workspace-warning" variant={tab === "settings" ? "inline" : "banner"}
        retry={() => shellRetry.current()} busy={updateWorking || sidebarSaving} />
      {state.dirty && tab !== "settings" && <div className="workspace-warning" role="alert"><span>Changes have not reached {state.filename || "your database file"}.</span>
        <button type="button" onClick={() => navigate("settings")}>Retry save in Settings</button></div>}
      {state.startupError && tab === "settings" && <ErrorBanner variant="inline"
        message="The previous database could not be opened. Choose a database to continue." />}
      {!state.filePath ? (tab === "settings" ? <SettingsView section={settingsSection} onSection={setSettingsSection} state={state} onState={setState} accentColor={accentColor} onAccentChange={saveAccentColor} onUpdate={() => void applyUpdate()} onCheckUpdates={checkUpdates} updateWorking={updateWorking} /> : <Welcome state={state} onState={setState} />)
      : tab === "boards" ? <BoardsView key={databaseVersion} onDirtyChange={setDirtyBoard} />
      : tab === "plan" ? <PlanView key={databaseVersion}
        analysisProvider={state.analysisProvider} ollamaModel={state.ollamaModel}
        builtInModelId={state.builtInModelId} builtInReady={Boolean(state.localModels?.some((model) =>
          model.id === state.builtInModelId && model.status === "ready") &&
          (!LOCAL_MODELS.find((model) => model.id === state.builtInModelId)?.license ||
            state.acceptedModelTerms?.includes(state.builtInModelId)))}
        onDirtyChange={setDirtyPlan} initialSelectedId={selectedPlanId} onSelectionChange={setSelectedPlanId}
        onApplied={(application, created) => {
          setDirtyPlan(false);
          setApplicationSelection({ id: application.id, notice: created ? "Moved to Applied." : "This job is already in Applications." });
          setTab("applications");
        }} />
      : tab === "applications" ? <ApplicationDashboard key={databaseVersion} initialSelection={applicationSelection} preview={chartPreview} />
      : <SettingsView section={settingsSection} onSection={setSettingsSection} state={state} onState={setState} accentColor={accentColor} onAccentChange={saveAccentColor} onUpdate={() => void applyUpdate()} onCheckUpdates={checkUpdates} updateWorking={updateWorking} />}</div>
  </div></BackgroundAnalysisProvider></AnalysisFlowProvider></SavedFeedbackProvider>;
}
