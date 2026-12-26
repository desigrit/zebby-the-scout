// Run from the root with Node 22.18+: node ios/Zebby/Analysis/refresh.mjs
import { writeFileSync } from "node:fs";
import { planInstructions, planSchema, matchInstructions, matchSchema } from "../../../desktop/analysis-contracts.ts";
import { anthropicSchema } from "../../../desktop/online-response.ts";
import { ONLINE_MODELS, DEFAULT_API_MODELS, onlineThinking, creditOutputLimit } from "../../../shared/online-models.ts";

const operation = (instructions, schema, kind) => ({
  instructions,
  schema,
  anthropic: anthropicSchema(schema),
  limits: Object.fromEntries(["off", "on", "low", "medium", "high", "xhigh", "max"].map(level => [level, creditOutputLimit(kind, level)]))
});

const contracts = {
  models: ONLINE_MODELS.map(model => ({
    id: model.id, name: model.name, provider: model.provider, preferred: DEFAULT_API_MODELS[model.provider] === model.id,
    ...onlineThinking(model)
  })),
  plan: operation(planInstructions, planSchema, "plan"),
  match: operation(matchInstructions, matchSchema, "match")
};
writeFileSync(new URL("./AnalysisContracts.json", import.meta.url), JSON.stringify(contracts, null, 2) + "\n");
