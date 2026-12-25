import { ChevronDown, RefreshCw } from "lucide-react";
import PlanRecommendations from "./PlanRecommendations";

type Topic = "keywords" | "themes";

export default function PlanMatch({ strength, notes, analyzing, busy, canAnalyze, onAnalyze, topic, onTopic,
  values, importance, onChange }: {
  strength: number | null; notes: string; analyzing: boolean; busy: boolean;
  canAnalyze: boolean; onAnalyze: () => void;
  topic: Topic; onTopic: (topic: Topic) => void;
  values: string[]; importance: Array<number | null>; onChange: (values: string[]) => void;
}) {
  return <section className="plan-section analysis-section" aria-label="Resume direction">
    <div className="match-result" aria-busy={analyzing}>
      <div className="match-result-value">
        {strength === null ? <span className="unscored-badge">Not analyzed</span> :
          <strong className="plan-score">
            <svg viewBox="0 0 80 80" aria-hidden="true">
              <circle cx="40" cy="40" r="37" />
              <circle cx="40" cy="40" r="37" pathLength="100" strokeDasharray={`${strength} 100`} />
            </svg>
            {strength}%
          </strong>}
      </div>
      {strength !== null && !analyzing ? <details className="match-why" open>
        <summary>Resume match <ChevronDown size={15} aria-hidden="true" /></summary>
        {notes ? <p>{notes}</p> : <p>Analyze again to add an explanation. <button className="text-action" type="button"
          disabled={busy || !canAnalyze} onClick={onAnalyze}>Add explanation</button></p>}
      </details> : <div className="plan-score-label">
        <h3>Resume match</h3>
        {!analyzing && <p>{canAnalyze ? "Analyze again to update your match." : "Complete Job & resume to update your match."}</p>}
      </div>}
      <button className="match-refresh" type="button" aria-label="Refresh analysis" title="Refresh analysis"
        onClick={onAnalyze} disabled={busy || !canAnalyze}><RefreshCw size={16} aria-hidden="true" /></button>
    </div>
    <div className="analysis-grid">
      <PlanRecommendations kind={topic} onTopic={onTopic} values={values} importance={importance} busy={busy} onChange={onChange} />
    </div>
  </section>;
}
