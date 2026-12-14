#!/usr/bin/env node
/**
 * 硬编码中文扫描器（开发期检查，不参与打包）。
 *
 * 只统计「会显示给用户」的中文，不统计注释：
 *  - JSX 文本节点
 *  - JSX 字符串属性（title / aria-label / placeholder / alt ...）
 *  - 常见 UI 对象字段（label / title / desc / hint / message ...）
 *  - 已知会直接展示文案的函数调用（showVideoOsd / onFeedback / setToast ...）
 *  - JSX 表达式里的模板字符串 / 字符串字面量
 *
 * 用法：
 *   node scripts/i18n-audit.mjs            # 全量报告
 *   node scripts/i18n-audit.mjs --check    # 超过预算时退出码 1（CI / 提交前）
 *   node scripts/i18n-audit.mjs --file src/components/SettingsModal.tsx
 */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import ts from "typescript";

const ROOT = path.resolve(import.meta.dirname, "..");
const SRC = path.join(ROOT, "src");
const CJK = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;

const UI_FIELDS = new Set([
  "label",
  "title",
  "desc",
  "description",
  "hint",
  "message",
  "text",
  "placeholder",
  "tooltip",
  "ariaLabel",
  "subtitle",
  "caption",
  "body",
]);

const UI_CALLS = new Set([
  "showVideoOsd",
  "onFeedback",
  "setToast",
  "showToast",
  "pushToast",
  "toast",
  "notify",
  "alert",
  "confirm",
  "setError",
  "setStatus",
  "setMessage",
]);

const EXEMPT_FILES = new Set([
  "src/lib/i18n.ts",
  "src/lib/__tests__/i18n.test.ts",
]);

/** @param {string} text */
function hasCjk(text) {
  return CJK.test(text);
}

/** @param {ts.Node} node */
function lineOf(node) {
  const sf = node.getSourceFile();
  const pos = sf.getLineAndCharacterOfPosition(node.getStart(sf));
  return pos.line + 1;
}

/**
 * @param {string} file
 * @returns {{ line: number, kind: string, text: string }[]}
 */
function scanFile(file) {
  const source = fs.readFileSync(file, "utf8");
  const sf = ts.createSourceFile(
    file,
    source,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const hits = [];

  /** @param {ts.Node} node @param {string} kind @param {string} text */
  const add = (node, kind, text) => {
    const trimmed = text.replace(/\s+/g, " ").trim();
    if (trimmed && hasCjk(trimmed)) hits.push({ line: lineOf(node), kind, text: trimmed });
  };

  /** @param {ts.Node} node */
  const visit = (node) => {
    if (ts.isJsxText(node)) {
      add(node, "jsx-text", node.getText(sf));
    } else if (ts.isJsxAttribute(node)) {
      const name = node.name.getText(sf);
      const init = node.initializer;
      if (init && ts.isStringLiteral(init)) {
        add(init, `attr:${name}`, init.text);
      }
    } else if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      const parent = node.parent;
      if (ts.isJsxExpression(parent) && parent.parent && ts.isJsxAttribute(parent.parent)) {
        add(node, `attr:${parent.parent.name.getText(sf)}`, node.text);
      } else if (ts.isPropertyAssignment(parent) && parent.name && ts.isIdentifier(parent.name)) {
        const field = parent.name.text;
        if (UI_FIELDS.has(field)) add(node, `field:${field}`, node.text);
      } else if (ts.isCallExpression(parent)) {
        const callee = parent.expression.getText(sf);
        const short = callee.split(".").pop() ?? callee;
        if (UI_CALLS.has(short)) add(node, `call:${short}`, node.text);
      }
    } else if (ts.isTemplateExpression(node)) {
      const parent = node.parent;
      if (ts.isJsxExpression(parent) && parent.parent && ts.isJsxAttribute(parent.parent)) {
        add(node, `attr:${parent.parent.name.getText(sf)}`, node.getText(sf));
      } else if (ts.isPropertyAssignment(parent) && parent.name && ts.isIdentifier(parent.name)) {
        const field = parent.name.text;
        if (UI_FIELDS.has(field)) add(node, `field:${field}`, node.getText(sf));
      } else if (ts.isCallExpression(parent)) {
        const callee = parent.expression.getText(sf);
        const short = callee.split(".").pop() ?? callee;
        if (UI_CALLS.has(short)) add(node, `call:${short}`, node.getText(sf));
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return hits;
}

/** @param {string} dir @returns {string[]} */
function walk(dir) {
  /** @type {string[]} */
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "__tests__" || entry.name === "node_modules") continue;
      out.push(...walk(full));
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

const args = process.argv.slice(2);
const checkMode = args.includes("--check");
const fileArgIdx = args.indexOf("--file");
const onlyFile = fileArgIdx >= 0 ? path.resolve(ROOT, args[fileArgIdx + 1]) : null;

const files = (onlyFile ? [onlyFile] : walk(SRC)).filter((f) => {
  const rel = path.relative(ROOT, f).replace(/\\/g, "/");
  return !EXEMPT_FILES.has(rel) && !rel.includes("/__tests__/");
});

let total = 0;
const rows = [];
for (const file of files) {
  const hits = scanFile(file);
  if (!hits.length) continue;
  total += hits.length;
  rows.push({ file: path.relative(ROOT, file).replace(/\\/g, "/"), hits });
}
rows.sort((a, b) => b.hits.length - a.hits.length);

for (const row of rows) {
  console.log(`\n${row.file}  (${row.hits.length})`);
  for (const hit of row.hits) {
    console.log(`  ${String(hit.line).padStart(5)}  ${hit.kind.padEnd(18)} ${hit.text.slice(0, 120)}`);
  }
}
console.log(`\n合计：${rows.length} 个文件，${total} 处硬编码中文。`);

// 预算随迁移进度收紧；新增硬编码超过预算时 --check 失败。
const BUDGET = Number(process.env.I18N_BUDGET ?? "0");
if (checkMode && total > BUDGET) {
  console.error(`\n[i18n] 硬编码中文 ${total} 处，超过预算 ${BUDGET}。`);
  process.exit(1);
}
