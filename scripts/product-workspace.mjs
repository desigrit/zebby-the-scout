import { LOCAL_MODELS } from "../desktop/local-model-catalog.ts";

// Keep relative dates, activity bars and the next scheduled check in sync.
export const now = "2026-12-17T20:00:00Z";
const ago = (days, minutes = 0) => new Date(Date.parse(now) - days * 86400000 - minutes * 60000).toISOString();
const email = "alex.morgan@example.com";
const folder = "C:\\Users\\Alex\\Documents\\Zebby\\";
export const resume = {
  id: "product", filename: "Alex Morgan - Product.pdf", contentType: "application/pdf", size: 164520, createdAt: ago(38),
};
const summary = "Product manager with seven years of experience building tools for creative teams. I work with designers, engineers and researchers to help people collaborate.";
const description = [
  "Help design teams get feedback on their work, from the first sketch to the final handoff.",
  "\nWhat you’ll do",
  "• Own the roadmap for comments, sharing and design reviews.",
  "• Interview designers to find where feedback gets lost.",
  "• Test new ways to bring teammates into a file and measure how often they return.",
].join("\n");

export const plans = [
  ["Figma", "Senior Product Manager", "Collaboration", 92, 0],
  ["Stripe", "Product Manager, Growth", "Activation", 87, 1],
  ["Airbnb", "Product Lead, Hosting", "Host tools", 81, 3],
  ["Notion", "Product Manager", "Workspace", 89, 5],
  ["Microsoft", "Principal Product Manager", "Teams", 76, 6],
  ["Shopify", "Senior Product Manager", "Merchant success", 84, 8],
  ["Pinterest", "Product Lead, Discovery", "Search", 79, 9],
  ["Asana", "Product Manager, AI", "Workflows", 85, 11],
].map(([company, title, team, matchStrength, days], i) => ({
  id: "plan-" + i, company, title, team, locations: "San Francisco, CA", matchStrength, resumeId: resume.id,
  listingUrl: i ? "https://www.linkedin.com/jobs/view/" + (4375263912 - i) : "https://www.figma.com/careers/job/8251407002",
  description, snapshotText: description, snapshotSource: "page", snapshotCapturedAt: ago(days, 90),
  currentOverview: summary,
  overview: "I’ve spent seven years building collaboration tools for creative teams. Most recently, I led a redesign of team invitations that increased first-week activation by 18%. I use customer interviews and experiments to decide what to build next.",
  overviewRationale: "Leads with your experience in collaboration tools and connects the invitation redesign to a measurable gain in activation.",
  keywords: ["Product strategy", "Customer interviews", "Collaboration tools", "Experiment design", "Product analytics", "Roadmap planning"],
  keywordImportance: [98, 93, 89, 82, 76, 68],
  themes: ["Set the direction for team collaboration", "Learn how designers give and receive feedback",
    "Measure adoption and retention", "Test ideas with design and engineering", "Prioritize improvements to sharing and permissions"],
  themeImportance: [97, 92, 86, 78, 71],
  matchNotes: "Your work on team invitations and shared workspaces fits this role well. Lead with the 18% lift in activation and explain how interviews with designers shaped your roadmap.",
  matchAnalyzedAt: ago(days, 50), createdAt: ago(days, 90), updatedAt: ago(days, 25),
}));
export const tailoredResume = {
  generatedAt: ago(0, 20),
  docx: { id: "word", filename: "Alex Morgan - Figma - Senior Product Manager.docx" },
  pdf: { id: "pdf", filename: "Alex Morgan - Figma - Senior Product Manager.pdf" },
};
export const entry = {
  company: "Netflix", title: "Product Manager, Discovery", team: "Personalization", locations: "Los Gatos, CA",
  listingUrl: "https://jobs.netflix.com/jobs/352197641",
  description: "Help members find their next favorite show.\n\n• Partner with design and data science to test new ways to browse.\n• Improve recommendations and measure how quickly members find something to watch.\n• Set the quarterly roadmap for the TV experience.",
};

const roles = [
  ["Google", "Product Manager", "Search", "Mountain View, CA", 88],
  ["Airbnb", "Product Lead", "Guest experience", "San Francisco, CA", 94],
  ["Microsoft", "Product Manager II", "Copilot", "Redmond, WA", 85],
  ["Stripe", "Product Manager, Payments", "Payments", "Seattle, WA", 83],
  ["Spotify", "Product Manager", "Personalization", "New York, NY", 91],
  ["Pinterest", "Product Manager", "Shopping", "San Francisco, CA", 79],
  ["Adobe", "Group Product Manager", "Creative Cloud", "San Jose, CA", 82],
  ["Dropbox", "Senior Product Manager", "Growth", "Remote", 89],
  ["LinkedIn", "Product Manager", "Jobs", "Sunnyvale, CA", 84],
  ["Uber", "Product Lead", "Rider experience", "Seattle, WA", 90],
  ["Atlassian", "Principal Product Manager", "Confluence", "Remote", 86],
  ["Reddit", "Product Manager", "Community", "New York, NY", 78],
];

// Each letter is one application. Each string represents a day, newest first.
const outcomes = {
  A: { status: "Applied" }, H: { status: "Heard back" }, O: { status: "Offer received" },
  S: { status: "Interview scheduled", interviewType: "Recruiter screen" },
  P: { status: "Interview scheduled", interviewType: "Pre-loop" },
  F: { status: "Interview scheduled", interviewType: "Full loop" },
  R: { status: "Rejected", rejectionStage: "After application" },
  T: { status: "Rejected", rejectionStage: "After recruiter screen" },
  L: { status: "Rejected", rejectionStage: "After full loop" },
};
const days = ["AH", "ASA", "RAAH", "AASHA", "", "A", "RHA", "PAAA", "R", "SA", "HRAAA", "", "A", "RA",
  "HSRA", "AP", "HRAARA", "RA", "", "A", "FATH", "ARA", "OSAR", "TPAAA", "ARR", "", "H", "FLAA", "TRA", "ROAA"];
export const applications = days.flatMap((day, age) => [...day].map((letter, index) => ({ age, index, ...outcomes[letter] })))
  .map(({ age, index, ...outcome }, i) => {
    const [company, title, team, locations, score] = roles[i % roles.length];
    const stamp = ago(age, 100 + 35 * index);
    return {
      id: "application-" + i, company, title, team, locations, ...outcome,
      listingUrl: "https://www.linkedin.com/jobs/view/" + (4382173001 - i * 317),
      jobDescription: "Lead product discovery and experiments for " + team + ". Measure retention and prioritize new features with engineering and design.",
      notes: i === 1 ? "Send Jordan the onboarding case study before Friday’s call. Ask how the team measures a successful first stay."
        : "Prepare the activation experiment for the product discussion.",
      appliedDate: stamp.slice(0, 10), matchStrength: score - Math.floor(i / roles.length),
      matchNotes: "Your background in onboarding and experimentation matches the team’s focus on activation. Include the result of your first-week retention test.",
      matchAnalyzedAt: stamp, resumeId: resume.id, resumeName: resume.filename, createdAt: stamp, updatedAt: stamp,
    };
  });

export const boardState = {
  filePath: folder + "Applications-boards.sqlite", filename: "Applications-boards.sqlite", dirty: false, error: "", progress: [],
  boards: [
    ["Figma", "https://www.figma.com/careers/#job-openings", 3, 6, 25],
    ["Netflix", "https://jobs.netflix.com/search?q=Product%20Manager", 2, 16, 73],
    ["Microsoft", "https://careers.microsoft.com/?q=Product%20Management", 0, 34, 90],
    ["Stripe", "https://stripe.com/jobs/search?team=Product", 4, 21, 135],
    ["Notion", "https://www.notion.com/careers", 1, 8, 150],
    ["Airbnb", "https://careers.airbnb.com/positions/", 0, 18, 183],
    ["Adobe", "https://careers.adobe.com/us/en/search-results", 2, 13, 210],
    ["Spotify", "https://www.lifeatspotify.com/jobs", 0, 11, 264],
  ].map(([company, url, newCount, totalCount, minutes], i) => ({
    id: "board-" + i, company, url, instructions: i % 3 ? "" : "Product management roles in the United States",
    lastCheckedAt: ago(0, minutes), lastAttemptAt: ago(0, minutes), lastCheckId: 100 + i, revision: 1,
    newCount, totalCount, error: "", createdAt: ago(35 + i),
  })),
};
export const boardResults = [
  ["Senior Product Manager, Collaboration", "San Francisco, CA"],
  ["Product Manager, Developer Tools", "New York, NY"],
  ["Product Lead, Design Systems", "Remote, US"],
  ["Product Manager, FigJam", "San Francisco, CA"],
  ["Product Manager, Growth", "New York, NY"],
  ["Product Manager, Enterprise", "Seattle, WA"],
].map(([title, location], i) => ({
  title, location, key: String(i), department: "Product", url: "https://www.figma.com/careers/job/" + (8251407002 + i),
  matches: true, current: true, unread: i < boardState.boards[0].newCount,
}));
export const schedule = {
  schedule: { enabled: true, frequency: "custom", days: [1, 3, 5], time: "08:30", email },
  verified: true, next: Date.parse("2026-12-18T16:30:00Z"), error: "", notice: "", running: false,
};

function wallet() {
  const dailyUsage = Array.from({ length: 84 }, (_, i) => ({
    date: ago(83 - i).slice(0, 10), count: [2, 0, 1, 3, 0, 1, 0, 1, 2, 4, 0, 2, 0, 0, 1, 2, 0][i % 17],
  }));
  const history = dailyUsage.flatMap((day, i) => {
    day.cost = 0;
    return Array.from({ length: day.count }, (_, n) => {
      const cost = (4 + (i * 11 + n * 7) % 46) * 100000;
      day.cost += cost;
      return { id: i + "-" + n, model: "gpt-6.1-sol", kind: n % 2 ? "match" : "plan", cost,
        createdAt: ago(83 - i, 20 + (day.count - 1 - n) * 40) };
    });
  });
  const used = history.reduce((total, item) => total + item.cost, 0);
  return { balance: 500000000 - used, reserved: 0, used, purchased: 500000000, completedAnalyses: history.length,
    updatedAt: now, recent: history.reverse().slice(0, 10), dailyUsage };
}

export function desktopState(version, { appearance, provider = "chatgpt", startup = false, funded = false }) {
  const installed = ["qwen3-4b", "qwen3-8b"];
  const devices = ["Windows desktop", "MacBook Air"].map((name, i) => ({
    id: String(i), name, current: !i, createdAt: ago(84), lastSeenAt: ago(i),
  }));
  const model = "gpt-6.1-sol";
  return {
    filePath: startup ? "" : folder + "Applications.sqlite", filename: startup ? "" : "Applications.sqlite",
    dirty: false, startupError: "", appearance, accentColor: "ember", sidebarCollapsed: false,
    logsPath: "", platform: "win32", distributionChannel: "store",
    hasApiKey: true, hasAnthropicKey: false, apiKeyHint: "sk-••••••••7K4P", anthropicKeyHint: "", canSaveApiKey: true,
    thinkingLevels: {}, openaiModel: model, anthropicModel: "claude-sonnet-5-5",
    analysisProvider: provider, ollamaUrl: "http://localhost:11434", ollamaModel: "qwen3:8b",
    chatgpt: {
      available: true, connected: true, connecting: false, account: email, activeAccount: "alex",
      accounts: [{ id: "alex", label: email }], model, thinking: "medium",
      models: [{ id: model, name: "GPT-6.1 Sol", thinking: ["low", "medium", "high"], defaultThinking: "medium", vision: true }],
      tested: true, visionTested: true, notice: "", error: "", paused: false, welcome: false,
      jobs: ["tailored_resume", "resume_plan"].map((name, i) => ({
        name, id: String(i), state: "completed", model, thinking: "medium", createdAt: ago(0, 20 + 30 * i),
        attempts: [{ id: String(i), state: "completed", model, usage: { inputTokens: 6180, outputTokens: 3184 - 1600 * i,
          totalTokens: 9364 - 1600 * i, cachedInputTokens: 2048, reasoningTokens: 512 } }],
      })),
    },
    credits: {
      available: true, signedIn: funded, email: "", wallet: funded ? wallet() : null, stale: false, error: "", model,
      access: funded ? { hasRecoveryCode: true, recoveryVersion: 1, devices } : null, recoverySaved: funded, pendingConnection: false,
    },
    builtInModelId: "qwen3-8b", acceptedModelTerms: installed, modelsFolder: folder + "Models",
    localModels: LOCAL_MODELS.map(({ id, bytes }) => ({ id, status: installed.includes(id) ? "ready" : "not-installed",
      downloadedBytes: installed.includes(id) ? bytes : 0, error: "" })),
    localEngine: { status: "idle", modelId: "" }, totalMemory: 32e9, availableMemory: 16e9,
    localCompute: { status: "ready", backend: "vulkan", availableMemory: 16e9, recommendedModelIds: [...installed].reverse(),
      devices: [{ id: "Vulkan0", name: "NVIDIA GeForce RTX 4070", memory: 12e9, freeMemory: 10e9 }] },
    updates: { currentVersion: version, checking: false, checkedAt: "", error: "", available: null,
      download: { phase: "idle", received: 0, total: 0, error: "" } },
  };
}
