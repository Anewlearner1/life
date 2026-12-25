// 準則 V4：每個檢查都要看它失敗過。這裡用做對的和做壞的專案，確認該抓的抓到、不該抓的不亂報。
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { pageRules } from "./pages.ts";
import { byLayer } from "./problem.ts";
import { serve } from "./serve.ts";
import { sourceRules } from "./source.ts";

const temporary = mkdtempSync(path.join(tmpdir(), "life-check-"));
after(() => rmSync(temporary, { recursive: true }));

function project(files: Record<string, string>) {
  const folder = mkdtempSync(path.join(temporary, "project-"));
  spawnSync("git", ["init", "-q"], { cwd: folder });
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
    writeFileSync(path.join(folder, name), content);
  }
  return folder;
}

const check = (...args: string[]) => checkWith(process.env, ...args);

function checkWith(env: NodeJS.ProcessEnv, ...args: string[]) {
  return new Promise<{ code: number | null; output: string }>((resolve) => {
    const child = spawn(process.execPath, [path.join(import.meta.dirname, "check.ts"), ...args], { env });
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("close", (code) => resolve({ code, output }));
  });
}

/** 輸出裡某一條規則沒過的所有內容。 */
const failures = (rule: string, output: string) =>
  output
    .split(/^(?=沒過|建議|\n)/m)
    .filter((block) => block.startsWith(`沒過  ${rule}`))
    .join("");

// 執行時才組出來，這個檔案本身才不會被當成外洩的金鑰。
const slackToken = ["xoxb", "123456789012", "1234567890123", "AbCdEfGhIjKlMnOpQrStUvWx"].join("-");
const googleKey = `AIza${"SyB4cDeFgHiJkLmNoPqRsTuVwXyZ0123456".slice(0, 35)}`;

const page = (body: string, head = "") => `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><title>記帳</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>button,label{min-height:44px;min-width:44px;font-size:16px}label{display:inline-flex;align-items:center}</style>
${head}</head><body><main>${body}</main></body></html>`;

describe("./check", { concurrency: true }, () => {
  it("做對的專案全部通過", async () => {
    const folder = project({
      "index.html": page(
        `<h1>記帳</h1><p>還沒有支出。按下面的按鈕記第一筆，或看<a href="#help">說明</a>。</p>
<label><input type="checkbox"> 只看這個月</label> <button id="add">新增支出</button>
<script type="module">
import { remaining } from "./expenses/index.js";
document.querySelector("#add").onclick = () => {
  try { localStorage.setItem("budget", String(remaining(100, []))); }
  catch (error) { document.querySelector("p").textContent = "沒有存成功：" + error.message; }
};
</script>`,
        `<script type="application/json">{"catch": "這不是程式"}</script>`,
      ),
      "expenses/index.js": `export { remaining } from "./rules.js";\n`,
      "expenses/rules.js": `export const remaining = (budget, amounts) => budget - amounts.reduce((sum, one) => sum + one, 0);\n`,
      "budgets/summary.js": `import { remaining } from "../expenses/index.js";\nexport const summary = () => remaining(1, []);\n`,
      "sw.js": `self.addEventListener("install", () => skipWaiting());\nfetch("/ping").catch(() => {\n  // 離線時本來就會失敗，下次再試\n});\n`,
      "art/readme.txt": "圖",
    });
    symlinkSync("art", path.join(folder, "linked-folder"));
    const { code, output } = await check(folder);
    assert.equal(code, 0, output);
    assert.match(output, /全部通過/);
    assert.doesNotMatch(output, /沒過 |建議/);
    assert.match(output, /這次檢查了 S3 S5 A1 A2 A3 F5 V5 U5 U6 U8；/);
  });

  it("寫法的問題，每一種都指出規則和位置", async () => {
    const { code, output } = await check(
      project({
        "page.html": `<html>\n<script>\nfunction save() {\n  try { localStorage.x = 1 } catch (e) {}\n}\nsave(totl);\n</script></html>`,
        "app.js": `fetch("/a").catch(() => {});\n`,
        "app.test.js": `import { it } from "node:test";\nit.skip("以後再修", () => {});\n`,
        "slack.js": `export const token = "${slackToken}";\n`,
        "google.js": `export const key = "${googleKey}";\n`,
        "expenses/index.js": "",
        "expenses/store.js": `export const load = () => [];\n`,
        "expenses/rules.js": `import { load } from "./store.js";\nexport const today = () => new Date();\nexport const saved = () => localStorage.length + load().length;\nexport * from "./index.js";\n`,
        "expenses/schema.js": "",
        "budgets/summary.js": `import { load } from "../expenses/store.js";\nexport const all = load;\nexport const later = () => import("../expenses/store.js");\n`,
        "package.json": JSON.stringify({ dependencies: { zod: "4.0.0" } }),
      }),
    );
    assert.equal(code, 1);
    assert.match(failures("S5", output), /google\.js:1/);
    assert.match(failures("S5", output), /slack\.js:1/);
    assert.match(failures("A1", output), /store\.js\n.*expenses\/rules\.js:1\n/);
    assert.match(failures("A1", output), /時間或亂數.*\n.*expenses\/rules\.js:2\n/);
    assert.match(failures("A1", output), /localStorage\n.*expenses\/rules\.js:3\n/);
    assert.match(failures("A1", output), /index\.js\n.*expenses\/rules\.js:4\n/);
    assert.match(failures("A2", output), /budgets\/summary\.js:1、budgets\/summary\.js:3/);
    assert.match(failures("A3", output), /沒有 package-lock\.json/);
    assert.match(failures("F5", output), /app\.js:1/);
    assert.match(failures("F5", output), /page\.html:4/);
    assert.match(failures("V5", output), /totl\n.*page\.html:6/);
    assert.match(failures("V5", output), /app\.test\.js:2/);
    assert.match(output, /這次檢查了 S5 A1 A2 A3 F5 V5；/);
    assert.doesNotMatch(output, new RegExp(`${slackToken}|${googleKey}`), "輸出裡不能出現金鑰本身");
  });

  it("畫面的問題，每一種都抓得到", async () => {
    const { code, output } = await check(
      project({
        "index.html": `<!doctype html><html><head><meta charset="utf-8"><title>壞掉的頁面</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="https://fonts.example.com/css"></head>
<body><div id="banner"></div><p style="color:#aaa;background:#fff">看不清楚的字</p><div id="table" style="width:600px;height:9px;background:#333"></div>
<button style="width:30px;height:30px;padding:0">刪</button><img src="100%.png" alt="">
<script>
setTimeout(() => { document.querySelector("#banner").style.height = "400px"; }, 900);
null.call();
</script><script src="heavy.js"></script></body></html>`,
        "heavy.js": `// ${randomBytes(500_000).toString("base64")}\ndocument.body.insertAdjacentHTML("beforeend", "<h1 style='font-size:60px'>很晚才出現的主要內容</h1>");\n`,
      }),
    );
    assert.equal(code, 1);
    assert.match(failures("S3", output), /fonts\.example\.com/);
    assert.match(failures("F5", output), /reading 'call'/);
    assert.match(failures("F5", output), /100%\.png 載入失敗（404）/);
    assert.match(failures("U5", output), /lang/);
    assert.match(failures("U5", output), /需要 4\.5:1/);
    assert.match(failures("U6", output), /秒才出現/);
    assert.match(failures("U6", output), /會跳動/);
    assert.match(failures("U8", output), /div#table/);
    assert.match(output, /建議 {2}U5 .*「刪」30×30/);
  });

  it("寫了理由的例外降為建議，不會擋住", async () => {
    const { code, output } = await check(
      project({
        "index.html": page(`<h1>抽籤</h1><!-- 不照 U8：這張表本來就要左右捲動 --><div id="table" style="width:600px;height:9px;background:#333"></div>
<!-- 不照 U6：開場動畫本來就要三秒 --><p id="result" style="font-size:60px"></p>
<script>setTimeout(() => { document.querySelector("#result").textContent = "抽到第一名"; }, 3000 - performance.now());</script>`),
        "draw/rules.js": `// 不照 A1：抽籤本來就要亂數\nexport const draw = () => Math.random();\n`,
        "firebase.js": `export const key = "${googleKey}"; /* 不照 S5：這把本來就是公開的 */\n`,
      }),
    );
    assert.equal(code, 0, output);
    assert.match(output, /建議 {2}U8 .*（已說明理由：這張表本來就要左右捲動）/);
    assert.match(output, /建議 {2}U6 .*秒才出現.*（已說明理由：開場動畫本來就要三秒）/);
    assert.match(output, /建議 {2}A1 .*（已說明理由：抽籤本來就要亂數）/);
    assert.match(output, /建議 {2}S5 .*（已說明理由：這把本來就是公開的）/);
  });

  it("用網址檢查時只看畫面，也只說檢查了畫面", async () => {
    const { url, stop } = await serve(project({ "index.html": page("<h1>記帳</h1>"), "about.html": page("<h1>關於</h1>") }));
    const { code, output } = await check(url, "/", "/about.html");
    stop();
    assert.equal(code, 0, output);
    assert.match(output, /這次檢查了 S3 F5 U5 U6 U8；/);
  });

  it("好幾個 script 共用的變數，不當成寫錯名字", async () => {
    const { code, output } = await check(
      project({
        "page/view.html": `<script src="engine.js"></script>\n<script>new Engine(typeof later);</script>`,
        "page/engine.js": `function Engine() {}\nstart();\n`,
        "page/start.js": `function start() {}\n`,
      }),
    );
    assert.equal(code, 0, output);
  });

  it("沒辦法檢查時說明原因，不會假裝通過", async () => {
    const folder = project({ "index.html": page("<h1>記帳</h1>") });
    const [nothing, noFolder, notFolder, noSite, missingPage] = await Promise.all([
      check(),
      check("no-such-folder"),
      check(path.join(folder, "index.html")),
      check("http://127.0.0.1:9/"),
      check(folder, "gone.html"),
    ]);
    assert.equal(nothing.code, 2);
    assert.match(nothing.output, /用法/);
    assert.equal(noFolder.code, 2);
    assert.match(noFolder.output, /找不到資料夾 no-such-folder/);
    assert.equal(notFolder.code, 2);
    assert.match(notFolder.output, /找不到資料夾 .*index\.html/);
    assert.equal(noSite.code, 2);
    assert.match(noSite.output, /先把網站跑起來/);
    assert.equal(missingPage.code, 1);
    assert.match(failures("F5", missingPage.output), /載入失敗（404）\n.*gone\.html/);
  });

  it("套件的嚴重漏洞擋下，比較輕的列成建議，查不到就說查不到", async () => {
    // 換成假的 npm，測試才不用連網路，結果也不會隨新公布的漏洞改變。
    const auditSays = (answer: object) => {
      const folder = project({ "package.json": `{"dependencies":{"a":"1"}}`, "package-lock.json": "{}", "bin/npm": `#!/bin/sh\necho '${JSON.stringify(answer)}'\n` });
      chmodSync(path.join(folder, "bin/npm"), 0o755);
      return checkWith({ ...process.env, PATH: `${path.join(folder, "bin")}:${process.env.PATH}` }, folder);
    };
    const [serious, mild, clean, unknown] = await Promise.all([
      auditSays({ vulnerabilities: { a: { name: "a", severity: "critical" }, b: { name: "b", severity: "low" } } }),
      auditSays({ vulnerabilities: { b: { name: "b", severity: "moderate" } } }),
      auditSays({ vulnerabilities: {} }),
      auditSays({ error: { summary: "連不上" } }),
    ]);
    assert.equal(serious.code, 1);
    assert.match(failures("A3", serious.output), /：a（critical）\n/);
    assert.match(serious.output, /建議 {2}A3 .*：b（low）\n/);
    assert.equal(mild.code, 0, mild.output);
    assert.match(mild.output, /建議 {2}A3 .*：b（moderate）\n/);
    assert.equal(clean.code, 0, clean.output);
    assert.doesNotMatch(clean.output, /A3 {2}/);
    assert.equal(unknown.code, 1);
    assert.match(failures("A3", unknown.output), /查不到套件漏洞的資料/);
  });

  it("專案自己的指令失敗時，指出是哪一個", async () => {
    const { code, output } = await check(
      project({ "package.json": JSON.stringify({ scripts: { test: "echo 算錯了 && exit 1", lint: "exit 0", build: "exit 1" } }), "node_modules/.keep": "" }),
    );
    assert.equal(code, 1);
    assert.match(failures("V5", output), /│ 算錯了[\s\S]*npm run test/);
    assert.match(failures("V5", output), /npm run build/);
    assert.doesNotMatch(output, /npm run lint/);
    assert.match(output, /沒有找到網頁/);
  });

  it("準則裡標著 ./check 的規則，就是這個工具檢查的規則", () => {
    const guidelines = readFileSync(path.join(import.meta.dirname, "../../docs/code-guidelines.md"), "utf8");
    const marked = guidelines.split(/^### /m).filter((rule) => rule.includes("\n**`./check`**：")).map((rule) => rule.slice(0, 2));
    assert.deepEqual(marked, [...new Set([...sourceRules, ...pageRules])].sort(byLayer));
  });

  it("被中斷時，專案的指令也跟著停", async () => {
    const folder = project({ "package.json": JSON.stringify({ scripts: { test: "echo $$ > pid; sleep 30; true" } }), "node_modules/.keep": "" });
    const child = spawn(process.execPath, [path.join(import.meta.dirname, "check.ts"), folder]);
    const ended = new Promise((resolve) => child.on("close", resolve));
    while (!existsSync(path.join(folder, "pid"))) await wait(100);
    child.kill();
    assert.equal(await ended, 143);
    await wait(500);
    const pid = Number(readFileSync(path.join(folder, "pid"), "utf8"));
    assert.throws(() => process.kill(pid, 0), "指令還在跑");
  });
});
