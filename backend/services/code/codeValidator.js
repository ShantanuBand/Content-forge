import { spawn } from "child_process";
import fs from "fs/promises";
import os from "os";
import path from "path";
import vm from "vm";
import { createRequire } from "module";
import { env } from "../../config/env.js";

const require = createRequire(import.meta.url);
const ts = require("typescript");

const MAX_OUTPUT_BYTES = 16 * 1024; // 16 KB cap
const DISCLAIMER =
  "Runtime execution verifies only that the snippet ran without uncaught errors in an isolated sandbox; it does not prove full logical correctness.";

export const CODE_STATUS = {
  NOT_VALIDATED: "not_validated",
  SYNTAX_VALID: "syntax_valid",
  EXECUTION_PASSED: "execution_passed",
  EXECUTION_FAILED: "execution_failed",
  UNSUPPORTED_LANGUAGE: "unsupported_language",
  MANUAL_VERIFICATION_REQUIRED: "manual_verification_required"
};

/**
 * Extracts fenced code blocks from Markdown text.
 */
export function extractCodeBlocks(markdown = "") {
  const blocks = [];
  const regex = /```([a-zA-Z0-9_+-]*)\r?\n([\s\S]*?)```/g;
  let match;
  let index = 0;

  while ((match = regex.exec(markdown)) !== null) {
    const language = (match[1] || "text").trim().toLowerCase();
    const code = match[2].replace(/\n$/, "");
    blocks.push({
      blockIndex: index,
      language,
      code
    });
    index += 1;
  }
  return blocks;
}

function normalizeLanguage(lang = "") {
  const l = lang.trim().toLowerCase();
  if (["js", "javascript", "node", "mjs", "cjs"].includes(l)) return "javascript";
  if (["py", "python", "python3"].includes(l)) return "python";
  if (["ts", "typescript", "tsx"].includes(l)) return "typescript";
  if (l === "json") return "json";
  return l || "text";
}

function runSubprocess(command, args, { cwd, timeoutMs, stdinText = "" }) {
  return new Promise((resolve) => {
    const started = Date.now();
    let stdout = "";
    let stderr = "";
    let truncated = false;
    let timedOut = false;

    const child = spawn(command, args, {
      cwd,
      env: process.env.PATH ? { PATH: process.env.PATH } : {}, // Scrubbed environment: zero secrets exposed, PATH kept for Python/Node lookup
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true
    });

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);

    child.stdout.on("data", (chunk) => {
      if (stdout.length < MAX_OUTPUT_BYTES) {
        stdout += chunk.toString("utf8").slice(0, MAX_OUTPUT_BYTES - stdout.length);
      } else {
        truncated = true;
      }
    });

    child.stderr.on("data", (chunk) => {
      if (stderr.length < MAX_OUTPUT_BYTES) {
        stderr += chunk.toString("utf8").slice(0, MAX_OUTPUT_BYTES - stderr.length);
      } else {
        truncated = true;
      }
    });

    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({
        exitCode: -1,
        stdout,
        stderr: err.message,
        timedOut: false,
        durationMs: Date.now() - started
      });
    });

    child.on("close", (code) => {
      clearTimeout(timer);
      if (truncated) {
        stdout += "\n[output truncated at 16KB limit]";
      }
      resolve({
        exitCode: code ?? (timedOut ? 137 : 1),
        stdout: stdout.trim(),
        stderr: timedOut
          ? `Execution timed out after ${timeoutMs}ms (terminated)`
          : stderr.trim(),
        timedOut,
        durationMs: Date.now() - started
      });
    });

    if (stdinText) {
      child.stdin.write(stdinText);
    }
    child.stdin.end();
  });
}

function validateJavaScriptSyntax(code) {
  try {
    // Wrap in async function or direct script check
    new vm.Script(code, { filename: "snippet.js" });
    return { valid: true, error: "" };
  } catch (err) {
    return { valid: false, error: err.message };
  }
}

async function executeJavaScriptSandbox(code) {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "cf-js-"));
  try {
    const runnerPath = path.join(tempDir, "runner.cjs");
    const snippetPath = path.join(tempDir, "snippet.js");

    // Hardened CJS wrapper: restricts Module._load, disables network/fs/process.env
    const runnerSource = `
const Module = require("module");
const path = require("path");
const fs = require("fs");
const vm = require("vm");
const code = fs.readFileSync(path.join(__dirname, "snippet.js"), "utf8");

const ALLOWED_MODULES = new Set(["util", "assert", "crypto", "url", "querystring", "buffer", "events", "stream"]);
const origLoad = Module._load;
Module._load = function(request, parent, isMain) {
  if (!ALLOWED_MODULES.has(request)) {
    throw new Error("Sandbox policy: module '" + request + "' is blocked");
  }
  return origLoad.apply(this, arguments);
};

// Scrub process capabilities
try { Object.defineProperty(process, "env", { value: Object.freeze({}), writable: false }); } catch {}
try { delete globalThis.fetch; } catch {}
try { delete globalThis.WebSocket; } catch {}
process.kill = () => { throw new Error("Sandbox policy: process.kill is disabled"); };
process.dlopen = () => { throw new Error("Sandbox policy: native addons disabled"); };

const script = new vm.Script(code, { filename: "snippet.js" });
script.runInThisContext({ timeout: ${env.CODE_EXEC_TIMEOUT_MS} });
`;

    await Promise.all([
      fs.writeFile(runnerPath, runnerSource, "utf8"),
      fs.writeFile(snippetPath, code, "utf8")
    ]);

    const res = await runSubprocess(
      process.execPath,
      [
        "--experimental-permission",
        `--allow-fs-read=${tempDir}`,
        `--max-old-space-size=${env.CODE_EXEC_MAX_MEMORY_MB}`,
        runnerPath
      ],
      { cwd: tempDir, timeoutMs: env.CODE_EXEC_TIMEOUT_MS + 400 }
    );

    return res;
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}

async function runPythonSubprocess(args, options) {
  const res = await runSubprocess("python", args, options);
  if (res.exitCode === -1 && /ENOENT/i.test(res.stderr || "")) {
    return runSubprocess("python3", args, options);
  }
  return res;
}

async function validatePythonSyntax(code) {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "cf-pysyn-"));
  try {
    const checker = "import ast, sys; ast.parse(sys.stdin.read())";
    const res = await runPythonSubprocess(["-I", "-S", "-c", checker], {
      cwd: tempDir,
      timeoutMs: 2500,
      stdinText: code
    });
    if (res.exitCode === 0) {
      return { valid: true, error: "" };
    }
    return { valid: false, error: res.stderr || "Python syntax error" };
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}

async function executePythonSandbox(code) {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "cf-py-"));
  try {
    const runnerPath = path.join(tempDir, "runner.py");
    const snippetPath = path.join(tempDir, "snippet.py");

    const runnerSource = `
import builtins, sys

BLOCKED_MODULES = {
    "os", "sys", "subprocess", "socket", "http", "urllib", "requests",
    "shutil", "pathlib", "ctypes", "importlib", "multiprocessing",
    "threading", "pty", "fcntl", "resource", "signal", "webbrowser", "tempfile"
}

orig_import = builtins.__import__
def safe_import(name, globals=None, locals=None, fromlist=(), level=0):
    root = name.split(".")[0]
    if root in BLOCKED_MODULES:
        raise ImportError(f"Sandbox policy: module '{name}' is blocked")
    return orig_import(name, globals, locals, fromlist, level)

def blocked_open(*args, **kwargs):
    raise PermissionError("Sandbox policy: filesystem access via open() is disabled")

builtins.__import__ = safe_import
builtins.open = blocked_open

with orig_import("io").open(${JSON.stringify(snippetPath)}, "r", encoding="utf-8") as f:
    user_code = f.read()

safe_globals = {"__name__": "__main__", "__builtins__": builtins}
exec(compile(user_code, "snippet.py", "exec"), safe_globals, safe_globals)
`;

    await Promise.all([
      fs.writeFile(runnerPath, runnerSource, "utf8"),
      fs.writeFile(snippetPath, code, "utf8")
    ]);

    return await runPythonSubprocess(["-I", "-S", runnerPath], {
      cwd: tempDir,
      timeoutMs: env.CODE_EXEC_TIMEOUT_MS
    });
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}

function validateTypeScriptSyntax(code) {
  const sourceFile = ts.createSourceFile(
    "snippet.ts",
    code,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS
  );

  // Use transpileModule to catch syntax diagnostics cleanly
  const result = ts.transpileModule(code, {
    reportDiagnostics: true,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      strict: true
    }
  });

  const diagnostics = [
    ...(sourceFile.parseDiagnostics || []),
    ...(result.diagnostics || [])
  ];

  if (diagnostics.length > 0) {
    const messages = diagnostics.map((d) => {
      const msg = ts.flattenDiagnosticMessageText(d.messageText, "\n");
      if (d.file && typeof d.start === "number") {
        const pos = d.file.getLineAndCharacterOfPosition(d.start);
        return `Line ${pos.line + 1}, Col ${pos.character + 1}: ${msg}`;
      }
      return msg;
    });
    return { valid: false, error: messages.join("; ") };
  }

  return { valid: true, error: "" };
}

/**
 * Validates and optionally executes a single code block in an isolated sandbox.
 */
export async function validateCodeSnippet({
  code = "",
  language = "text",
  blockIndex = 0
}) {
  const normalizedLang = normalizeLanguage(language);
  const started = Date.now();

  if (!code || !code.trim()) {
    return {
      blockIndex,
      language: normalizedLang,
      code,
      status: CODE_STATUS.NOT_VALIDATED,
      syntaxValid: false,
      stdout: "",
      stderr: "Empty code block",
      exitCode: null,
      durationMs: 0,
      errorMessage: "Empty code block",
      disclaimer: DISCLAIMER
    };
  }

  // 1. JSON
  if (normalizedLang === "json") {
    try {
      JSON.parse(code);
      return {
        blockIndex,
        language: "json",
        code,
        status: CODE_STATUS.SYNTAX_VALID,
        syntaxValid: true,
        stdout: "Valid JSON",
        stderr: "",
        exitCode: 0,
        durationMs: Date.now() - started,
        errorMessage: "",
        disclaimer: DISCLAIMER
      };
    } catch (err) {
      return {
        blockIndex,
        language: "json",
        code,
        status: CODE_STATUS.EXECUTION_FAILED,
        syntaxValid: false,
        stdout: "",
        stderr: err.message,
        exitCode: 1,
        durationMs: Date.now() - started,
        errorMessage: `Invalid JSON: ${err.message}`,
        disclaimer: DISCLAIMER
      };
    }
  }

  // 2. TypeScript (syntax validation only)
  if (normalizedLang === "typescript") {
    const syntax = validateTypeScriptSyntax(code);
    if (!syntax.valid) {
      return {
        blockIndex,
        language: "typescript",
        code,
        status: CODE_STATUS.EXECUTION_FAILED,
        syntaxValid: false,
        stdout: "",
        stderr: syntax.error,
        exitCode: 1,
        durationMs: Date.now() - started,
        errorMessage: syntax.error,
        disclaimer: DISCLAIMER
      };
    }
    return {
      blockIndex,
      language: "typescript",
      code,
      status: CODE_STATUS.SYNTAX_VALID,
      syntaxValid: true,
      stdout: "TypeScript syntax valid (runtime execution disabled for TypeScript; syntax-only verification)",
      stderr: "",
      exitCode: 0,
      durationMs: Date.now() - started,
      errorMessage: "",
      disclaimer: DISCLAIMER
    };
  }

  // 3. JavaScript
  if (normalizedLang === "javascript") {
    const syntax = validateJavaScriptSyntax(code);
    if (!syntax.valid) {
      return {
        blockIndex,
        language: "javascript",
        code,
        status: CODE_STATUS.EXECUTION_FAILED,
        syntaxValid: false,
        stdout: "",
        stderr: syntax.error,
        exitCode: 1,
        durationMs: Date.now() - started,
        errorMessage: `SyntaxError: ${syntax.error}`,
        disclaimer: DISCLAIMER
      };
    }

    if (!env.ENABLE_CODE_EXECUTION) {
      return {
        blockIndex,
        language: "javascript",
        code,
        status: CODE_STATUS.SYNTAX_VALID,
        syntaxValid: true,
        stdout: "Syntax valid (runtime execution disabled by server security configuration)",
        stderr: "",
        exitCode: 0,
        durationMs: Date.now() - started,
        errorMessage: "",
        disclaimer: DISCLAIMER
      };
    }

    const execRes = await executeJavaScriptSandbox(code);
    const passed = execRes.exitCode === 0 && !execRes.timedOut;
    return {
      blockIndex,
      language: "javascript",
      code,
      status: passed ? CODE_STATUS.EXECUTION_PASSED : CODE_STATUS.EXECUTION_FAILED,
      syntaxValid: true,
      stdout: execRes.stdout,
      stderr: execRes.stderr,
      exitCode: execRes.exitCode,
      durationMs: execRes.durationMs,
      errorMessage: passed ? "" : execRes.stderr || "JavaScript execution failed",
      disclaimer: DISCLAIMER
    };
  }

  // 4. Python
  if (normalizedLang === "python") {
    const syntax = await validatePythonSyntax(code);
    if (!syntax.valid) {
      return {
        blockIndex,
        language: "python",
        code,
        status: CODE_STATUS.EXECUTION_FAILED,
        syntaxValid: false,
        stdout: "",
        stderr: syntax.error,
        exitCode: 1,
        durationMs: Date.now() - started,
        errorMessage: syntax.error,
        disclaimer: DISCLAIMER
      };
    }

    if (!env.ENABLE_CODE_EXECUTION) {
      return {
        blockIndex,
        language: "python",
        code,
        status: CODE_STATUS.SYNTAX_VALID,
        syntaxValid: true,
        stdout: "Syntax valid (runtime execution disabled by server security configuration)",
        stderr: "",
        exitCode: 0,
        durationMs: Date.now() - started,
        errorMessage: "",
        disclaimer: DISCLAIMER
      };
    }

    const execRes = await executePythonSandbox(code);
    const passed = execRes.exitCode === 0 && !execRes.timedOut;
    return {
      blockIndex,
      language: "python",
      code,
      status: passed ? CODE_STATUS.EXECUTION_PASSED : CODE_STATUS.EXECUTION_FAILED,
      syntaxValid: true,
      stdout: execRes.stdout,
      stderr: execRes.stderr,
      exitCode: execRes.exitCode,
      durationMs: execRes.durationMs,
      errorMessage: passed ? "" : execRes.stderr || "Python execution failed",
      disclaimer: DISCLAIMER
    };
  }

  // 5. Unsupported / manual verification languages (e.g. C++, Rust, Go, Bash, SQL)
  return {
    blockIndex,
    language: normalizedLang,
    code,
    status: CODE_STATUS.UNSUPPORTED_LANGUAGE,
    syntaxValid: false,
    stdout: "",
    stderr: "",
    exitCode: null,
    durationMs: Date.now() - started,
    errorMessage: `Automated execution for '${normalizedLang}' is not enabled in this sandbox. Manual verification required.`,
    disclaimer: DISCLAIMER
  };
}

export async function validateMarkdownCodeBlocks(markdown = "") {
  const blocks = extractCodeBlocks(markdown);
  const results = [];
  for (const block of blocks) {
    results.push(await validateCodeSnippet(block));
  }
  return results;
}
