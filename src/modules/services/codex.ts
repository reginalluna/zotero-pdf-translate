import { getPref, getString, transformPromptWithContext } from "../../utils";
import { TranslateService } from "./base";

// Runs the local Codex CLI (`codex exec`), so translation uses the user's own Codex login.
export const Codex: TranslateService = {
  id: "codex",
  type: "sentence",
  helpUrl: "https://github.com/openai/codex",
  requireExternalConfig: true,

  async translate(data) {
    const { Subprocess } = ChromeUtils.importESModule(
      "resource://gre/modules/Subprocess.sys.mjs",
    ) as any;

    const path = ((getPref("codex.path") as string) || "codex").trim();
    const model = ((getPref("codex.model") as string) || "").trim();
    if (model && !/^[\w.:/-]+$/.test(model)) {
      throw `Invalid Codex model name: ${model}`;
    }

    let command: string = /[\\/]/.test(path)
      ? path
      : await Subprocess.pathSearch(path).catch(() => {
          throw `Codex CLI "${path}" not found in PATH. Set its full path in the service settings.`;
        });

    // Prompt goes through stdin, so no user text is ever parsed as a command-line argument.
    const args = [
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
    ];
    if (/\.(cmd|bat)$/i.test(command)) {
      // shortcut: npm's codex.cmd shim runs through cmd.exe, which breaks on paths with spaces; set codex.path to codex.exe if it fails.
      args.unshift("/d", "/c", command);
      command = await Subprocess.pathSearch("cmd.exe");
    }

    data.result = getString("status-translating");
    addon.api.getTemporaryRefreshHandler({ task: data })();

    const proc = await Subprocess.call({
      command,
      arguments: args,
      // Empty working dir keeps Codex from loading a project's AGENTS.md.
      workdir: Zotero.getTempDirectory().path,
      environmentAppend: true,
      stderr: "pipe",
    });
    await proc.stdin.write(
      transformPromptWithContext(
        "codex.prompt",
        data.langfrom,
        data.langto,
        data.raw,
        data,
      ),
    );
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
    if (exitCode !== 0) {
      throw `Codex exited with code ${exitCode}: ${stderr.trim().split("\n").slice(-3).join(" ")}`;
    }
    // `codex exec` prints only the final answer to stdout; progress goes to stderr.
    data.result = stdout.trim();
  },

  config(settings) {
    settings
      .addTextSetting({
        prefKey: "codex.path",
        nameKey: "service-codex-dialog-path",
      })
      .addTextSetting({
        prefKey: "codex.model",
        nameKey: "service-chatgpt-dialog-model",
      })
      .addTextAreaSetting({
        prefKey: "codex.prompt",
        nameKey: "service-chatgpt-dialog-prompt",
        placeholder: getString("service-chatgpt-dialog-prompt"),
      });
  },
};
