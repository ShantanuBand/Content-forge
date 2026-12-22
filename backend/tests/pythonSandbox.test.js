import { describe, it, expect, afterEach } from "vitest";
import {
  validateCodeSnippet,
  buildSandboxEnv,
  classifySandboxFailure,
  CODE_STATUS
} from "../services/code/codeValidator.js";
import { env } from "../config/env.js";

const origEnableExec = env.ENABLE_CODE_EXECUTION;

afterEach(() => {
  env.ENABLE_CODE_EXECUTION = origEnableExec;
});

describe("Python Sandbox Runtime, Diagnostics & Security Regression Tests", () => {
  it("executes valid Python arithmetic returning 15 and reports sanitized diagnostics", async () => {
    const res = await validateCodeSnippet({ language: "python", code: "print(10 + 5)" });
    expect(res.status, JSON.stringify(res.diagnostics)).toBe(CODE_STATUS.EXECUTION_PASSED);
    expect(res.syntaxValid).toBe(true);
    expect(res.stdout).toBe("15");
    expect(res.exitCode).toBe(0);
    expect(res.diagnostics).toBeTruthy();
    expect(res.diagnostics.resolvedExecutable).toBeTruthy();
    expect(res.diagnostics.pythonVersion).toMatch(/Python 3\./i);
    expect(res.diagnostics.timedOut).toBe(false);
    expect(res.diagnostics.errorType).toBeNull();
  });

  it("executes valid multiline Python and Python functions", async () => {
    const multiline = await validateCodeSnippet({
      language: "python",
      code: "x = 7\ny = 8\nz = x + y\nprint(f'sum={z}')"
    });
    expect(multiline.status).toBe(CODE_STATUS.EXECUTION_PASSED);
    expect(multiline.stdout).toBe("sum=15");

    const fnRes = await validateCodeSnippet({
      language: "python",
      code: [
        "import math",
        "def fib(n):",
        "    if n <= 1:",
        "        return n",
        "    return fib(n - 1) + fib(n - 2)",
        "print(fib(7), int(math.sqrt(81)))"
      ].join("\n")
    });
    expect(fnRes.status).toBe(CODE_STATUS.EXECUTION_PASSED);
    expect(fnRes.stdout).toBe("13 9");
  });

  it("classifies Python syntax errors and runtime exceptions accurately", async () => {
    const syn = await validateCodeSnippet({
      language: "python",
      code: "def broken(:\n    pass"
    });
    expect(syn.status).toBe(CODE_STATUS.EXECUTION_FAILED);
    expect(syn.syntaxValid).toBe(false);
    expect(syn.diagnostics.errorType).toBe("syntax_error");

    const rt = await validateCodeSnippet({
      language: "python",
      code: "print(1 / 0)"
    });
    expect(rt.status).toBe(CODE_STATUS.EXECUTION_FAILED);
    expect(rt.syntaxValid).toBe(true);
    expect(rt.exitCode).not.toBe(0);
    expect(rt.stderr).toContain("ZeroDivisionError");
    expect(rt.diagnostics.errorType).toBe("runtime_error");
  });

  it("handles missing Python executable, disabled execution config, and shared library failures", async () => {
    const missing = await validateCodeSnippet({
      language: "python",
      code: "print(10 + 5)",
      _runtimeOptions: { pythonExecutable: "nonexistent-python-binary-xyz-999" }
    });
    expect(missing.status).toBe(CODE_STATUS.EXECUTION_FAILED);
    expect(missing.diagnostics.spawnErrorCode).toBe("ENOENT");
    expect(missing.diagnostics.errorType).toBe("spawn_error");

    env.ENABLE_CODE_EXECUTION = false;
    const syntaxOnly = await validateCodeSnippet({
      language: "python",
      code: "print(10 + 5)"
    });
    expect(syntaxOnly.status).toBe(CODE_STATUS.SYNTAX_VALID);
    expect(syntaxOnly.syntaxValid).toBe(true);

    // Shared library initialization failure classification (e.g. missing libpython3.11.so.1.0)
    expect(
      classifySandboxFailure({
        stderr: "python3: error while loading shared libraries: libpython3.11.so.1.0: cannot open shared object file: No such file or directory",
        exitCode: 127
      })
    ).toBe("shared_library_error");
  });

  it("enforces execution timeout cleanly", async () => {
    const res = await validateCodeSnippet({
      language: "python",
      code: "while True:\n    pass",
      _runtimeOptions: { timeoutMs: 250 }
    });
    expect(res.status).toBe(CODE_STATUS.EXECUTION_FAILED);
    expect(res.diagnostics.timedOut).toBe(true);
    expect(res.diagnostics.errorType).toBe("timeout");
  }, 10000);

  it("blocks unauthorized filesystem, network, environment access, and sandbox escapes", async () => {
    // Scrubbed env verification: secrets never enter allowlisted subprocess environment
    process.env.JWT_ACCESS_SECRET = "super_secret_jwt_do_not_leak";
    const sandboxEnv = buildSandboxEnv();
    expect(sandboxEnv.JWT_ACCESS_SECRET).toBeUndefined();
    expect(sandboxEnv.MONGO_URI).toBeUndefined();
    expect(sandboxEnv.GROQ_API_KEY).toBeUndefined();

    const fsRead = await validateCodeSnippet({
      language: "python",
      code: "print(open('/etc/passwd', 'r').read())"
    });
    expect(fsRead.status).toBe(CODE_STATUS.EXECUTION_FAILED);
    expect(fsRead.diagnostics.errorType).toBe("permission_error");

    const ioEscape = await validateCodeSnippet({
      language: "python",
      code: "import io; print(io.open('package.json').read())"
    });
    expect(ioEscape.status).toBe(CODE_STATUS.EXECUTION_FAILED);

    const netAccess = await validateCodeSnippet({
      language: "python",
      code: "import urllib.request; urllib.request.urlopen('http://127.0.0.1:5050')"
    });
    expect(netAccess.status).toBe(CODE_STATUS.EXECUTION_FAILED);

    const socketAccess = await validateCodeSnippet({
      language: "python",
      code: "import socket; s = socket.socket()"
    });
    expect(socketAccess.status).toBe(CODE_STATUS.EXECUTION_FAILED);

    const envAccess = await validateCodeSnippet({
      language: "python",
      code: "import os; print(os.environ)"
    });
    expect(envAccess.status).toBe(CODE_STATUS.EXECUTION_FAILED);

    const ctypesEscape = await validateCodeSnippet({
      language: "python",
      code: "import ctypes; print(ctypes.CDLL(None))"
    });
    expect(ctypesEscape.status).toBe(CODE_STATUS.EXECUTION_FAILED);
  });
});
