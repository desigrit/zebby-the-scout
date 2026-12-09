import type { DatabaseSync } from "node:sqlite";
import { stableBoardPosting } from "../lib/board-identity";

type SavedJob = {
  board_id: string; revision: number; identity: string; url: string; first_check_id: number; last_check_id: number;
  matches: number; title: string | null; department: string | null; location: string | null;
};

// Run inside the same transaction as the working-copy upgrade or history import.
export function repairBoardPostingHistory(db: DatabaseSync) {
  const rows = db.prepare(`SELECT j.*,d.title,d.department,d.location FROM board_jobs j
    LEFT JOIN board_job_details d ON d.board_id=j.board_id AND d.revision=j.revision
      AND d.identity=j.identity AND d.check_id=j.last_check_id
    WHERE j.url GLOB 'https://www.google.com/about/careers/applications/jobs/results/*'
       OR j.url GLOB 'https://google.com/about/careers/applications/jobs/results/*'
       OR j.url GLOB 'https://www.lifeatcanva.com/en/jobs/*'
       OR j.url GLOB 'https://lifeatcanva.com/en/jobs/*'
       OR j.url GLOB 'https://jobs.smartrecruiters.com/Canva/*'
    ORDER BY j.last_check_id DESC, LENGTH(COALESCE(d.title,'')) DESC, j.identity`).all() as SavedJob[];
  const groups = new Map<string, SavedJob[]>();
  for (const row of rows) {
    const job = stableBoardPosting(row.url);
    if (!job) continue;
    const key = JSON.stringify([row.board_id, row.revision, job.key]);
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  const repairs = [...groups.values()].filter(group => {
    const row = group[0], job = stableBoardPosting(row.url)!;
    return group.length > 1 || row.identity !== job.key || row.url !== job.url;
  });
  if (!repairs.length) return;
  const removeDetails = db.prepare("DELETE FROM board_job_details WHERE board_id=? AND revision=? AND identity=?");
  const removeJob = db.prepare("DELETE FROM board_jobs WHERE board_id=? AND revision=? AND identity=?");
  const insertJob = db.prepare(`INSERT INTO board_jobs(board_id,revision,identity,url,first_check_id,last_check_id,matches)
    VALUES(?,?,?,?,?,?,?)`);
  const insertDetails = db.prepare(`INSERT INTO board_job_details(board_id,revision,identity,title,department,location,check_id)
    VALUES(?,?,?,?,?,?,?)`);
  const repairedBoards = new Set<string>();
  for (const group of repairs) {
    const latest = group[0], job = stableBoardPosting(latest.url)!;
    const scope = [latest.board_id, latest.revision];
    for (const row of group) {
      removeDetails.run(...scope, row.identity);
      removeJob.run(...scope, row.identity);
    }
    const first = group.reduce((earliest, row) => Math.min(earliest, row.first_check_id), latest.first_check_id);
    insertJob.run(...scope, job.key, job.url, first, latest.last_check_id, latest.matches);
    if (latest.title !== null) {
      insertDetails.run(...scope, job.key, latest.title, latest.department || "", latest.location || "", latest.last_check_id);
    }
    if (group.length > 1) repairedBoards.add(latest.board_id);
  }
  for (const id of repairedBoards) {
    db.prepare(`UPDATE boards SET total_count=(SELECT COUNT(*) FROM board_jobs j WHERE j.board_id=boards.id
      AND j.revision=boards.revision AND j.last_check_id=boards.last_check_id AND j.matches=1) WHERE id=?`).run(id);
    db.prepare(`UPDATE board_checks SET total=(SELECT total_count FROM boards WHERE id=?)
      WHERE id=(SELECT last_check_id FROM boards WHERE id=?)`).run(id, id);
  }
}
