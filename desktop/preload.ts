import { contextBridge, ipcRenderer } from "electron";
import type { AccentColor } from "./accent-colors";

// Ask the live renderer before releasing it. Dialogs include application drafts,
// notes, and the credit, account and file pickers.
let windowContext = { tab: "plan", section: "data", dirty: false };
ipcRenderer.on("desktop:release-if-idle", (_event, generation: number) => {
  if (windowContext.dirty || document.querySelector('dialog[open], [aria-modal="true"], [data-keep-draft]')) return;
  ipcRenderer.send("desktop:release-window", generation, windowContext.tab, windowContext.section);
});

contextBridge.exposeInMainWorld("desktop", {
    connectChatGPT: (account?: string) => ipcRenderer.invoke("chatgpt:connect", account),
    cancelChatGPTConnect: () => ipcRenderer.invoke("chatgpt:cancel-connect"),
    disconnectChatGPT: () => ipcRenderer.invoke("chatgpt:disconnect"),
    refreshChatGPTModels: () => ipcRenderer.invoke("chatgpt:models"),
    configureChatGPT: (model: string, thinking: string) => ipcRenderer.invoke("chatgpt:configure", model, thinking),
    testChatGPT: () => ipcRenderer.invoke("chatgpt:test"),
    manageChatGPTUsage: () => ipcRenderer.invoke("chatgpt:usage"),
    acknowledgeChatGPTWelcome: () => ipcRenderer.invoke("chatgpt:welcome"),
    openChatGPTJobs: (id?: string) => ipcRenderer.invoke("chatgpt:jobs", id),
    onChatGPTChanged: (callback: (state: unknown) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, state: unknown) => callback(state);
      ipcRenderer.on("chatgpt:changed", listener);
      return () => ipcRenderer.removeListener("chatgpt:changed", listener);
    },
  boardsState: () => ipcRenderer.invoke("boards:state"),
  boardSchedule: () => ipcRenderer.invoke("boards:schedule"),
  requestBoardCode: (email: string) => ipcRenderer.invoke("boards:request-code", email),
  saveBoardSchedule: (schedule: unknown, code?: string) => ipcRenderer.invoke("boards:save-schedule", schedule, code),
  removeBoardSchedule: () => ipcRenderer.invoke("boards:remove-schedule"),
  onBoardSchedule: (callback: (status: unknown) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, status: unknown) => callback(status);
    ipcRenderer.on("boards:schedule-changed", listener);
    return () => ipcRenderer.removeListener("boards:schedule-changed", listener);
  },
  boardListings: (id: string, checkId: number, filter: string, offset?: number) => ipcRenderer.invoke("boards:listings", id, checkId, filter, offset),
  importBoardsHistory: () => ipcRenderer.invoke("boards:import-history"),
  retryBoardsSave: () => ipcRenderer.invoke("boards:retry-save"),
  createBoardsFile: () => ipcRenderer.invoke("boards:create-file"),
  saveBoardsRecovery: () => ipcRenderer.invoke("boards:save-recovery"),
  addBoards: (inputs: unknown) => ipcRenderer.invoke("boards:add", inputs),
  updateBoard: (id: string, input: unknown) => ipcRenderer.invoke("boards:update", id, input),
  removeBoard: (id: string) => ipcRenderer.invoke("boards:remove", id),
  checkBoards: (ids?: string[], options?: unknown) => ipcRenderer.invoke("boards:check", ids, options),
  configureBoardReader: (settings: unknown) => ipcRenderer.invoke("boards:configure-reader", settings),
  boardRunPreview: (id: string) => ipcRenderer.invoke("boards:run-preview", id),
  cancelBoardCheck: (id: string) => ipcRenderer.invoke("boards:cancel", id),
  markBoardReviewed: (id: string, through: number) => ipcRenderer.invoke("boards:reviewed", id, through),
  onBoardsChanged: (callback: (value: unknown) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, value: unknown) => callback(value);
    ipcRenderer.on("boards:changed", listener);
    return () => ipcRenderer.removeListener("boards:changed", listener);
  },
  cancelAnalysis: (id: string) => ipcRenderer.invoke("desktop:cancel-analysis", id),
  onAnalysisProgress: (callback: (value: unknown) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, value: unknown) => callback(value);
    ipcRenderer.on("desktop:analysis-progress", listener);
    return () => ipcRenderer.removeListener("desktop:analysis-progress", listener);
  },
  state: () => ipcRenderer.invoke("desktop:state"),
  checkForUpdates: () => ipcRenderer.invoke("desktop:check-updates"),
  openStoreUpdates: () => ipcRenderer.invoke("desktop:open-store-updates"),
  downloadUpdate: () => ipcRenderer.invoke("desktop:download-update"),
  installUpdate: () => ipcRenderer.invoke("desktop:install-update"),
  confirmUpdateLoaded: () => ipcRenderer.invoke("desktop:confirm-update-loaded"),
  onUpdatesChanged: (callback: (value: unknown) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, value: unknown) => callback(value);
    ipcRenderer.on("desktop:updates-changed", listener);
    return () => ipcRenderer.removeListener("desktop:updates-changed", listener);
  },
  pickWelcomeFile: () => ipcRenderer.invoke("desktop:pick-welcome-file"),
  chooseDatabase: (kind: "open" | "create", welcomeFile?: string) => ipcRenderer.invoke("desktop:choose-database", kind, welcomeFile),
  retrySync: () => ipcRenderer.invoke("desktop:retry-sync"),
  setApiKey: (value: string) => ipcRenderer.invoke("desktop:set-api-key", value),
  setAnthropicKey: (value: string) => ipcRenderer.invoke("desktop:set-anthropic-key", value),
  setOnlineModel: (provider: string, model: string) => ipcRenderer.invoke("desktop:set-online-model", provider, model),
  setThinkingLevel: (value: unknown) => ipcRenderer.invoke("desktop:set-thinking-level", value),
  refreshCredits: () => ipcRenderer.invoke("desktop:refresh-credits"),
  refreshCreditAccess: () => ipcRenderer.invoke("desktop:refresh-credit-access"),
  saveCreditRecoveryCode: (rotate = false) => ipcRenderer.invoke("desktop:save-credit-recovery", rotate),
  connectCreditWallet: (kind: string, code: string) => ipcRenderer.invoke("desktop:connect-credit-wallet", kind, code),
  createCreditPairing: () => ipcRenderer.invoke("desktop:create-credit-pairing"),
  cancelCreditPairing: () => ipcRenderer.invoke("desktop:cancel-credit-pairing"),
  removeCreditDevice: (id: string) => ipcRenderer.invoke("desktop:remove-credit-device", id),
  warmCreditsService: () => ipcRenderer.invoke("desktop:warm-credits-service"),
  startCreditCheckout: (pack: string) => ipcRenderer.invoke("desktop:start-credit-checkout", pack),
  creditCheckoutStatus: (id: string) => ipcRenderer.invoke("desktop:credit-checkout-status", id),
  quoteCreditAnalysis: (source: unknown) => ipcRenderer.invoke("desktop:quote-credit-analysis", source),
  onCreditsChanged: (callback: (state: unknown) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, state: unknown) => callback(state);
    ipcRenderer.on("desktop:credits-changed", listener);
    return () => ipcRenderer.removeListener("desktop:credits-changed", listener);
  },
  setAnalysisProvider: (value: string) => ipcRenderer.invoke("desktop:set-analysis-provider", value),
  setOllamaConfig: (value: { url: string; model: string }) => ipcRenderer.invoke("desktop:set-ollama-config", value),
  listOllamaModels: (url: string) => ipcRenderer.invoke("desktop:list-ollama-models", url),
  ollamaThinkingCapability: (url: string, model: string) => ipcRenderer.invoke("desktop:ollama-thinking-capability", url, model),
  selectLocalModel: (id: string) => ipcRenderer.invoke("desktop:select-local-model", id),
  releaseLocalModel: () => ipcRenderer.invoke("desktop:release-local-model"),
  pauseModelDownload: () => ipcRenderer.invoke("desktop:pause-model-download"),
  stopModelDownload: (id: string) => ipcRenderer.invoke("desktop:stop-model-download", id),
  resumeModelDownload: (id: string, termsVersion?: string) => ipcRenderer.invoke("desktop:resume-model-download", id, termsVersion),
  deleteLocalModel: (id: string) => ipcRenderer.invoke("desktop:delete-local-model", id),
  openModelFolder: () => ipcRenderer.invoke("desktop:open-model-folder"),
  setAppearance: (value: "auto" | "dark" | "light") => ipcRenderer.invoke("desktop:set-appearance", value),
  setKeepInTray: (value: boolean) => ipcRenderer.invoke("desktop:set-keep-in-tray", value),
  loginStartup: (value?: boolean) => ipcRenderer.invoke("desktop:login-startup", value),
  setWindowContext: (tab: string, section: string, dirty: boolean) => { windowContext = { tab, section, dirty }; },
  setAccentColor: (value: AccentColor) => ipcRenderer.invoke("desktop:set-accent-color", value),
  setSidebarCollapsed: (value: boolean) => ipcRenderer.invoke("desktop:set-sidebar-collapsed", value),
  openLogs: () => ipcRenderer.invoke("desktop:open-logs"),
  downloadResume: (id: string) => ipcRenderer.invoke("desktop:download-resume", id),
  revealTailoredResume: (id: string, format: "docx" | "pdf") => ipcRenderer.invoke("desktop:reveal-tailored-resume", id, format),
  onDatabaseWriting: (callback: (active: boolean, refreshChart: boolean) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, active: boolean, refresh: boolean) => callback(active, refresh);
    ipcRenderer.on("desktop:database-writing", listener);
    return () => ipcRenderer.removeListener("desktop:database-writing", listener);
  },
  onDatabaseChanged: (callback: (state: unknown) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, state: unknown) => callback(state);
    ipcRenderer.on("desktop:database-changed", listener);
    return () => ipcRenderer.removeListener("desktop:database-changed", listener);
  },
  onNavigate: (callback: (target: string) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, target: string) => callback(target);
    ipcRenderer.on("desktop:navigate", listener);
    return () => ipcRenderer.removeListener("desktop:navigate", listener);
  },
  onLocalModelsChanged: (callback: (state: unknown) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, state: unknown) => callback(state);
    ipcRenderer.on("desktop:local-models-changed", listener);
    return () => ipcRenderer.removeListener("desktop:local-models-changed", listener);
  },
});

window.addEventListener("error", (event) => {
  ipcRenderer.send("desktop:renderer-error", event.error?.stack || event.message);
});
window.addEventListener("unhandledrejection", (event) => {
  const reason = event.reason;
  ipcRenderer.send("desktop:renderer-error", reason instanceof Error ? reason.stack || reason.message : String(reason));
});
