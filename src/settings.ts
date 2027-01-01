// The plugin's settings and its tab in Obsidian's settings. The Theme setting
// chooses how the Theme button starts; the toolbar still changes it for one tab.

import {
  type App,
  type Plugin,
  PluginSettingTab,
  Setting,
  type SettingDefinitionRender,
} from "obsidian";
import { DEFAULT_EXTENSIONS, normalizeExtensions } from "./extensions";

export interface ViewerSettings {
  /** Whether a new tab shows pages without styles of their own in Obsidian's theme. */
  readonly themeOn: boolean;
  /** Whether the source view wraps lines longer than the view. */
  readonly wrapSource: boolean;
  /** The file extensions that open in the viewer, normalized. */
  readonly extensions: readonly string[];
}

/** The defaults, for vaults that have saved no settings. */
export const DEFAULT_SETTINGS: ViewerSettings = {
  themeOn: true,
  wrapSource: true,
  extensions: DEFAULT_EXTENSIONS,
};

/**
 * The settings in data that Obsidian saved for the plugin. A value that is
 * missing or of the wrong type takes its default, so that a damaged or older
 * file never changes how pages open. One of a setting that the plugin no longer
 * has, such as those for scripts (#252), is ignored, and gone once it saves.
 */
export function readSettings(data: unknown): ViewerSettings {
  const saved = typeof data === "object" && data !== null ? (data as Record<string, unknown>) : {};
  const flag = (key: "themeOn" | "wrapSource"): boolean => {
    const value = saved[key];
    return typeof value === "boolean" ? value : DEFAULT_SETTINGS[key];
  };
  return {
    themeOn: flag("themeOn"),
    wrapSource: flag("wrapSource"),
    extensions: Array.isArray(saved.extensions)
      ? normalizeExtensions(saved.extensions)
      : DEFAULT_EXTENSIONS,
  };
}

/** The plugin, as the settings tab uses it. */
export interface SettingsHost extends Plugin {
  readonly settings: ViewerSettings;
  /** The listed extensions that another view opens, so the viewer does not. */
  readonly refusedExtensions: readonly string[];
  /** Whether a change of extensions applies at once, or only when the plugin loads again. */
  readonly extensionsApplyAtOnce: boolean;
  updateSettings(change: Partial<ViewerSettings>): Promise<void>;
}

export class ViewerSettingTab extends PluginSettingTab {
  constructor(
    app: App,
    private readonly host: SettingsHost,
  ) {
    super(app, host);
  }

  // Obsidian 1.13+ indexes these definitions for search and renders their controls.
  // Render callbacks keep our normalization, immediate effects, and save path.
  getSettingDefinitions() {
    const refused = this.host.refusedExtensions;
    return [
      {
        name: "Theme in new tabs",
        desc: "Show pages without styles of their own in Obsidian's theme when a tab opens. The Theme button changes it for one tab.",
        render: (setting: Setting) => {
          setting.addToggle((toggle) =>
            toggle
              .setValue(this.host.settings.themeOn)
              .onChange((value) => this.host.updateSettings({ themeOn: value })),
          );
        },
      },
      {
        name: "Wrap long lines in the source view",
        desc: "Wrap lines that are longer than the view. Turn it off to scroll sideways instead.",
        render: (setting: Setting) => {
          setting.addToggle((toggle) =>
            toggle
              .setValue(this.host.settings.wrapSource)
              .onChange((value) => this.host.updateSettings({ wrapSource: value })),
          );
        },
      },
      {
        name: "File extensions",
        desc: [
          "The extensions of the files that open in the viewer, separated by commas. The viewer shows them all as HTML. Leave it empty for html and htm.",
          refused.length > 0
            ? `Another view opens ${refused.map((extension) => `.${extension}`).join(", ")}, so the viewer does not.`
            : "",
          this.host.extensionsApplyAtOnce
            ? ""
            : "A change applies when Obsidian loads the plugin again.",
        ]
          .filter(Boolean)
          .join(" "),
        render: (setting: Setting) => {
          setting.addText((text) => {
            text
              .setPlaceholder(DEFAULT_EXTENSIONS.join(", "))
              .setValue(this.host.settings.extensions.join(", "));
            // A change applies when the field is left, not at every key.
            text.inputEl.addEventListener("change", () => {
              void this.host
                .updateSettings({ extensions: normalizeExtensions(text.getValue()) })
                .then(() => {
                  if (typeof this.update === "function") this.update();
                  else this.display();
                });
            });
          });
        },
      },
    ] satisfies SettingDefinitionRender[];
  }

  // Obsidian < 1.13 calls display(). Share the definitions so both versions
  // show the same text and controls, without importing any newer runtime API.
  display(): void {
    this.containerEl.empty();
    for (const definition of this.getSettingDefinitions()) {
      const setting = new Setting(this.containerEl)
        .setName(definition.name)
        .setDesc(definition.desc);
      definition.render(setting);
    }
  }
}
