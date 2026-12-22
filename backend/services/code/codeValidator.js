import { spawn } from "child_process";
import fs from "fs/promises";
import fsSync from "fs";
import os from "os";
import path from "path";
import vm from "vm";
import { createRequire } from "module";
import { env } from "../../config/env.js";

const require = createRequire(import.meta.url);
const ts = require("typescript");

const MAX_OUTPUT_BYTES = 16 * 1024; // 16 KB cap
const DISCLAIMER =
  "Runtime execution verifies only that the snippet ran without uncaught errors in a restricted subprocess (NOT a microVM/container boundary); do not rely on it for hostile multi-tenant isolation. Disabled by default in production.";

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

/**
 * Constructs a minimal, explicitly allowlisted subprocess environment.
 * Never inherits process.env blindly (prevents leaking secrets such as JWT, DB, or AI keys)
 * while preserving trusted OS runtime lookup paths (PATH and Linux/macOS shared library paths).
 */
export function buildSandboxEnv(overrideEnv = null) {
  if (overrideEnv && typeof overrideEnv === "object") {
    return { ...overrideEnv };
  }
  const safeEnv = {
    LANG: "C.UTF-8",
    LC_ALL: "C.UTF-8",
    PYTHONUTF8: "1"
  };

  if (process.env.PATH) {
    safeEnv.PATH = process.env.PATH;
  } else if (process.platform !== "win32") {
    safeEnv.PATH = "/usr/local/bin:/usr/bin:/bin";
  }

  // Hosted toolcache Python builds (e.g. GitHub Actions) may rely on LD_LIBRARY_PATH for libpython3.11.so
  if (process.env.LD_LIBRARY_PATH) {
    safeEnv.LD_LIBRARY_PATH = process.env.LD_LIBRARY_PATH;
  }
  if (process.env.DYLD_LIBRARY_PATH) {
    safeEnv.DYLD_LIBRARY_PATH = process.env.DYLD_LIBRARY_PATH;
  }
  if (process.platform === "win32") {
    if (process.env.SYSTEMROOT) safeEnv.SYSTEMROOT = process.env.SYSTEMROOT;
    if (process.env.PATHEXT) safeEnv.PATHEXT = process.env.PATHEXT;
  }
  return safeEnv;
}

export function resolveExecutableFromPath(binName) {
  if (!binName) return null;
  if (path.isAbsolute(binName)) {
    return fsSync.existsSync(binName) ? binName : null;
  }
  const pathStr = process.env.PATH || (process.platform !== "win32" ? "/usr/local/bin:/usr/bin:/bin" : "");
  const dirs = pathStr.split(path.delimiter).filter(Boolean);
  const exts =
    process.platform === "win32"
      ? (process.env.PATHEXT || ".EXE;.CMD;.BAT").split(";").filter(Boolean)
      : [""];

  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = path.join(dir, binName.endsWith(ext) ? binName : `${binName}${ext}`);
      try {
        fsSync.accessSync(candidate, process.platform === "win32" ? fsSync.constants.F_OK : fsSync.constants.X_OK);
        return candidate;
      } catch {
        // continue searching PATH
      }
    }
  }
  return null;
}

export function getPythonCandidateCommands(configuredExecutable = env.PYTHON_EXECUTABLE) {
  if (configuredExecutable && configuredExecutable.trim()) {
    return [configuredExecutable.trim()];
  }
  const orderedNames = process.platform === "win32" ? ["python", "python3"] : ["python3", "python"];
  const resolved = [];
  const seen = new Set();

  for (const name of orderedNames) {
    const abs = resolveExecutableFromPath(name);
    const target = abs || name;
    if (!seen.has(target)) {
      seen.add(target);
      resolved.push(target);
    }
  }
  return resolved;
}

export function classifySandboxFailure({ stderr = "", spawnErrorCode = null, timedOut = false, exitCode = 0, isSyntax = false } = {}) {
  if (spawnErrorCode) return "spawn_error";
  if (timedOut) return "timeout";
  if (/error while loading shared libraries|libpython|dlopen|symbol lookup error|cannot open shared object file/i.test(stderr)) {
    return "shared_library_error";
  }
  if (isSyntax && exitCode !== 0) return "syntax_error";
  if (/PermissionError|Sandbox policy/i.test(stderr)) return "permission_error";
  if (exitCode !== 0) return "runtime_error";
  return null;
}

function runSubprocess(command, args, { cwd, timeoutMs, stdinText = "", sandboxEnv = null }) {
  return new Promise((resolve) => {
    const started = Date.now();
    let stdout = "";
    let stderr = "";
    let truncated = false;
    let timedOut = false;
    let settled = false;
    let spawnErrorCode = null;

    const child = spawn(command, args, {
      cwd,
      env: buildSandboxEnv(sandboxEnv),
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true
    });

    const timer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill("SIGKILL");
      } catch {
        // ignore if already exited
      }
    }, timeoutMs);

    const finish = ({ exitCode, signal = null }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (truncated) {
        stdout += "\n[output truncated at 16KB limit]";
      }
      resolve({
        command,
        args,
        cwd,
        exitCode,
        signal,
        spawnErrorCode,
        stdout: stdout.trim(),
        stderr: timedOut
          ? `Execution timed out after ${timeoutMs}ms (terminated)`
          : stderr.trim(),
        timedOut,
        durationMs: Date.now() - started
      });
    };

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
      spawnErrorCode = err.code || "SPAWN_ERROR";
      if (!stderr) stderr = err.message || spawnErrorCode;
      finish({ exitCode: -1, signal: null });
    });

    child.on("close", (code, signal) => {
      finish({
        exitCode: code ?? (timedOut ? 137 : 1),
        signal: signal || null
      });
    });

    if (stdinText && child.stdin) {
      child.stdin.write(stdinText);
    }
    child.stdin?.end();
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
try { if (typeof process.getBuiltinModule === "function") process.getBuiltinModule = () => { throw new Error("Sandbox policy: getBuiltinModule is disabled"); }; } catch {}
try { delete globalThis.fetch; } catch {}
try { delete globalThis.WebSocket; } catch {}
process.kill = () => { throw new Error("Sandbox policy: process.kill is disabled"); };
process.dlopen = () => { throw new Error("Sandbox policy: native addons disabled"); };

const script = new vm.Script(code, {
  filename: "snippet.js",
  importModuleDynamically: () => {
    throw new Error("Sandbox policy: dynamic import() is disabled");
  }
});
script.runInThisContext({ timeout: ${env.CODE_EXEC_TIMEOUT_MS} });
`;

    await Promise.all([
      fs.writeFile(runnerPath, runnerSource, "utf8"),
      fs.writeFile(snippetPath, code, "utf8")
    ]);

    const nodeMajor = parseInt((process.versions?.node || "20").split(".")[0], 10);
    const permissionFlag = nodeMajor >= 22 ? "--permission" : "--experimental-permission";

    const res = await runSubprocess(
      process.execPath,
      [
        permissionFlag,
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

let cachedPythonVersion = null;

async function getPythonVersion(executable, sandboxEnv = null) {
  if (!executable) return "unknown";
  if (cachedPythonVersion && cachedPythonVersion.exe === executable) {
    return cachedPythonVersion.version;
  }
  const res = await runSubprocess(executable, ["--version"], {
    cwd: os.tmpdir(),
    timeoutMs: 1500,
    sandboxEnv
  });
  const ver = (res.stdout || res.stderr || "unknown").trim();
  if (res.exitCode === 0 && ver) {
    cachedPythonVersion = { exe: executable, version: ver };
    return ver;
  }
  return "unknown";
}

function sanitizeArgsForDiagnostics(args = [], tempDir = "") {
  return args.map((a) => (tempDir && typeof a === "string" ? a.replace(tempDir, "<sandbox>") : a));
}

async function runPythonSubprocess(args, options = {}) {
  const { pythonExecutable = env.PYTHON_EXECUTABLE, sandboxEnv = null, ...spawnOpts } = options;
  const candidates = getPythonCandidateCommands(pythonExecutable);
  let lastRes = null;

  for (const cmd of candidates) {
    const res = await runSubprocess(cmd, args, { ...spawnOpts, sandboxEnv });
    lastRes = res;
    if (res.spawnErrorCode === "ENOENT") {
      continue;
    }
    const errType = classifySandboxFailure({
      stderr: res.stderr,
      spawnErrorCode: res.spawnErrorCode,
      timedOut: res.timedOut,
      exitCode: res.exitCode
    });
    if (errType === "shared_library_error" && candidates.length > 1) {
      continue;
    }
    break;
  }

  return lastRes || {
    command: candidates[0] || "python",
    args,
    cwd: spawnOpts.cwd,
    exitCode: -1,
    signal: null,
    spawnErrorCode: "ENOENT",
    stdout: "",
    stderr: "No Python executable found",
    timedOut: false,
    durationMs: 0
  };
}

async function validatePythonSyntax(code, runtimeOptions = {}) {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "cf-pysyn-"));
  try {
    const checker = "import ast, sys; ast.parse(sys.stdin.read())";
    const args = ["-I", "-S", "-c", checker];
    const res = await runPythonSubprocess(args, {
      cwd: tempDir,
      timeoutMs: 2500,
      stdinText: code,
      pythonExecutable: runtimeOptions.pythonExecutable,
      sandboxEnv: runtimeOptions.sandboxEnv
    });
    const errorType = classifySandboxFailure({
      stderr: res.stderr,
      spawnErrorCode: res.spawnErrorCode,
      timedOut: res.timedOut,
      exitCode: res.exitCode,
      isSyntax: true
    });
    if (res.exitCode === 0) {
      return { valid: true, error: "", res, errorType: null };
    }
    return { valid: false, error: res.stderr || "Python syntax error", res, errorType };
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}

async function executePythonSandbox(code, runtimeOptions = {}) {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "cf-py-"));
  try {
    const runnerPath = path.join(tempDir, "runner.py");
    const snippetPath = path.join(tempDir, "snippet.py");

    const runnerSource = `
import builtins

with open(${JSON.stringify(snippetPath)}, "r", encoding="utf-8") as _f:
    _user_code = _f.read()

# Apply POSIX resource limits where supported (Linux/macOS) before running user code
try:
    import resource as _res
    _mem_bytes = ${Math.max(32, env.CODE_EXEC_MAX_MEMORY_MB)} * 1024 * 1024
    _res.setrlimit(_res.RLIMIT_AS, (_mem_bytes, _mem_bytes))
    _res.setrlimit(_res.RLIMIT_CPU, (${Math.max(1, Math.ceil((runtimeOptions.timeoutMs || env.CODE_EXEC_TIMEOUT_MS) / 1000))}, ${Math.max(1, Math.ceil((runtimeOptions.timeoutMs || env.CODE_EXEC_TIMEOUT_MS) / 1000))}))
    _res.setrlimit(_res.RLIMIT_FSIZE, (0, 0))
    if hasattr(_res, "RLIMIT_NPROC"):
        _res.setrlimit(_res.RLIMIT_NPROC, (0, 0))
    del _res
except Exception:
    pass

_BLOCKED_MODULES = frozenset({
    "os", "sys", "subprocess", "socket", "http", "urllib", "requests",
    "shutil", "pathlib", "ctypes", "importlib", "multiprocessing",
    "threading", "pty", "tty", "fcntl", "resource", "signal", "webbrowser",
    "tempfile", "io", "_io", "posix", "nt", "_posixsubprocess", "_socket",
    "_thread", "_signal", "gc", "codecs", "pickle", "marshal",
    "inspect", "pdb", "bdb", "mmap"
})

def _make_safe_import(_real_import, _blocked):
    def _safe_import(name, globals=None, locals=None, fromlist=(), level=0):
        root = name.split(".")[0]
        if root in _blocked:
            raise ImportError(f"Sandbox policy: module '{name}' is blocked")
        return _real_import(name, globals, locals, fromlist, level)
    return _safe_import

def _blocked_open(*args, **kwargs):
    raise PermissionError("Sandbox policy: filesystem access via open() is disabled")

_safe_import = _make_safe_import(builtins.__import__, _BLOCKED_MODULES)
_safe_builtins = dict(vars(builtins))
_safe_builtins["__import__"] = _safe_import
_safe_builtins["open"] = _blocked_open
builtins.__import__ = _safe_import
builtins.open = _blocked_open

_compiled = compile(_user_code, "snippet.py", "exec")
_safe_globals = {"__name__": "__main__", "__builtins__": _safe_builtins}
del _make_safe_import, _BLOCKED_MODULES, _user_code, _f
exec(_compiled, _safe_globals, _safe_globals)
`;

    await Promise.all([
      fs.writeFile(runnerPath, runnerSource, "utf8"),
      fs.writeFile(snippetPath, code, "utf8")
    ]);

    const timeoutMs = runtimeOptions.timeoutMs || env.CODE_EXEC_TIMEOUT_MS;
    const args = ["-I", "-S", runnerPath];
    const res = await runPythonSubprocess(args, {
      cwd: tempDir,
      timeoutMs,
      pythonExecutable: runtimeOptions.pythonExecutable,
      sandboxEnv: runtimeOptions.sandboxEnv
    });
    const pythonVersion = await getPythonVersion(res.command, runtimeOptions.sandboxEnv);
    const errorType = classifySandboxFailure({
      stderr: res.stderr,
      spawnErrorCode: res.spawnErrorCode,
      timedOut: res.timedOut,
      exitCode: res.exitCode
    });

    return {
      ...res,
      diagnostics: {
        resolvedExecutable: res.command,
        pythonVersion,
        sanitizedArgs: sanitizeArgsForDiagnostics(args, tempDir),
        workingDirectory: path.basename(tempDir),
        exitCode: res.exitCode,
        signal: res.signal,
        spawnErrorCode: res.spawnErrorCode,
        timedOut: res.timedOut,
        errorType,
        stdoutPreview: (res.stdout || "").slice(0, 200),
        stderrPreview: (res.stderr || "").slice(0, 400)
      }
    };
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
  blockIndex = 0,
  _runtimeOptions = {}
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
    const syntax = await validatePythonSyntax(code, _runtimeOptions);
    if (!syntax.valid) {
      const pythonVersion = await getPythonVersion(syntax.res?.command, _runtimeOptions.sandboxEnv);
      return {
        blockIndex,
        language: "python",
        code,
        status: CODE_STATUS.EXECUTION_FAILED,
        syntaxValid: false,
        stdout: "",
        stderr: syntax.error,
        exitCode: syntax.res?.exitCode ?? 1,
        durationMs: Date.now() - started,
        errorMessage: syntax.error,
        diagnostics: {
          resolvedExecutable: syntax.res?.command || null,
          pythonVersion,
          sanitizedArgs: ["-I", "-S", "-c", "<ast.parse>"],
          workingDirectory: syntax.res?.cwd ? path.basename(syntax.res.cwd) : null,
          exitCode: syntax.res?.exitCode ?? 1,
          signal: syntax.res?.signal || null,
          spawnErrorCode: syntax.res?.spawnErrorCode || null,
          timedOut: Boolean(syntax.res?.timedOut),
          errorType: syntax.errorType || "syntax_error",
          stdoutPreview: "",
          stderrPreview: (syntax.error || "").slice(0, 400)
        },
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

    const execRes = await executePythonSandbox(code, _runtimeOptions);
    const passed = execRes.exitCode === 0 && !execRes.timedOut && !execRes.spawnErrorCode;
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
      diagnostics: execRes.diagnostics,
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
