import { existsSync, statSync } from "node:fs";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { checkPages, fileName, pageRules } from "./pages.ts";
import { byLayer, type Problem } from "./problem.ts";
import { serve } from "./serve.ts";
import { checkSource, sourceRules } from "./source.ts";

const repo = path.resolve(import.meta.dirname, "../..");
const started = Date.now();
const [target, ...asked] = process.argv.slice(2);

if (!target) quit("用法：./check <資料夾或網址> [頁面…]，例如 ./check tang-emperor");

const problems: Problem[] = [];
const checked = new Set<string>();
let shots = "";

if (/^https?:/.test(target)) {
  await fetch(target, { signal: AbortSignal.timeout(30_000) }).catch(() => quit(`打不開 ${target}，先把網站跑起來`));
  shots = path.join(repo, ".check", fileName(new URL(target).host));
  await lookAt(target, asked.length > 0 ? asked : [target]);
} else {
  const folder = path.resolve(target);
  if (!statSync(folder, { throwIfNoEntry: false })?.isDirectory()) quit(`找不到資料夾 ${target}`);
  problems.push(...(await checkSource(folder)));
  sourceRules.forEach((rule) => checked.add(rule));

  // 有打包的專案檢查打包後的結果，那才是使用者拿到的東西。
  const site = ["dist", "out", "build", "."].map((name) => path.join(folder, name)).find((one) => existsSync(path.join(one, "index.html")));
  if (site) {
    const place = path.relative(repo, folder);
    // 截圖集中放在 repo 的 .check；專案不在這個 repo 裡，就放在它自己裡面。
    shots = place.startsWith("..") ? path.join(folder, ".check") : path.join(repo, ".check", fileName(place) || "life");
    const { url, stop } = await serve(site);
    await lookAt(url, asked.length > 0 ? asked : (await readdir(site)).filter((name) => name.endsWith(".html")));
    stop();
  }
}

// 同一種問題合併成一項，後面列出每個位置。
const groups = Map.groupBy(
  problems.sort((a, b) => byLayer(a.rule, b.rule)),
  ({ rule, what, advice }) => [rule, what, advice].join(),
);
for (const same of groups.values()) {
  const { rule, what, fix, advice } = same[0]!;
  const places = [...new Set(same.map(({ where }) => where))].join("、");
  console.log(`${advice ? "建議" : "沒過"}  ${rule}  ${what.replaceAll("\n", "\n      ")}\n      在 ${places}\n      → ${fix}`);
}
const failed = [...groups.values()].filter(([one]) => !one!.advice).length;
console.log(failed === 0 ? "\n全部通過" : `\n${failed} 項沒過`, `（${((Date.now() - started) / 1000).toFixed(0)} 秒）`);
console.log(shots ? `截圖在 ${path.relative(process.cwd(), shots)}，要自己看過一遍` : "沒有找到網頁，只檢查了程式碼。要檢查跑起來的網站，用 ./check <網址>");
console.log(`這次檢查了 ${[...checked].sort(byLayer).join(" ")}；其他規則要自己對照準則檢查`);
process.exitCode = failed === 0 ? 0 : 1;

async function lookAt(site: string, pages: string[]) {
  problems.push(...(await checkPages(site, pages, shots)));
  pageRules.forEach((rule) => checked.add(rule));
}

function quit(reason: string): never {
  console.error(reason);
  process.exit(2);
}
