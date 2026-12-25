/** 一個沒守住的準則。rule 是 docs/code-guidelines.md 裡的編號。 */
export type Problem = {
  rule: string;
  where: string;
  what: string;
  fix: string;
  /** 建議會列出來，但不會讓檢查失敗。 */
  advice?: true;
};

/** 準則允許寫下理由後不照做：附近的註解有「不照 A1：理由」，就降為建議。 */
export function excuse(problem: Problem, comments: string): Problem {
  const reason = new RegExp(`不照 ${problem.rule}[：:]\\s*(.+?)\\s*(?:-->|\\*/|$)`, "m").exec(comments)?.[1];
  return reason ? { ...problem, what: `${problem.what}（已說明理由：${reason}）`, advice: true } : problem;
}

/** 編號照準則由大到小排，先看影響最廣的。 */
const layers = "SAFVU";
export const byLayer = (a: string, b: string) => layers.indexOf(a[0]!) - layers.indexOf(b[0]!) || a.localeCompare(b);
