import { useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check, Folder, FolderOpen, LoaderCircle, Pencil, SlidersHorizontal } from "lucide-react";
import type { DesktopState } from "../bridge";
import type { AnalysisProvider } from "../../shared/online-models";
import { useAnalysisFlow } from "./AnalysisFlow";
import AnalysisGuide from "./AnalysisGuide";
import { AnalysisSettings, providerReady } from "./AnalysisSettings";
import { ErrorBanner } from "./WorkspaceFeedback";

const methods: Record<AnalysisProvider, [string, string]> = {
  chatgpt: ["Use my ChatGPT plan", "Your ChatGPT plan’s usage limits apply."],
  credits: ["Pay as I go with Zebby credits", "One-time packs from $5. No subscription."],
  builtin: ["Work offline on this computer", "Your resume stays on this computer."],
  ollama: ["Use my Ollama server", "Choose a model running on your server."],
  openai: ["Use my OpenAI API key", "Usage is billed to your OpenAI developer account."],
  anthropic: ["Use my Anthropic API key", "Usage is billed to your Anthropic developer account."],
};

function WelcomeModel({ state, onBack, onFinish }: {
  state: DesktopState; onBack: () => void; onFinish: () => void;
}) {
  const { updateState, openCredits } = useAnalysisFlow();
  const [provider, setProvider] = useState<AnalysisProvider>(() =>
    providerReady(state) ? state.analysisProvider : state.credits.available ? "credits" : "builtin");
  const [pending, setPending] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const ready = providerReady(state, provider);
  const transferring = provider === "builtin" && state.localModels.some(item =>
    item.id === state.builtInModelId && (item.status === "downloading" || item.status === "verifying"));
  const canFinish = provider === "credits" || ready || transferring;

  async function finish() {
    setError(""); setWorking(true);
    try {
      updateState(await window.desktop!.setAnalysisProvider(provider));
      onFinish();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save your AI choice.");
      setWorking(false);
    }
  }

  return <>
    <button className="welcome-back" type="button" onClick={onBack} disabled={working || state.chatgpt?.connecting}>
      <ArrowLeft size={17} aria-hidden="true" /> Back
    </button>
    <h1>How would you like to use AI?</h1>
    <div className="welcome-model" inert={working}>
      <label className="field"><span>Choose what suits you</span>
        <select value={provider} disabled={state.chatgpt?.connecting} onChange={event => {
          setProvider(event.target.value as AnalysisProvider); setPending(false); setError("");
        }}>
          {Object.entries(methods).map(([id, [title]]) => <option key={id} value={id}>{title}</option>)}
        </select>
      </label>
      <AnalysisSettings key={provider} firstRun state={state} onState={updateState} provider={provider}
        openCredits={openCredits} onPendingChange={setPending} />
      <div className="welcome-hint">
        <span>{provider === "credits" && ready ? "Use your existing Zebby credits." : methods[provider][1]}</span>
        {provider === "credits" && !ready && state.credits.available && state.canSaveApiKey &&
          <button type="button" className="settings-link" onClick={() => openCredits()}>Buy credits</button>}
      </div>
      <AnalysisGuide />
    </div>
    <ErrorBanner message={error} retry={() => void finish()} busy={working || pending} />
    <div className="welcome-actions">
      <button className="button button-primary" type="button" onClick={() => void finish()} disabled={!canFinish || working || pending}>
        {working ? <LoaderCircle className="spin" size={17} aria-hidden="true" /> : <Check size={17} aria-hidden="true" />} Finish setup
      </button>
      <button className="welcome-secondary" type="button" disabled={working || state.chatgpt?.connecting} onClick={onFinish}>Skip for now</button>
    </div>
  </>;
}

function WelcomeFile({ state, onSetup, onContinue }: {
  state: DesktopState; onSetup: (active: boolean) => void; onContinue: () => void;
}) {
  const { updateState } = useAnalysisFlow();
  const [path, setPath] = useState(state.filePath || state.welcomeFilePath);
  const [error, setError] = useState(state.startupError);
  const [working, setWorking] = useState(false);
  const retry = useRef<"pick" | "open" | "create">("open");
  const current = Boolean(state.filePath && path === state.filePath);
  const label = path && path !== state.welcomeFilePath
    ? path.split(/[\\/]/).slice(-3).join(" / ") : "Documents / Zebby / My job search.sqlite";

  async function select(action: typeof retry.current) {
    if (working) return;
    if (action === "create" && current) { onContinue(); return; }
    setWorking(true); setError(""); retry.current = action;
    try {
      if (action === "pick") {
        const next = await window.desktop!.pickWelcomeFile();
        if (next) setPath(next);
        return;
      }
      onSetup(true);
      const next = await window.desktop!.chooseDatabase(action, action === "create" ? path : undefined);
      if (next) { updateState(next); onContinue(); }
      else onSetup(Boolean(state.filePath));
    } catch (cause) {
      onSetup(Boolean(state.filePath));
      const message = cause instanceof Error ? cause.message : "Could not open this file.";
      setError(message.includes("That file already exists.") ? "That file already exists. Open it or choose another name." : message);
    } finally { setWorking(false); }
  }

  return <>
    <h1>Your search starts here.</h1>
    <p className="welcome-lead">Create a Zebby file to keep track of jobs, resumes and interviews.</p>
    <button type="button" className="welcome-path" aria-label="Change file name or folder" title={path}
      disabled={working} onClick={() => void select("pick")}>
      <Folder size={17} aria-hidden="true" /><span>{label}</span><Pencil size={14} aria-hidden="true" />
    </button>
    <ErrorBanner message={error} retry={() => void select(retry.current)} busy={working} />
    <div className="welcome-actions">
      <button type="button" className="button button-primary" onClick={() => void select("create")} disabled={working}>
        {current ? "Continue" : "Create file"}
        {working ? <LoaderCircle size={17} className="spin" aria-hidden="true" /> : <ArrowRight size={17} aria-hidden="true" />}
      </button>
      <button type="button" className="welcome-secondary" onClick={() => void select("open")} disabled={working}>
        <FolderOpen size={17} aria-hidden="true" /> Open existing file
      </button>
    </div>
  </>;
}

export default function Welcome({ state, onSetup, onFinish, onSettings }: {
  state: DesktopState; onSetup: (active: boolean) => void; onFinish: () => void; onSettings: () => void;
}) {
  const [reviewFile, setReviewFile] = useState(false);
  const model = Boolean(state.filePath) && !reviewFile;
  const content = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    content.current?.focus({ preventScroll: true });
    content.current?.closest(".desktop-workspace")?.scrollTo(0, 0);
  }, [model]);
  return <main className={`welcome-page${model ? " welcome-ai" : ""}`} aria-label="Welcome">
    <div className="welcome-top">
      <div className="welcome-logo"><img src="./icon.png" alt="" />Zebby</div>
      <ol aria-label="Setup progress">
        <li aria-current={!model ? "step" : undefined}><span>{model ? <Check size={15} aria-hidden="true" /> : 1}</span>Your file</li>
        <li aria-current={model ? "step" : undefined}><span>2</span>AI model (optional)</li>
      </ol>
    </div>
    <div className="welcome-content" ref={content} key={model ? "model" : "file"} tabIndex={-1}>
      {model ? <WelcomeModel state={state} onBack={() => setReviewFile(true)} onFinish={onFinish} />
        : <WelcomeFile state={state} onSetup={onSetup} onContinue={() => setReviewFile(false)} />}
    </div>
    <div className="welcome-signature">Built in Seattle
      {!state.filePath && <nav aria-label="Workspace">
        <button type="button" onClick={onSettings} aria-label="Settings" title="Settings"><SlidersHorizontal size={16} aria-hidden="true" /></button>
      </nav>}
    </div>
  </main>;
}
