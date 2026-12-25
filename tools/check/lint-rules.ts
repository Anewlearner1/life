import { existsSync } from "node:fs";
import path from "node:path";
import type { Linter, Rule } from "eslint";
import globals from "globals";
import { parser as tsParser } from "typescript-eslint";

/** 訊息分三段：準則編號、問題、修法。source.ts 會再拆開。 */
const message = (rule: string, what: string, fix: string) => [rule, what, fix].join("｜");

/** F5：空的 catch，以及 .catch(() => {})。裡面有寫註解就算說明過理由。 */
const noSilentCatch: Rule.RuleModule = {
  create(context) {
    const isSilent = (body: { type: string; body?: unknown }) =>
      body.type === "BlockStatement" &&
      (body.body as unknown[]).length === 0 &&
      context.sourceCode.getCommentsInside(body as never).length === 0;
    const report = (node: Rule.Node) =>
      context.report({
        node,
        message: message(
          "F5",
          "抓到錯誤卻什麼都不做，使用者和你都不會知道它失敗了",
          "處理它並告訴使用者；真的可以略過，就在裡面寫一行註解說明理由",
        ),
      });
    return {
      CatchClause(node) {
        if (isSilent(node.body)) report(node);
      },
      "CallExpression[callee.property.name='catch']"(node: Rule.Node) {
        const handler = node.type === "CallExpression" ? node.arguments[0] : undefined;
        if (handler && "body" in handler && isSilent(handler.body as never)) report(node);
      },
    };
  },
};

/** 每一種引用別的檔案的寫法：import、export … from、import()。 */
function eachImport(visit: (node: Rule.Node, source: string, isTypeOnly: boolean) => void): Rule.RuleListener {
  const look = (node: Rule.Node) => {
    const { source, importKind, exportKind } = node as { source?: { value?: unknown } | null; importKind?: string; exportKind?: string };
    if (typeof source?.value === "string") visit(node, source.value, importKind === "type" || exportKind === "type");
  };
  return { ImportDeclaration: look, ExportNamedDeclaration: look, ExportAllDeclaration: look, ImportExpression: look };
}

/** A1：核心規則只能引用其他核心規則和資料型別。 */
const coreStaysPure: Rule.RuleModule = {
  create: (context) =>
    eachImport((node, source, isTypeOnly) => {
      if (isTypeOnly || /(^|\/)(rules|schema)(\/|\.\w+$|$)/.test(source)) return;
      context.report({
        node,
        message: message("A1", `核心規則引用了 ${source}`, "核心規則只做計算；需要的東西由呼叫它的程式當參數傳進來"),
      });
    }),
};

/** A2：別的功能只能從入口引用。只管照準則分的資料夾（有 index 和 rules 或 schema），舊專案維持原本的架構。 */
const enterByIndex: Rule.RuleModule = {
  create: (context) =>
    eachImport((node, source) => {
      const steps = /^((?:\.\.\/)+)([^./][^/]*)\/(.+)$/.exec(source);
      if (!steps) return;
      const folder = path.resolve(path.dirname(context.physicalFilename), steps[1]!, steps[2]!);
      const has = (name: string) => ["ts", "tsx", "js", "mjs"].some((ext) => existsSync(path.join(folder, `${name}.${ext}`)));
      const isFeature = has("index") && (has("rules") || has("schema"));
      if (!isFeature || /^index(\.\w+)?$/.test(steps[3]!)) return;
      context.report({
        node,
        message: message("A2", `繞過 ${steps[2]} 的入口，直接引用裡面的檔案`, `從 ${steps[2]}/index 引用；那裡沒有的，就先公開出來`),
      });
    }),
};

/** V5：用到不存在的名字。好幾個 <script> 會共用變數，單看一個檔案判斷不出來，所以只查自成一體的程式。 */
const knownNames: Rule.RuleModule = {
  create: (context) => ({
    "Program:exit"() {
      const { ast, scopeManager } = context.sourceCode;
      const standsAlone = context.filename.endsWith("alone.js") || ast.body.some(({ type }) => /^(Import|Export)/.test(type));
      if (!standsAlone) return;
      for (const { identifier } of scopeManager.globalScope!.through) {
        const { parent } = identifier as unknown as { parent: { operator?: string } };
        if (parent.operator === "typeof") continue; // typeof 用在不存在的名字上不會出錯
        context.report({ node: identifier, message: message("V5", `用到不存在的名字 ${identifier.name}`, "改成正確的名字，或先宣告它") });
      }
    },
  }),
};

/** 讓 ESLint 讀得到寫在 HTML 裡的程式：把程式以外的字換成空白，行號就不會跑掉。 */
const inlineScripts: Linter.Processor = {
  meta: { name: "inline-scripts" },
  preprocess(text) {
    let code = text.replace(/[^\n]/g, " ");
    for (const { 1: attributes = "", 2: body = "", index } of text.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
      const isScript = !/\btype=/.test(attributes) || /\btype=["']?(module|text\/javascript)/.test(attributes);
      const start = text.indexOf(">", index) + 1;
      if (isScript) code = code.slice(0, start) + body + code.slice(start + body.length);
    }
    const sharesNames = /<script\b(?![^>]*\btype=["']?module)[^>]*\bsrc=/i.test(text);
    return [{ text: code, filename: sharesNames ? "shared.js" : "alone.js" }];
  },
  postprocess: (messages) => messages.flat(),
};

const outsideCore = "核心規則碰到畫面、網路或儲存，之後的手機 app 就不能直接拿去用";
const passItIn = "把它移到外層，結果當參數傳進來";

const life = { rules: { "no-silent-catch": noSilentCatch, "core-stays-pure": coreStaysPure, "enter-by-index": enterByIndex, "known-names": knownNames } };
const sources = ["**/*.{js,mjs,cjs,jsx,ts,tsx,mts}"];
const core = ["**/rules.{js,mjs,ts}", "**/rules/**/*.{js,mjs,ts}"];
const tests = ["**/*.{test,spec}.{js,mjs,jsx,ts,tsx}"];

export const lintRules: Linter.Config[] = [
  { ignores: ["**/{node_modules,dist,build,out,coverage,vendor,.next}/**", "**/*.min.js"] },
  {
    files: sources,
    plugins: { life },
    languageOptions: { globals: { ...globals.browser, ...globals.serviceworker, ...globals.node } },
    linterOptions: { reportUnusedDisableDirectives: "off" },
    rules: { "life/no-silent-catch": "error", "life/enter-by-index": "error" },
  },
  { files: ["**/*.html"], processor: inlineScripts },
  {
    files: ["**/*.{ts,tsx,mts}"],
    languageOptions: { parser: tsParser as Linter.Parser },
  },
  {
    // 沒有型別檢查的網頁，至少抓出寫錯名字的變數。
    files: ["**/*.{js,mjs,jsx}"],
    languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
    rules: { "life/known-names": "error", "no-dupe-keys": "error", "no-const-assign": "error", "no-unreachable": "error" },
  },
  {
    files: core,
    ignores: tests,
    rules: {
      "life/core-stays-pure": "error",
      "no-restricted-globals": [
        "error",
        ...["window", "document", "navigator", "localStorage", "sessionStorage", "indexedDB", "fetch", "crypto"].map(
          (name) => ({ name, message: message("A1", `${outsideCore}：${name}`, passItIn) }),
        ),
      ],
      "no-restricted-syntax": [
        "error",
        ...[
          "NewExpression[callee.name='Date'][arguments.length=0]",
          "CallExpression[callee.object.name='Date'][callee.property.name='now']",
          "CallExpression[callee.object.name='Math'][callee.property.name='random']",
        ].map((selector) => ({
          selector,
          message: message("A1", "核心規則自己拿時間或亂數，同樣的輸入會得到不同結果", passItIn),
        })),
      ],
    },
  },
  {
    files: tests,
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "MemberExpression[object.name=/^(test|it|describe)$/][property.name=/^(skip|only|todo)$/]",
          message: message("V5", "有測試被跳過，或只跑其中一個", "修好它；不需要的測試就刪掉"),
        },
      ],
    },
  },
];
