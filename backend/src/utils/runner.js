const { execFile, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const DEFAULT_TIMEOUT_MS = 5000;
const COMPILE_TIMEOUT_MS = 10000;

/**
 * Detect whether a CLI tool exists in PATH (cached at runtime)
 */
const runtimeCache = {};
function hasCommand(cmd, versionArgs = ['--version']) {
  if (runtimeCache[cmd] !== undefined) return runtimeCache[cmd];
  try {
    const res = spawnSync(cmd, versionArgs, { stdio: 'ignore', timeout: 3000 });
    runtimeCache[cmd] = !res.error && res.status === 0;
  } catch (e) {
    runtimeCache[cmd] = false;
  }
  return runtimeCache[cmd];
}

function getPythonCommand() {
  if (hasCommand('python', ['--version'])) return 'python';
  if (hasCommand('python3', ['--version'])) return 'python3';
  return null;
}

function getAvailableRuntimes() {
  return {
    python: Boolean(getPythonCommand()),
    java: hasCommand('javac', ['-version']) && hasCommand('java', ['-version']),
    c: hasCommand('gcc', ['--version']),
    cpp: hasCommand('g++', ['--version'])
  };
}

/**
 * Normalizes output strings for fair comparison
 */
function normalizeOutput(str) {
  if (str === undefined || str === null) return '';
  const s = String(str).replace(/\r\n/g, '\n').trim();
  if (s.toLowerCase() === 'true') return 'true';
  if (s.toLowerCase() === 'false') return 'false';
  try {
    const parsed = JSON.parse(s);
    if (typeof parsed === 'object' && parsed !== null) {
      return JSON.stringify(parsed);
    }
  } catch (e) {
    // Not JSON; normalize whitespace below
  }
  return s.replace(/\s+/g, ' ').trim();
}

function buildErrorResult(status, testCases, message, executionTime = 0) {
  return {
    status,
    testCasesPassed: 0,
    totalTestCases: testCases.length,
    executionTime,
    memoryUsed: 0,
    testCaseResults: testCases.map((tc, idx) => ({
      testCaseIndex: idx + 1,
      passed: false,
      input: tc.input,
      expectedOutput: tc.expectedOutput,
      actualOutput: message,
      executionTime
    }))
  };
}

/**
 * Runs Python code against test cases (supports both function-return and stdin/stdout scripts)
 */
async function runPython(code, testCases, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const pythonCmd = getPythonCommand();
  if (!pythonCmd) {
    return buildErrorResult(
      'Compilation Error',
      testCases,
      '[Runtime Unavailable] Python interpreter is not installed on this server.'
    );
  }

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdc-py-'));

  const runnerScript = `
import sys, io, json, ast, time, types, tracemalloc

payload = json.loads(sys.stdin.read())
test_cases = payload["testCases"]
user_code = payload["code"]

def error_all(status, msg):
    return {
        "status": status,
        "memoryUsed": 0,
        "results": [
            {
                "testCaseIndex": i + 1,
                "passed": False,
                "input": tc.get("input", ""),
                "expectedOutput": tc.get("expectedOutput", ""),
                "actualOutput": msg,
                "executionTime": 0
            }
            for i, tc in enumerate(test_cases)
        ]
    }

try:
    tree = ast.parse(user_code, filename="<submission>")
except SyntaxError as e:
    print(json.dumps(error_all("Compilation Error", f"[SyntaxError] Line {e.lineno}: {e.msg}")))
    sys.exit(0)

# Determine whether submission reads from stdin (script mode) or defines a callable function
uses_stdin = False
for node in ast.walk(tree):
    if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id == "input":
        uses_stdin = True
        break

top_level_funcs = [n.name for n in tree.body if isinstance(n, ast.FunctionDef)]
script_mode = uses_stdin or (len(top_level_funcs) == 0)

def parse_input_line(line):
    line = line.strip()
    if not line:
        return ""
    try:
        return json.loads(line)
    except Exception:
        pass
    parts = line.split()
    if len(parts) > 1 and all(p.lstrip("-").isdigit() for p in parts):
        return [int(p) for p in parts]
    if line.lstrip("-").isdigit():
        return int(line)
    return line

def norm(s):
    s = str(s).replace("\\r\\n", "\\n").strip()
    if s.lower() == "true":
        return "true"
    if s.lower() == "false":
        return "false"
    try:
        val = json.loads(s)
        if isinstance(val, (list, dict)):
            return json.dumps(val)
    except Exception:
        pass
    return " ".join(s.split())

results = []
all_passed = True
has_runtime_error = False
peak_mem_bytes = 0
real_stdout = sys.stdout
real_stdin = sys.stdin

tracemalloc.start()

if script_mode:
    compiled = compile(tree, "<submission>", "exec")
    for i, tc in enumerate(test_cases):
        inp_str = tc.get("input", "")
        exp_str = tc.get("expectedOutput", "")
        captured_out = io.StringIO()
        start_t = time.perf_counter()
        passed = False
        actual_out = ""
        try:
            sys.stdin = io.StringIO(inp_str + ("\\n" if inp_str and not inp_str.endswith("\\n") else ""))
            sys.stdout = captured_out
            exec(compiled, {"__name__": "__main__"})
            exec_time = int((time.perf_counter() - start_t) * 1000)
            actual_out = captured_out.getvalue().strip()
            passed = norm(actual_out) == norm(exp_str)
            if not passed:
                all_passed = False
        except Exception as e:
            exec_time = int((time.perf_counter() - start_t) * 1000)
            actual_out = f"[{type(e).__name__}] {str(e)}"
            all_passed = False
            has_runtime_error = True
        finally:
            sys.stdout = real_stdout
            sys.stdin = real_stdin

        _, peak = tracemalloc.get_traced_memory()
        if peak > peak_mem_bytes:
            peak_mem_bytes = peak

        results.append({
            "testCaseIndex": i + 1,
            "passed": passed,
            "input": inp_str,
            "expectedOutput": exp_str,
            "actualOutput": actual_out,
            "executionTime": max(1, exec_time)
        })
else:
    user_ns = {}
    try:
        exec(compile(tree, "<submission>", "exec"), user_ns)
    except Exception as e:
        tracemalloc.stop()
        print(json.dumps(error_all("Runtime Error", f"[{type(e).__name__}] {str(e)}")))
        sys.exit(0)

    primary_func = None
    for fname in top_level_funcs:
        candidate = user_ns.get(fname)
        if isinstance(candidate, types.FunctionType):
            primary_func = candidate
            break

    for i, tc in enumerate(test_cases):
        inp_str = tc.get("input", "")
        exp_str = tc.get("expectedOutput", "")
        lines = [l.strip() for l in inp_str.splitlines() if l.strip()]
        parsed_args = [parse_input_line(l) for l in lines]
        captured_out = io.StringIO()
        start_t = time.perf_counter()
        passed = False
        actual_out = ""
        try:
            sys.stdout = captured_out
            res = primary_func(*parsed_args) if primary_func else None
            exec_time = int((time.perf_counter() - start_t) * 1000)
            printed = captured_out.getvalue().strip()

            if res is None and printed:
                actual_out = printed
            elif isinstance(res, bool):
                actual_out = "true" if res else "false"
            elif isinstance(res, (list, tuple, dict)):
                actual_out = json.dumps(res)
            elif res is None:
                actual_out = "None"
            else:
                actual_out = str(res)

            passed = norm(actual_out) == norm(exp_str)
            if not passed:
                all_passed = False
        except Exception as e:
            exec_time = int((time.perf_counter() - start_t) * 1000)
            actual_out = f"[{type(e).__name__}] {str(e)}"
            all_passed = False
            has_runtime_error = True
        finally:
            sys.stdout = real_stdout

        _, peak = tracemalloc.get_traced_memory()
        if peak > peak_mem_bytes:
            peak_mem_bytes = peak

        results.append({
            "testCaseIndex": i + 1,
            "passed": passed,
            "input": inp_str,
            "expectedOutput": exp_str,
            "actualOutput": actual_out,
            "executionTime": max(1, exec_time)
        })

tracemalloc.stop()

overall_status = "Accepted"
if has_runtime_error:
    overall_status = "Runtime Error"
elif not all_passed:
    overall_status = "Wrong Answer"

print(json.dumps({
    "status": overall_status,
    "memoryUsed": max(1, int(peak_mem_bytes / 1024)),
    "results": results
}))
`;

  return new Promise((resolve) => {
    const cleanup = () => {
      try {
        fs.rmSync(tempDir, { recursive: true, force: true });
      } catch (e) {
        // Ignore cleanup errors
      }
    };

    const payload = JSON.stringify({ testCases, code });
    const pyProcess = execFile(
      pythonCmd,
      ['-I', '-c', runnerScript],
      { timeout: timeoutMs, cwd: tempDir, maxBuffer: 2 * 1024 * 1024 },
      (error, stdout, stderr) => {
        cleanup();

        if (error && error.killed) {
          return resolve(
            buildErrorResult(
              'Time Limit Exceeded',
              testCases,
              `[Time Limit Exceeded] Process exceeded ${timeoutMs}ms`,
              timeoutMs
            )
          );
        }

        if (error && !stdout) {
          return resolve(
            buildErrorResult(
              'Compilation Error',
              testCases,
              `[Python Error] ${(stderr || error.message).trim()}`,
              0
            )
          );
        }

        try {
          const parsed = JSON.parse(stdout.trim());
          const passedCount = parsed.results.filter((r) => r.passed).length;
          const totalTime = parsed.results.reduce((acc, r) => acc + (r.executionTime || 0), 0);

          return resolve({
            status: parsed.status,
            testCasesPassed: passedCount,
            totalTestCases: testCases.length,
            executionTime: Math.max(1, totalTime),
            memoryUsed: parsed.memoryUsed || 0,
            testCaseResults: parsed.results
          });
        } catch (e) {
          return resolve(
            buildErrorResult(
              'Runtime Error',
              testCases,
              `[Output Error] ${(stdout || stderr || e.message).trim()}`,
              0
            )
          );
        }
      }
    );

    pyProcess.stdin.on('error', () => {
      // Process may exit early before stdin finishes writing
    });
    pyProcess.stdin.write(payload);
    pyProcess.stdin.end();
  });
}

/**
 * Helper: Execute a compiled program against a single test case via stdin/stdout
 */
function runBinaryAgainstCase(cmd, args, cwd, tc, idx, timeoutMs) {
  return new Promise((resolve) => {
    const startNs = process.hrtime.bigint();
    const child = execFile(
      cmd,
      args,
      { timeout: timeoutMs, cwd, maxBuffer: 1024 * 1024 },
      (error, stdout, stderr) => {
        const execTimeMs = Math.max(1, Math.round(Number(process.hrtime.bigint() - startNs) / 1e6));

        if (error && error.killed) {
          return resolve({
            kind: 'tle',
            result: {
              testCaseIndex: idx + 1,
              passed: false,
              input: tc.input,
              expectedOutput: tc.expectedOutput,
              actualOutput: `[Time Limit Exceeded] Process exceeded ${timeoutMs}ms`,
              executionTime: timeoutMs
            }
          });
        }

        if (error) {
          return resolve({
            kind: 'runtime',
            result: {
              testCaseIndex: idx + 1,
              passed: false,
              input: tc.input,
              expectedOutput: tc.expectedOutput,
              actualOutput: `[Runtime Error] ${(stderr || error.message).trim()}`,
              executionTime: execTimeMs
            }
          });
        }

        const actualOutput = String(stdout || '').trim();
        const passed = normalizeOutput(actualOutput) === normalizeOutput(tc.expectedOutput);
        return resolve({
          kind: passed ? 'pass' : 'wrong',
          result: {
            testCaseIndex: idx + 1,
            passed,
            input: tc.input,
            expectedOutput: tc.expectedOutput,
            actualOutput,
            executionTime: execTimeMs
          }
        });
      }
    );

    child.stdin.on('error', () => {});
    const inputText = String(tc.input || '');
    child.stdin.write(inputText + (inputText && !inputText.endsWith('\n') ? '\n' : ''));
    child.stdin.end();
  });
}

/**
 * Compile and run Java code via javac/java
 */
async function runJava(code, testCases, timeoutMs = DEFAULT_TIMEOUT_MS) {
  if (!hasCommand('javac', ['-version']) || !hasCommand('java', ['-version'])) {
    return buildErrorResult(
      'Compilation Error',
      testCases,
      '[Compiler Unavailable] Java (javac/java) is not installed on this server.'
    );
  }

  if (!/\bmain\s*\(/.test(code)) {
    return buildErrorResult(
      'Compilation Error',
      testCases,
      '[Compilation Error] Java submissions must define public static void main(String[] args) reading from stdin and printing to stdout.'
    );
  }

  const publicClassMatch = code.match(/public\s+class\s+([A-Za-z_]\w*)/);
  const anyClassMatch = code.match(/class\s+([A-Za-z_]\w*)/);
  const className = publicClassMatch ? publicClassMatch[1] : (anyClassMatch ? anyClassMatch[1] : 'Main');

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdc-java-'));
  const sourcePath = path.join(tempDir, `${className}.java`);

  try {
    fs.writeFileSync(sourcePath, code, 'utf8');

    const compileResult = await new Promise((resolve) => {
      execFile('javac', ['-encoding', 'UTF-8', sourcePath], { timeout: COMPILE_TIMEOUT_MS, cwd: tempDir }, (err, stdout, stderr) => {
        if (err) {
          return resolve({ ok: false, error: (stderr || stdout || err.message).trim() });
        }
        return resolve({ ok: true });
      });
    });

    if (!compileResult.ok) {
      return buildErrorResult('Compilation Error', testCases, `[Compilation Error] ${compileResult.error}`);
    }

    const results = [];
    let hasTle = false;
    let hasRuntime = false;
    let allPassed = true;

    for (let i = 0; i < testCases.length; i++) {
      const outcome = await runBinaryAgainstCase('java', ['-Xmx128m', '-cp', tempDir, className], tempDir, testCases[i], i, timeoutMs);
      results.push(outcome.result);
      if (outcome.kind === 'tle') {
        hasTle = true;
        allPassed = false;
      } else if (outcome.kind === 'runtime') {
        hasRuntime = true;
        allPassed = false;
      } else if (outcome.kind === 'wrong') {
        allPassed = false;
      }
    }

    const passedCount = results.filter((r) => r.passed).length;
    const totalTime = results.reduce((acc, r) => acc + (r.executionTime || 0), 0);
    const status = hasTle
      ? 'Time Limit Exceeded'
      : hasRuntime
        ? 'Runtime Error'
        : allPassed
          ? 'Accepted'
          : 'Wrong Answer';

    return {
      status,
      testCasesPassed: passedCount,
      totalTestCases: testCases.length,
      executionTime: Math.max(1, totalTime),
      memoryUsed: 0,
      testCaseResults: results
    };
  } finally {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch (e) {
      // Ignore cleanup errors
    }
  }
}

/**
 * Compile and run C or C++ code via gcc/g++ when available
 */
async function runNativeCompiled(lang, code, testCases, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const compiler = lang === 'cpp' ? 'g++' : 'gcc';
  const ext = lang === 'cpp' ? 'cpp' : 'c';

  if (!hasCommand(compiler, ['--version'])) {
    return buildErrorResult(
      'Compilation Error',
      testCases,
      `[Compiler Unavailable] ${compiler} is not installed on this server. Please run Python 3 or Java, or install ${compiler} on the host.`
    );
  }

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), `cdc-${ext}-`));
  const sourcePath = path.join(tempDir, `solution.${ext}`);
  const exePath = path.join(tempDir, process.platform === 'win32' ? 'solution.exe' : 'solution');

  try {
    fs.writeFileSync(sourcePath, code, 'utf8');
    const compileArgs = lang === 'cpp'
      ? ['-std=c++17', sourcePath, '-o', exePath]
      : ['-std=c11', sourcePath, '-o', exePath];

    const compileResult = await new Promise((resolve) => {
      execFile(compiler, compileArgs, { timeout: COMPILE_TIMEOUT_MS, cwd: tempDir }, (err, stdout, stderr) => {
        if (err) {
          return resolve({ ok: false, error: (stderr || stdout || err.message).trim() });
        }
        return resolve({ ok: true });
      });
    });

    if (!compileResult.ok) {
      return buildErrorResult('Compilation Error', testCases, `[Compilation Error] ${compileResult.error}`);
    }

    const results = [];
    let hasTle = false;
    let hasRuntime = false;
    let allPassed = true;

    for (let i = 0; i < testCases.length; i++) {
      const outcome = await runBinaryAgainstCase(exePath, [], tempDir, testCases[i], i, timeoutMs);
      results.push(outcome.result);
      if (outcome.kind === 'tle') {
        hasTle = true;
        allPassed = false;
      } else if (outcome.kind === 'runtime') {
        hasRuntime = true;
        allPassed = false;
      } else if (outcome.kind === 'wrong') {
        allPassed = false;
      }
    }

    const passedCount = results.filter((r) => r.passed).length;
    const totalTime = results.reduce((acc, r) => acc + (r.executionTime || 0), 0);
    const status = hasTle
      ? 'Time Limit Exceeded'
      : hasRuntime
        ? 'Runtime Error'
        : allPassed
          ? 'Accepted'
          : 'Wrong Answer';

    return {
      status,
      testCasesPassed: passedCount,
      totalTestCases: testCases.length,
      executionTime: Math.max(1, totalTime),
      memoryUsed: 0,
      testCaseResults: results
    };
  } finally {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch (e) {
      // Ignore cleanup errors
    }
  }
}

/**
 * Universal Code Runner Entrypoint
 */
async function executeCode(language, code, testCases) {
  if (!code || !code.trim()) {
    return buildErrorResult('Compilation Error', testCases, '[SyntaxError] Empty source code file.', 0);
  }

  const lang = (language || 'python').toLowerCase();

  if (lang === 'python') {
    return await runPython(code, testCases);
  }
  if (lang === 'java') {
    return await runJava(code, testCases);
  }
  if (lang === 'c' || lang === 'cpp') {
    return await runNativeCompiled(lang, code, testCases);
  }

  return buildErrorResult('Compilation Error', testCases, `[Unsupported Language] "${language}" is not supported.`);
}

module.exports = { executeCode, getAvailableRuntimes };
