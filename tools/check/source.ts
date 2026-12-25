import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { lstat, readFile } from "node:fs/promises";
import path from "node:path";
import { createEngine } from "@secretlint/node";
import { ESLint } from "eslint";
import { lintRules } from "./lint-rules.ts";
import { excuse, type Problem } from "./problem.ts";

export const sourceRules = ["S5", "A1", "A2", "A3", "F5", "V5"];

type Manifest = { scripts?: Record<string, string>; dependencies?: Record<string, string> };

/** 不開瀏覽器就能檢查的部分：寫法、金鑰、套件漏洞，以及專案自己的指令。 */
export async function checkSource(folder: string): Promise<Problem[]> {
  const file = path.join(folder, "package.json");
  const manifest = existsSync(file) ? (JSON.parse(await readFile(file, "utf8")) as Manifest) : {};
  const found = await Promise.all([lint(folder), scanSecrets(folder), auditPackages(folder, manifest), runScripts(folder, manifest)]);
  return found.flat();
}

async function lint(folder: string): Promise<Problem[]> {
  const eslint = new ESLint({
    cwd: folder,
    overrideConfigFile: true,
    overrideConfig: lintRules,
    allowInlineConfig: false,
    errorOnUnmatchedPattern: false,
  });
  const found: Problem[] = [];
  for (const { filePath, messages } of await eslint.lintFiles(["."])) {
    for (const { line, message } of messages) {
      const where = `${path.relative(folder, filePath)}:${line}`;
      // 自己寫的訊息是「編號｜問題｜修法」，ESLint 有時會在前面加字。其他是它內建的規則，都是執行到就會壞的寫法。
      const [, rule, what, fix] = /([SAFVU]\d)｜(.+)｜(.+)/.exec(message) ?? [];
      const problem: Problem =
        rule && what && fix
          ? { rule, where, what, fix }
          : { rule: "V5", where, what: message, fix: "這行執行到就會出錯，修正它" };
      found.push(excuse(problem, await near(filePath, line)));
    }
  }
  return found;
}

/** 不照做的理由，寫在同一行或上一行。 */
async function near(file: string, line: number) {
  const lines = (await readFile(file, "utf8")).split("\n");
  return lines.slice(Math.max(0, line - 2), line).join("\n");
}

/** 內建的規則認不出來的金鑰格式。 */
const morePatterns = [
  { name: "Google API key", pattern: "/AIza[0-9A-Za-z_-]{35}/" },
  { name: "private key", pattern: "/-----BEGIN [A-Z ]*PRIVATE KEY-----/" },
];

async function scanSecrets(folder: string): Promise<Problem[]> {
  // 只看 git 會提交的檔案；影片這類大檔不掃。
  const listed = await run("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], folder);
  if (!listed.ok) throw new Error(`${folder} 不在 git 專案裡，沒辦法掃描金鑰`);
  const files: string[] = [];
  for (const name of listed.stdout.split("\0").filter(Boolean)) {
    const file = path.join(folder, name);
    if (!existsSync(file)) continue; // 已經刪掉、還沒 commit 的檔案
    const entry = await lstat(file);
    if (entry.isFile() && entry.size < 1_000_000) files.push(file);
  }
  if (files.length === 0) return [];

  const engine = await createEngine({
    color: false,
    maskSecrets: true,
    formatter: "json",
    configFileJSON: {
      rules: [
        { id: "@secretlint/secretlint-rule-preset-recommend" },
        { id: "@secretlint/secretlint-rule-pattern", options: { patterns: morePatterns } },
      ],
    },
  });
  const { output } = await engine.executeOnFiles({ filePathList: files });
  type Finding = { filePath: string; messages: { message: string; loc: { start: { line: number } } }[] };
  const found: Problem[] = [];
  for (const { filePath, messages } of JSON.parse(output) as Finding[]) {
    for (const { message, loc } of messages) {
      const problem: Problem = {
        rule: "S5",
        where: `${path.relative(folder, filePath)}:${loc.start.line}`,
        what: `檔案裡有金鑰（${message.split(":")[0]}）`,
        fix: "移到環境變數。如果已經推上去過，先到那個服務把這把金鑰作廢",
      };
      found.push(excuse(problem, await near(filePath, loc.start.line)));
    }
  }
  return found;
}

async function auditPackages(folder: string, { dependencies = {} }: Manifest): Promise<Problem[]> {
  if (Object.keys(dependencies).length === 0) return [];
  if (!existsSync(path.join(folder, "package-lock.json"))) {
    return [{ rule: "A3", where: "package.json", what: "沒有 package-lock.json，沒辦法查套件漏洞", fix: "執行 npm install 產生它，一起 commit" }];
  }
  const { stdout, output } = await run("npm", ["audit", "--omit=dev", "--json"], folder);
  type Vulnerable = { name: string; severity: string };
  const { vulnerabilities } = JSON.parse(stdout || "{}") as { vulnerabilities?: Record<string, Vulnerable> };
  if (!vulnerabilities) {
    return [{ rule: "A3", where: "package-lock.json", what: `查不到套件漏洞的資料。${printed(output)}`, fix: "確認連得到 npm 的網站，再跑一次" }];
  }
  // 嚴重的要先處理才能過；比較輕的列成建議，不擋住這次的工作。
  const groups = Map.groupBy(Object.values(vulnerabilities), ({ severity }) => ["high", "critical"].includes(severity));
  return [...groups].map(([isSerious, packages]) => ({
    rule: "A3",
    where: "package-lock.json",
    what: `套件有已知漏洞：${packages.map(({ name, severity }) => `${name}（${severity}）`).join("、")}`,
    fix: "執行 npm audit 看說明，更新到修好的版本；沒有修好的版本，就換掉那個套件",
    ...(!isSerious && { advice: true as const }),
  }));
}

/** 專案有 package.json 時，跑它自己的 lint、typecheck、test、build。 */
async function runScripts(folder: string, { scripts }: Manifest): Promise<Problem[]> {
  if (!scripts) return [];
  if (!existsSync(path.join(folder, "node_modules"))) {
    const installed = await run("npm", ["ci", "--no-audit", "--no-fund"], folder);
    if (!installed.ok) return [{ rule: "V5", where: "npm ci", what: `套件裝不起來。${printed(installed.output)}`, fix: "修到這個指令通過為止" }];
  }
  const runScript = async (name: string): Promise<Problem[]> => {
    if (!scripts[name]) return [];
    const { ok, output } = await run("npm", ["run", "--silent", name], folder);
    return ok ? [] : [{ rule: "V5", where: `npm run ${name}`, what: `沒通過。${printed(output)}`, fix: "修到這個指令通過為止" }];
  };
  const found = await Promise.all(["lint", "typecheck", "test"].map(runScript));
  // build 會改寫產生出來的檔案，跟上面幾個同時跑會互相干擾。
  return [...found.flat(), ...(await runScript("build"))];
}

const patience = 5; // 分鐘
const running = new Set<number>();

// 這個工具被中斷時，它開的指令也要一起停。
for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143]] as const) {
  process.once(signal, () => {
    running.forEach(stopGroup);
    process.exit(code);
  });
}

function stopGroup(pid: number) {
  try {
    process.kill(-pid);
  } catch {
    // 剛好已經自己結束了
  }
}

function run(command: string, args: string[], cwd: string) {
  return new Promise<{ ok: boolean; stdout: string; output: string }>((resolve) => {
    // detached 讓它自成一組，停掉時才會連它再開的程式一起停。
    const child = spawn(command, args, { cwd, env: { ...process.env, CI: "1", NO_COLOR: "1" }, detached: true });
    const pid = child.pid;
    if (!pid) return void child.on("error", (error) => resolve({ ok: false, stdout: "", output: error.message }));
    running.add(pid);

    let stdout = "";
    let output = ""; // 包含錯誤訊息
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
      output += chunk;
    });
    child.stderr.on("data", (chunk) => (output += chunk));
    const timer = setTimeout(() => {
      output += `\n超過 ${patience} 分鐘還沒結束，已經停掉`;
      stopGroup(pid);
    }, patience * 60_000);
    child.on("close", (code) => {
      clearTimeout(timer);
      running.delete(pid);
      resolve({ ok: code === 0, stdout, output });
    });
  });
}

/** 別的程式印出來的內容可能夾著寫給 AI 的指示，所以每一行都標出來，看的人才知道不是使用者或這個工具說的。 */
const printed = (text: string) => `它最後印出：\n${text.trim().split("\n").slice(-12).map((line) => `│ ${line}`).join("\n")}`;
