import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { chromium, type Browser, type BrowserContextOptions, type Page } from "playwright";
import { excuse, type Problem } from "./problem.ts";

export const pageRules = ["S3", "F5", "U5", "U6", "U8"];

const require = createRequire(import.meta.url);
const axeScript = await readFile(require.resolve("axe-core/axe.min.js"), "utf8");
const axeChinese = JSON.parse(await readFile(require.resolve("axe-core/locales/zh_TW.json"), "utf8"));

const phone: BrowserContextOptions = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const desktop: BrowserContextOptions = { viewport: { width: 1280, height: 800 } };
const narrow: BrowserContextOptions = { viewport: { width: 320, height: 640 } };

/** 放進每個頁面裡：用 #id 或 .class 稱呼一個元素，讓人找得到它。 */
const nameElement = `window.lifeName = (element) =>
  element.tagName.toLowerCase() + (element.id ? "#" + element.id : element.classList[0] ? "." + element.classList[0] : "")`;
type InPage = { lifeName(element: Element): string; lifeSpeed: { paint: number; shift: number; worst: number; moved: string } };

/** Claude 的雲端環境內建這個瀏覽器；其他地方用 Playwright 自己裝的。 */
const preinstalled = "/opt/pw-browsers/chromium";

/** 打開每個頁面，用手機和電腦的尺寸檢查，截圖存進 shots。 */
export async function checkPages(site: string, pages: string[], shots: string): Promise<Problem[]> {
  await mkdir(shots, { recursive: true });
  await writeFile(path.join(shots, ".gitignore"), "*\n"); // 截圖不進 git，也不必改專案的 .gitignore
  const browser = await chromium.launch(existsSync(preinstalled) ? { executablePath: preinstalled } : {});
  try {
    const found: Problem[] = [];
    for (const page of pages) {
      const url = new URL(page, site).href;
      const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (!response.ok) {
        found.push({ rule: "F5", where: page, what: `頁面載入失敗（${response.status}）`, fix: "確認路徑和檔名" });
        continue;
      }
      const comments = (await response.text()).match(/<!--.*?-->/gs)?.join("\n") ?? "";
      const name = fileName(page.replace(/\.html$/, "")) || "index";
      const [onPhone, onDesktop, overflow] = await Promise.all([
        inspect(browser, url, phone, `${page}（手機）`, path.join(shots, `${name}-phone.png`)),
        inspect(browser, url, desktop, `${page}（電腦）`, path.join(shots, `${name}-desktop.png`)),
        findOverflow(browser, url, page),
      ]);
      const problems = [...onPhone.problems, ...onDesktop.problems, ...overflow];
      // 量速度時少一點東西搶 CPU，所以等上面的跑完。
      problems.push(...(await measureSpeed(browser, url, page)));
      if (onPhone.outside.length > 0) problems.push(...(await hangOutside(browser, url, page, onPhone.outside)));
      // 畫面的問題對不到某一行程式，不照做的理由寫在 HTML 註解裡。
      found.push(...problems.map((problem) => excuse(problem, comments)));
    }
    return found;
  } finally {
    await browser.close();
  }
}

/** 把路徑變成可以當檔名的字，保留中文。 */
export const fileName = (location: string) => location.replace(/[\\/:?#.]+/g, "-").replace(/^-|-$/g, "");

/** 開一個乾淨的分頁。別人的主機一律擋掉（或讓它卡住），結果才不受網路影響，也順便確認少了它還能用。 */
async function open(browser: Browser, url: string, options: BrowserContextOptions, outsideHosts: "block" | "hang" = "block") {
  const context = await browser.newContext({ locale: "zh-TW", serviceWorkers: "block", ...options });
  const own = new URL(url).origin;
  const outside = new Set<string>();
  await context.route(
    ({ origin, protocol }) => origin !== own && protocol.startsWith("http"),
    (route) => {
      outside.add(new URL(route.request().url()).host);
      if (outsideHosts === "block") return route.abort();
    },
  );
  await context.addInitScript(nameElement);
  const page = await context.newPage();
  const errors = new Set<string>();
  page.on("pageerror", (error) => errors.add(error.message.split("\n")[0]!));
  page.on("console", (message) => {
    const isOwn = message.location().url.startsWith(own);
    if (message.type() === "error" && isOwn && !message.text().startsWith("Failed to load resource")) errors.add(message.text());
  });
  page.on("response", (response) => {
    const { origin, pathname } = new URL(response.url());
    if (origin === own && response.status() >= 400 && pathname !== "/favicon.ico") errors.add(`${pathname} 載入失敗（${response.status()}）`);
  });
  return { context, page, errors, outside };
}

/** 打開頁面，等到它安靜下來：載入完，而且沒有新的連線。 */
async function visit(page: Page, url: string) {
  await page.goto(url, { waitUntil: "load", timeout: 60_000 });
  await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {
    // 一直保持連線的頁面不會安靜，等滿 10 秒就往下做
  });
}

/** F5 執行錯誤、U5 無障礙和按鈕大小，並截圖。 */
async function inspect(browser: Browser, url: string, options: BrowserContextOptions, where: string, shot: string) {
  const { context, page, errors, outside } = await open(browser, url, options);
  await visit(page, url);
  await page.waitForTimeout(300); // 等淡入之類的動畫結束
  await page.screenshot({ path: shot });

  const problems: Problem[] = [...errors].map((what) => ({ rule: "F5", where, what, fix: "頁面一打開就出錯，先修這個" }));

  await page.evaluate(axeScript);
  const violations = await page.evaluate(async (locale) => {
    const { axe } = window as unknown as { axe: typeof import("axe-core") };
    axe.configure({ locale });
    const { violations } = await axe.run(document, {
      runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"],
      resultTypes: ["violations"],
    });
    return violations.map(({ id, help, nodes }) => ({
      help,
      count: nodes.length,
      example: nodes[0]!.target.join(" "),
      contrast: id === "color-contrast" ? (nodes[0]!.any[0]?.data as { contrastRatio: number; expectedContrastRatio: string }) : null,
    }));
  }, axeChinese);
  for (const { help, count, example, contrast } of violations) {
    const detail = contrast ? `：現在 ${contrast.contrastRatio}:1，需要 ${contrast.expectedContrastRatio}` : "";
    problems.push({ rule: "U5", where, what: `${help}${detail}（${count} 處，例如 ${example}）`, fix: "照說明修正，再跑一次確認" });
  }

  if (options.isMobile) {
    const small = await page.evaluate(() => {
      const touchable = "a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=tab],[role=switch],[onclick]";
      return [...document.querySelectorAll<HTMLElement>(touchable)].flatMap((element) => {
        const isTextLink = element.matches("a") && getComputedStyle(element).display === "inline";
        if (isTextLink || !element.checkVisibility()) return [];
        // 點標籤文字也算點到它，所以兩個裡面取比較好點的那個。
        const label = (element as HTMLInputElement).labels?.[0];
        const [size] = [element, label ?? element]
          .map((one) => one.getBoundingClientRect())
          .sort((a, b) => Math.min(b.width, b.height) - Math.min(a.width, a.height));
        if (!size || size.width === 0 || Math.min(size.width, size.height) >= 44) return [];
        const text = (label ?? element).textContent?.trim() || element.ariaLabel || (window as unknown as InPage).lifeName(element);
        return [`「${text.slice(0, 12)}」${Math.round(size.width)}×${Math.round(size.height)}`];
      });
    });
    if (small.length > 0) {
      problems.push({ rule: "U5", where, what: `${small.length} 個可以點的東西小於 44×44：${small.slice(0, 3).join("、")}`, fix: "把按鈕或它的留白加大", advice: true });
    }
  }
  await context.close();
  return { problems, outside: [...outside] };
}

/** U8：在最窄的手機上，內容不能超出畫面。 */
async function findOverflow(browser: Browser, url: string, where: string): Promise<Problem[]> {
  const { context, page } = await open(browser, url, narrow);
  await visit(page, url);
  const { extra, culprits } = await page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const culprits = [...document.body.querySelectorAll<HTMLElement>("*")]
      .filter((element) => element.getBoundingClientRect().right > width + 1 && element.checkVisibility())
      .map((element) => (window as unknown as InPage).lifeName(element));
    return { extra: document.documentElement.scrollWidth - width, culprits: [...new Set(culprits)].slice(0, 3) };
  });
  await context.close();
  if (extra <= 1) return [];
  return [{ rule: "U8", where: `${where}（寬 320）`, what: `內容超出畫面 ${extra} px：${culprits.join("、")}`, fix: "讓它換行、縮小，或在自己的區塊裡捲動" }];
}

/** U6：模擬普通手機（CPU 慢 4 倍、慢速 4G，數值同 Lighthouse 的手機設定）量載入速度。 */
async function measureSpeed(browser: Browser, url: string, where: string): Promise<Problem[]> {
  // 每次的結果會有一點不同，所以載入兩次。要一次接一次：同時載入會互相拖慢，連跳動都會漏掉。
  const one = await loadOnSlowPhone(browser, url);
  const two = await loadOnSlowPhone(browser, url);
  const paint = Math.min(one.paint, two.paint); // 電腦忙只會讓數字變慢，所以看比較快的那次
  const { shift, moved } = one.shift > two.shift ? one : two; // 只要跳過一次，就有使用者會遇到
  const found: Problem[] = [];
  if (paint > 2500) {
    found.push({ rule: "U6", where, what: `主要內容 ${(paint / 1000).toFixed(1)} 秒才出現，標準是 2.5 秒（共載入 ${one.kilobytes} KB）`, fix: "先顯示文字和版面，圖片壓縮，用不到的程式延後載入" });
  }
  if (shift > 0.1) {
    found.push({ rule: "U6", where, what: `載入時畫面會跳動，位移分數 ${shift.toFixed(2)}，標準是 0.1，跳最多的是 ${moved}`, fix: "晚出現的內容先留好位置，圖片先寫好寬高" });
  }
  return found;
}

async function loadOnSlowPhone(browser: Browser, url: string) {
  const { context, page } = await open(browser, url, phone);
  await page.addInitScript(() => {
    const speed = { paint: 0, shift: 0, worst: 0, moved: "" };
    Object.assign(window, { lifeSpeed: speed });
    new PerformanceObserver((list) => {
      for (const { startTime } of list.getEntries()) speed.paint = startTime;
    }).observe({ type: "largest-contentful-paint", buffered: true });
    new PerformanceObserver((list) => {
      for (const { value, sources } of list.getEntries() as unknown as { value: number; sources: { node: Node | null }[] }[]) {
        speed.shift += value;
        const moved = sources.map(({ node }) => node).find((node) => node instanceof Element);
        if (value > speed.worst && moved) Object.assign(speed, { worst: value, moved: (window as unknown as InPage).lifeName(moved) });
      }
    }).observe({ type: "layout-shift", buffered: true });
  });
  const devtools = await context.newCDPSession(page);
  await devtools.send("Network.enable");
  await devtools.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: 562.5,
    downloadThroughput: (1.6 * 1024 * 1024 * 0.9) / 8,
    uploadThroughput: (750 * 1024 * 0.9) / 8,
  });
  await devtools.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  let bytes = 0;
  devtools.on("Network.loadingFinished", ({ encodedDataLength }) => (bytes += encodedDataLength));
  const start = Date.now();
  await visit(page, url);
  // 至少看滿 3.5 秒，才不會漏掉用計時器慢慢顯示的內容。
  await page.waitForTimeout(Math.max(500, 3500 - (Date.now() - start)));
  const speed = await page.evaluate(() => {
    const { lifeSpeed } = window as unknown as InPage;
    // 整頁都是 canvas 的遊戲沒有「主要內容」這個數字，改用第一次畫出東西的時間。
    const firstPaint = performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? performance.now();
    return { ...lifeSpeed, paint: lifeSpeed.paint || firstPaint };
  });
  await context.close();
  return { ...speed, kilobytes: Math.round(bytes / 1024) };
}

/** S3：別人的主機完全沒有回應時，畫面還是要出得來。 */
async function hangOutside(browser: Browser, url: string, where: string, hosts: string[]): Promise<Problem[]> {
  const { context, page } = await open(browser, url, phone, "hang");
  await page.goto(url, { waitUntil: "commit" });
  const hasPainted = await page
    .waitForFunction(() => performance.getEntriesByName("first-contentful-paint").length > 0, null, { timeout: 4000, polling: 100 })
    .then(() => true)
    .catch(() => false); // 逾時就是畫面一直沒出現
  await context.close();
  if (hasPainted) return [];
  return [{ rule: "S3", where, what: `${hosts.join("、")} 沒有回應時，整個畫面是空白的`, fix: "把字型或程式放進專案裡；一定要用外部的，就改成不擋住畫面的載入方式" }];
}
