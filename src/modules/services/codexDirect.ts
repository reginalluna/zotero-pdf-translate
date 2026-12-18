import type { TranslateTask } from "../../utils/task";

// Calls the model endpoint the Codex CLI itself uses, with the CLI's stored ChatGPT sign-in.
// Unofficial: the endpoint and its headers can change with Codex updates, so callers fall back to the CLI.
const ENDPOINT = "https://chatgpt.com/backend-api/codex/responses";

function codexHome() {
  return (
    Services.env.get("CODEX_HOME") ||
    PathUtils.join(
      Services.env.get("USERPROFILE") || Services.env.get("HOME"),
      ".codex",
    )
  );
}

async function readAuth() {
  const auth = JSON.parse(
    await IOUtils.readUTF8(PathUtils.join(codexHome(), "auth.json")),
  );
  const { access_token, account_id } = auth.tokens || {};
  if (!access_token || !account_id) throw "No ChatGPT sign-in in auth.json";
  return { access_token, account_id };
}

/** The CLI's own default model from config.toml, so "(CLI default)" means the same thing here. */
async function defaultModel() {
  try {
    const toml = await IOUtils.readUTF8(
      PathUtils.join(codexHome(), "config.toml"),
    );
    return /^model\s*=\s*"([^"]+)"/m.exec(toml)?.[1] || "gpt-6-luna";
  } catch {
    return "gpt-6-luna";
  }
}

/** Concatenates the text deltas of a Responses API event stream. */
function streamText(raw: string) {
  let text = "";
  for (const line of raw.split("\n")) {
    if (!line.startsWith("data:")) continue;
    try {
      const ev = JSON.parse(line.slice(5));
      if (ev.type === "response.output_text.delta") text += ev.delta;
    } catch {
      // Partial line at the end of a chunk.
    }
  }
  return text;
}

export async function codexDirectTranslate(
  data: TranslateTask,
  model: string,
  prompt: string,
  refresh: () => void,
) {
  const { access_token, account_id } = await readAuth();
  const xhr = await Zotero.HTTP.request("POST", ENDPOINT, {
    headers: {
      Authorization: `Bearer ${access_token}`,
      "chatgpt-account-id": account_id,
      "Content-Type": "application/json",
      Accept: "text/event-stream",
      "OpenAI-Beta": "responses=experimental",
      originator: "codex_cli_rs",
      session_id: Zotero.Utilities.generateObjectKey(),
    },
    body: JSON.stringify({
      model: model || (await defaultModel()),
      instructions:
        "You are a translation engine. Follow the user's instructions and output only the translation.",
      input: [
        {
          type: "message",
          role: "user",
          content: [{ type: "input_text", text: prompt }],
        },
      ],
      reasoning: { effort: "low" },
      stream: true,
      store: false,
    }),
    responseType: "text",
    successCodes: false,
    requestObserver: (x: XMLHttpRequest) => {
      x.onprogress = () => {
        // Re-parse the whole stream each time: simple, and translations are short.
        data.result = streamText(x.responseText);
        refresh();
      };
    },
  });
  if (xhr.status !== 200) {
    throw `Codex endpoint returned ${xhr.status}: ${String(xhr.responseText).slice(0, 200)}`;
  }
  const text = streamText(xhr.responseText);
  if (!text.trim()) throw "Codex endpoint returned no text";
  data.result = text.trim();
}
