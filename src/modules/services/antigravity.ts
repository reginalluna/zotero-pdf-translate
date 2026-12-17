import { getPref, getString } from "../../utils";
import { TranslateService } from "./base";
import { gptTranslate } from "./gpt";

// Antigravity has no public API: this talks to a local OpenAI-compatible proxy that serves Antigravity models.
export const Antigravity: TranslateService = {
  id: "antigravity",
  type: "sentence",
  requireExternalConfig: true,
  defaultSecret: "",

  async translate(data) {
    return await gptTranslate(
      getPref("antigravity.endPoint") as string,
      getPref("antigravity.model") as string,
      parseFloat(getPref("antigravity.temperature") as string),
      "antigravity",
      data,
      getPref("antigravity.stream") as boolean,
    );
  },

  config(settings) {
    settings
      .addTextSetting({
        prefKey: "antigravity.endPoint",
        nameKey: "service-chatgpt-dialog-endPoint",
      })
      .addTextSetting({
        prefKey: "antigravity.model",
        nameKey: "service-chatgpt-dialog-model",
      })
      .addNumberSetting({
        prefKey: "antigravity.temperature",
        nameKey: "service-chatgpt-dialog-temperature",
        min: 0,
        max: 2,
        step: 0.1,
      })
      .addTextAreaSetting({
        prefKey: "antigravity.prompt",
        nameKey: "service-chatgpt-dialog-prompt",
        placeholder: getString("service-chatgpt-dialog-prompt"),
      })
      .addCheckboxSetting({
        prefKey: "antigravity.stream",
        nameKey: "service-chatgpt-dialog-stream",
      });
  },
};
