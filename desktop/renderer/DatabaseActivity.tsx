import { useEffect, useState } from "react";
import { LoaderCircle } from "lucide-react";
import type { Application } from "../../lib/application-types";

export type ChartRow = Pick<Application, "appliedDate" | "status" | "matchStrength" | "interviewType" | "rejectionStage" | "declinedFrom">;

// Warm only chart inputs, never resume or job text. Scope them to this opening
// of the workspace, even if the user reopens the very same file.
export function useChartPreview(file: string | undefined, version: number) {
  const [snapshot, setSnapshot] = useState<{ file: string; version: number; rows: ChartRow[] }>();
  useEffect(() => {
    if (!file) return;
    let current: AbortController | undefined;
    async function refresh(path: string) {
      current?.abort();
      current = new AbortController();
      const { signal } = current;
      try {
        const response = await fetch("/api/application-chart", { cache: "no-store", signal });
        const data = response.ok ? await response.json() : null;
        if (!signal.aborted) setSnapshot(Array.isArray(data?.rows) ? { file: path, version, rows: data.rows } : undefined);
      } catch {
        if (!signal.aborted) setSnapshot(undefined);
      }
    }
    void refresh(file);
    const off = window.desktop?.onDatabaseWriting?.((_active, changed) => { if (changed) void refresh(file); });
    return () => { off?.(); current?.abort(); };
  }, [file, version]);
  return snapshot && snapshot.file === file && snapshot.version === version ? snapshot.rows : undefined;
}

export function DatabaseFilename({ name }: { name: string }) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    let until = 0, timer = 0;
    const off = window.desktop?.onDatabaseWriting?.(active => {
      window.clearTimeout(timer);
      if (active) {
        until = performance.now() + 1000;
        setVisible(true);
      } else {
        timer = window.setTimeout(() => setVisible(false), Math.max(0, until - performance.now()));
      }
    });
    return () => { off?.(); window.clearTimeout(timer); };
  }, []);
  return <div className="database-filename">
    <strong>{name}</strong>
    <div className="database-activity" data-active={visible} role="status">
      <LoaderCircle size={14} strokeWidth={2} aria-hidden="true" />
      {visible && <span className="visually-hidden">Saving changes</span>}
    </div>
  </div>;
}
