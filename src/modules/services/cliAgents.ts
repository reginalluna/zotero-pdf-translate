import {
  getPref,
  getString,
  setPref,
  transformPromptWithContext,
} from "../../utils";
import { TranslateService } from "./base";
import { codexDirectTranslate } from "./codexDirect";

// Translation through locally installed, logged-in agent CLIs: no API key is typed into Zotero.
type ID = "codex" | "claudecode" | "antigravity";

interface CliAgent {
  id: ID;
  bin: string;
  helpUrl: string;
  /** Fallback model menu until "Refresh models" reads the CLI's own list. */
  models: string[];
  /** Arguments for one translation; the prompt goes to stdin unless `promptAsArg`. */
  runArgs(model: string, prompt: string): string[];
  promptAsArg?: boolean;
  parseOutput?(stdout: string): string;
  /** Faster path that calls the model with the CLI's sign-in; the CLI is the fallback. */
  direct?: typeof codexDirectTranslate;
  loginArgs: string[];
  /** Sign-in check; `parse` returns who is signed in, or null. */
  status: {
    args: string[];
    parse(r: {
      exitCode: number;
      stdout: string;
      stderr: string;
    }): string | null;
  };
  listModels?: { args: string[]; parse(stdout: string): string[] };
}

const AGENTS: CliAgent[] = [
  {
    id: "codex",
    bin: "codex",
    helpUrl: "https://github.com/openai/codex",
    models: [
      "gpt-6.3-astra",
      "gpt-6.2-astra",
      "gpt-6.2-sol",
      "gpt-6.1-terra",
      "gpt-6.1-sol",
      "gpt-6-astra",
      "gpt-6-sol",
      "gpt-6-luna",
      "gpt-5.6-luna",
    ],
    runArgs: (model) => [
      "exec",
      "--skip-git-repo-check",
      "--ephemeral",
      "--sandbox",
      "read-only",
      "--color",
      "never",
      "-c",
      "model_reasoning_effort=low",
      ...(model ? ["-m", model] : []),
      "-",
    ],
    direct: codexDirectTranslate,
    loginArgs: ["login"],
    status: {
      args: ["login", "status"],
      // Prints e.g. "Logged in using ChatGPT"; exits non-zero when signed out.
      parse: (r) =>
        r.exitCode === 0
          ? /using (.+)/.exec(r.stdout + r.stderr)?.[1].trim() || "Codex"
          : null,
    },
    listModels: {
      args: ["debug", "models"],
      parse: (out) =>
        JSON.parse(out)
          .models.filter((m: any) => m.visibility === "list")
          .map((m: any) => m.slug),
    },
  },
  {
    id: "claudecode",
    bin: "claude",
    helpUrl: "https://docs.anthropic.com/en/docs/claude-code",
    // Claude Code has no model-list command; these aliases follow the latest model of each tier.
    models: ["sonnet", "opus", "haiku"],
    runArgs: (model) => [
      "-p",
      "--tools",
      "",
      "--disable-slash-commands",
      "--no-session-persistence",
      "--strict-mcp-config",
      // Without this, user hooks and plugins load and can keep the process alive after it answers.
      "--setting-sources=",
      "--output-format",
      "text",
      ...(model ? ["--model", model] : []),
    ],
    loginArgs: ["auth", "login"],
    status: {
      args: ["auth", "status"],
      parse: (r) => {
        const s = JSON.parse(r.stdout);
        return s.loggedIn ? s.email || s.authMethod || "Claude" : null;
      },
    },
  },
  {
    id: "antigravity",
    bin: "agy",
    helpUrl: "https://antigravity.google/docs/cli/headless",
    models: [
      // Ids from `agy models` (v1.6); Refresh models replaces this list with the live one.
      // Fastest in a Dec 2026 timing (~7 s model time; agy startup adds ~8 s to every model).
      "gemini-4-hydrogen-low",
      "gemini-4-neon-medium",
      "gemini-4-neon-low",
      "gemini-4-carbon-medium",
      "gemini-4-hydrogen-medium",
      "claude-sonnet-5-5-medium",
      "claude-opus-5-5-medium",
    ],
    // agy has no documented stdin prompt mode, so the prompt is an argument (exe only, never via cmd.exe).
    promptAsArg: true,
    runArgs: (model, prompt) => [
      "-p",
      prompt,
      "--output-format",
      "json",
      ...(model ? ["--model", model] : []),
    ],
    parseOutput(out) {
      const obj = JSON.parse(out);
      if (obj.status !== "SUCCESS")
        throw `Antigravity: ${obj.error || obj.status}`;
      return obj.response || "";
    },
    loginArgs: ["login"],
    status: {
      args: ["login", "--status"],
      // Prints e.g. "Signed in as name@gmail.com (Google OAuth)."; exits 1 when signed out.
      parse: (r) =>
        r.exitCode === 0
          ? /Signed in as (\S+)/.exec(r.stdout + r.stderr)?.[1] || "Google"
          : null,
    },
    listModels: {
      args: ["models"],
      // Lines are "<id>\t<display name>", after a "Fetching available models..." line.
      parse: (out) =>
        out
          .split("\n")
          .filter((l) => l.includes("\t"))
          .map((l) => l.split("\t")[0].trim())
          .filter(Boolean),
    },
  },
];

function getSubprocess() {
  return (
    ChromeUtils.importESModule(
      "resource://gre/modules/Subprocess.sys.mjs",
    ) as any
  ).Subprocess;
}

/** Directories to search for CLIs. Zotero's own PATH is fixed at launch and, from the macOS Dock, minimal. */
function searchDirs(): string[] {
  const env = (name: string) => Services.env.get(name);
  const dirs = env("PATH").split(Zotero.isWin ? ";" : ":");
  const home = env("HOME") || env("USERPROFILE");
  if (Zotero.isWin) {
    try {
      // The registry holds the current user PATH, so CLIs installed after Zotero started are found too.
      const key = (Components.classes as any)[
        "@mozilla.org/windows-registry-key;1"
      ].createInstance(Components.interfaces.nsIWindowsRegKey);
      key.open(key.ROOT_KEY_CURRENT_USER, "Environment", key.ACCESS_READ);
      if (key.hasValue("Path")) {
        dirs.push(
          ...key
            .readStringValue("Path")
            .replace(/%([^%]+)%/g, (m: string, v: string) => env(v) || m)
            .split(";"),
        );
      }
      key.close();
    } catch {
      // Registry unavailable: fall back to the inherited PATH.
    }
    dirs.push(`${env("APPDATA")}\\npm`, `${home}\\.local\\bin`);
  } else {
    dirs.push(
      "/opt/homebrew/bin",
      "/usr/local/bin",
      `${home}/.local/bin`,
      `${home}/.npm-global/bin`,
    );
  }
  return [...new Set(dirs.map((d) => d.trim()).filter(Boolean))];
}

async function resolveBin(agent: CliAgent) {
  const path = ((getPref(`${agent.id}.path`) as string) || agent.bin).trim();
  if (/[\\/]/.test(path)) return path;
  // On Windows skip the extensionless npm shell shim: only .exe/.cmd/.bat can be launched.
  const exts = Zotero.isWin ? [".exe", ".cmd", ".bat"] : [""];
  for (const dir of searchDirs()) {
    for (const ext of exts) {
      try {
        const full = PathUtils.join(dir, path + ext);
        if (await IOUtils.exists(full)) return full;
      } catch {
        // Malformed PATH entry.
      }
    }
  }
  throw `${path} not found. Install it, or set its full path in the service settings.`;
}

function cmdExe() {
  return Services.env.get("ComSpec") || "C:\\Windows\\System32\\cmd.exe";
}

async function runCli(agent: CliAgent, args: string[], stdin?: string) {
  const Subprocess = getSubprocess();
  let command = await resolveBin(agent);
  // Node-based shims need `node`, which usually sits beside them but may be missing from Zotero's PATH.
  const binDir = PathUtils.parent(command) || "";
  if (/\.(cmd|bat)$/i.test(command)) {
    if (agent.promptAsArg) {
      throw `Set the path to the ${agent.bin} executable (.exe): user text must not pass through cmd.exe.`;
    }
    // shortcut: npm .cmd shims run through cmd.exe, which breaks on paths with spaces; point the path at the .exe if it fails.
    args = ["/d", "/c", command, ...args];
    command = cmdExe();
  }
  // Windows names it "Path"; setting "PATH" beside it would put two PATH entries in the child's environment.
  const pathKey =
    Object.keys(Subprocess.getEnvironment()).find(
      (k) => k.toUpperCase() === "PATH",
    ) || "PATH";
  // A missing working dir makes Windows refuse to start any process, and Zotero's
  // temp dir is not always created; so use our own, empty so no AGENTS.md / CLAUDE.md loads.
  const workdir = PathUtils.join(PathUtils.tempDir, "zotero-pdf-translate-cli");
  await IOUtils.makeDirectory(workdir, { ignoreExisting: true });
  const proc = await Subprocess.call({
    command,
    arguments: args,
    workdir,
    environmentAppend: true,
    environment: {
      [pathKey]: [binDir, Services.env.get("PATH")].join(
        Zotero.isWin ? ";" : ":",
      ),
    },
    stderr: "pipe",
  }).catch((e: any) => {
    throw `Could not start ${command}: ${errorText(e)}`;
  });
  if (stdin !== undefined) await proc.stdin.write(stdin);
  await proc.stdin.close();
  const readAll = async (pipe: any) => {
    let text = "";
    let chunk: string;
    while ((chunk = await pipe.readString())) text += chunk;
    return text;
  };
  // Drain both pipes together so a full stderr buffer cannot block the process.
  const [stdout, stderr] = await Promise.all([
    readAll(proc.stdout),
    readAll(proc.stderr),
  ]);
  const { exitCode } = await proc.wait();
  return { exitCode, stdout, stderr };
}

/** Subprocess rejects with plain objects ({ message, errorCode }), which String() turns into "[object Object]". */
function errorText(e: any): string {
  if (typeof e === "string") return e;
  if (e?.message) {
    return e.errorCode === undefined
      ? e.message
      : `${e.message} (code ${e.errorCode})`;
  }
  try {
    return JSON.stringify(e);
  } catch {
    return String(e);
  }
}

function tail(text: string) {
  return text.trim().split("\n").slice(-3).join(" ");
}

function alert(agent: CliAgent, text: string) {
  Services.prompt.alert(null as any, getString(`service-${agent.id}`), text);
}

/** Waits for an element of the settings window, which opens after `config` runs. */
async function findElement(elementId: string) {
  for (let i = 0; i < 50; i++) {
    for (const win of Services.wm.getEnumerator(null as any) as any) {
      const el = (win as Window).document?.getElementById(elementId);
      if (el) return el;
    }
    await Zotero.Promise.delay(100);
  }
  return null;
}

async function refreshStatus(agent: CliAgent, show: (t: string) => void) {
  try {
    const who = agent.status.parse(await runCli(agent, agent.status.args));
    show(
      who
        ? getString("service-cli-status-signed-in", { args: { who } })
        : getString("service-cli-status-signed-out"),
    );
  } catch (e) {
    show(errorText(e));
  }
}

async function signIn(agent: CliAgent, show: (t: string) => void) {
  try {
    show(getString("service-cli-status-waiting"));
    // The CLI opens the browser itself and exits once the sign-in redirect arrives.
    // shortcut: an abandoned browser sign-in leaves the CLI waiting until Zotero quits; add a kill timer if that bites.
    const r = await runCli(agent, agent.loginArgs);
    await refreshStatus(agent, show);
    if (r.exitCode !== 0) show(tail(r.stderr || r.stdout));
  } catch (e) {
    show(errorText(e));
  }
}

function createCliService(agent: CliAgent): TranslateService {
  const { id } = agent;
  return {
    id,
    type: "sentence",
    helpUrl: agent.helpUrl,
    requireExternalConfig: true,

    async translate(data) {
      const model = ((getPref(`${id}.model`) as string) || "").trim();
      if (/[&|<>^%"\r\n]/.test(model)) throw `Invalid model name: ${model}`;
      const prompt = transformPromptWithContext(
        `${id}.prompt`,
        data.langfrom,
        data.langto,
        data.raw,
        data,
      );

      data.result = getString("status-translating");
      const refresh = addon.api.getTemporaryRefreshHandler({ task: data });
      refresh();

      if (agent.direct) {
        try {
          await agent.direct(data, model, prompt, refresh);
          return;
        } catch (e) {
          // e.g. expired sign-in or a changed endpoint: the CLI refreshes its sign-in and still works.
          ztoolkit.log(`${id}: direct call failed, using the CLI`, e);
          data.result = getString("status-translating");
          refresh();
        }
      }

      const { exitCode, stdout, stderr } = await runCli(
        agent,
        agent.runArgs(model, prompt),
        agent.promptAsArg ? undefined : prompt,
      );
      if (exitCode !== 0) {
        throw `${agent.bin} exited with code ${exitCode}: ${tail(stderr || stdout)}`;
      }
      // Headless modes print only the final answer to stdout; progress goes to stderr.
      data.result = (
        agent.parseOutput ? agent.parseOutput(stdout) : stdout
      ).trim();
    },

    config(settings) {
      const current = (getPref(`${id}.model`) as string) || "";
      const stored = ((getPref(`${id}.models`) as string) || "")
        .split(",")
        .filter(Boolean);
      const models = [
        ...new Set([
          ...(stored.length ? stored : ["", ...agent.models]),
          current,
        ]),
      ];
      const statusId = `${id}-cli-account-status`;
      const show = (text: string) =>
        findElement(statusId).then((el) => el && (el.textContent = text));
      settings.addStaticRow(getString("service-cli-dialog-account"), {
        tag: "div",
        namespace: "html",
        styles: {
          display: "flex",
          alignItems: "center",
          gap: "12px",
          width: "-moz-available",
        },
        children: [
          {
            tag: "span",
            namespace: "html",
            id: statusId,
            styles: { flex: "1" },
            properties: {
              textContent: getString("service-cli-status-checking"),
            },
          },
          {
            tag: "button",
            namespace: "html",
            attributes: { type: "button" },
            styles: { flexShrink: "0", whiteSpace: "nowrap" },
            properties: { textContent: getString("service-cli-dialog-login") },
            listeners: [{ type: "click", listener: () => signIn(agent, show) }],
          },
        ],
      });
      refreshStatus(agent, show);

      settings
        .addSelectSetting({
          prefKey: `${id}.model`,
          nameKey: "service-cli-dialog-model",
          options: models.map((m) => ({
            value: m,
            label: m || getString("service-cli-model-default"),
          })),
        })
        .addTextAreaSetting({
          prefKey: `${id}.prompt`,
          nameKey: "service-chatgpt-dialog-prompt",
          placeholder: getString("service-chatgpt-dialog-prompt"),
        })
        .addTextSetting({
          prefKey: `${id}.path`,
          nameKey: "service-cli-dialog-path",
        });

      if (agent.listModels) {
        const { args, parse } = agent.listModels;
        settings.addButton(getString("service-cli-dialog-refresh"), "refresh", {
          noClose: true,
          callback: async () => {
            try {
              const r = await runCli(agent, args);
              if (r.exitCode !== 0) throw tail(r.stderr || r.stdout);
              const list = parse(r.stdout);
              if (!list.length) throw "No models found in the CLI output.";
              setPref(`${id}.models`, ["", ...list].join(","));
              alert(
                agent,
                getString("service-cli-models-refreshed", {
                  args: { count: list.length },
                }),
              );
            } catch (e) {
              alert(agent, errorText(e));
            }
          },
        });
      }
    },
  };
}

export const [Codex, ClaudeCode, Antigravity] = AGENTS.map(createCliService);
