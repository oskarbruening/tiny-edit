import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  Settings,
  SETTINGS_TITLE,
  themeLabel,
  type SettingsSnapshot,
} from "../../../../src/renderer/settings/settings";
import { defaultState } from "../../../../src/shared/state";
import { BUILTIN_THEMES, MEADOW } from "../../../../src/shared/themes";

const snapshot = (over: Partial<SettingsSnapshot> = {}): SettingsSnapshot => ({
  theme: defaultState().theme,
  fontSize: 14,
  highlight: true,
  autoUpdate: true,
  themes: BUILTIN_THEMES,
  ...over,
});

function make() {
  const host = document.createElement("div");
  document.body.append(host);
  const hooks = {
    onTheme: vi.fn(),
    onFontSize: vi.fn(),
    onHighlight: vi.fn(),
    onAutoUpdate: vi.fn(),
    onClose: vi.fn(),
  };
  const settings = new Settings(host, hooks);
  const q = <T extends Element>(sel: string) => host.querySelector<T>(sel)!;
  return { host, hooks, settings, q };
}

beforeEach(() => document.body.replaceChildren());

describe("Settings", () => {
  it("builds a hidden dialog with title, theme controls, slider, highlight switch and Done", () => {
    const { host, q } = make();
    expect(host.hidden).toBe(true);
    expect(host.classList.contains("settings")).toBe(true);
    expect(q(".settings__panel").getAttribute("role")).toBe("dialog");
    expect(q(".settings__title").textContent).toBe(SETTINGS_TITLE);
    expect(q<HTMLInputElement>(".settings__font").type).toBe("range");
    expect(q<HTMLInputElement>(".settings__font").min).toBe("10");
    expect(q<HTMLInputElement>(".settings__font").max).toBe("18");
    expect(q<HTMLInputElement>("#settings-highlight").type).toBe("checkbox");
    expect(q<HTMLLabelElement>("label[for='settings-highlight']").textContent).toBe("Syntax highlighting");
    expect([...host.querySelectorAll(".settings__heading")].map((h) => h.textContent)).toEqual([
      "Theme",
      "Editor",
      "Updates",
    ]);
    expect(q(".settings__done").textContent).toBe("Done");
  });

  it("update() reflects mode, selections, enablement and the font size", () => {
    const { settings, q } = make();
    settings.update(snapshot());
    expect(q<HTMLInputElement>("#settings-mode-auto").checked).toBe(true);
    expect(q<HTMLInputElement>("#settings-mode-fixed").checked).toBe(false);
    const light = q<HTMLSelectElement>(".settings__light");
    const dark = q<HTMLSelectElement>(".settings__dark");
    const fixed = q<HTMLSelectElement>(".settings__fixed");
    expect([...light.options].map((o) => o.textContent)).toEqual([
      "Meadow",
      "Catppuccin Latte",
      "macOS Light",
    ]);
    expect([...dark.options].map((o) => o.value)).toEqual([
      "tokyo-night",
      "catppuccin-frappe",
      "catppuccin-macchiato",
      "catppuccin-mocha",
      "macos-dark",
    ]);
    expect(light.value).toBe("macos-light");
    expect(dark.value).toBe("macos-dark");
    expect(fixed.options).toHaveLength(8);
    expect(fixed.disabled).toBe(true);
    expect(light.disabled).toBe(false);
    expect(q<HTMLInputElement>(".settings__font").value).toBe("14");
    expect(q(".settings__font-value").textContent).toBe("14 px");
    expect(q<HTMLInputElement>("#settings-highlight").checked).toBe(true);

    settings.update(
      snapshot({
        theme: { mode: "fixed", light: "meadow", dark: "tokyo-night", fixed: "catppuccin-latte" },
        fontSize: 11,
        highlight: false,
      }),
    );
    expect(q<HTMLInputElement>("#settings-highlight").checked).toBe(false);
    expect(q<HTMLInputElement>("#settings-mode-fixed").checked).toBe(true);
    expect(fixed.disabled).toBe(false);
    expect(light.disabled).toBe(true);
    expect(dark.disabled).toBe(true);
    expect(fixed.value).toBe("catppuccin-latte");
    expect(dark.value).toBe("tokyo-night");
    expect(q<HTMLInputElement>(".settings__font").value).toBe("11");
    expect(q(".settings__font-value").textContent).toBe("11 px");

    // A zoomed size outside the slider pins the thumb to the end but shows the real size.
    settings.update(snapshot({ fontSize: 30 }));
    expect(q<HTMLInputElement>(".settings__font").value).toBe("18");
    expect(q(".settings__font-value").textContent).toBe("30 px");
    settings.update(snapshot({ fontSize: 8 }));
    expect(q<HTMLInputElement>(".settings__font").value).toBe("10");
    expect(q(".settings__font-value").textContent).toBe("8 px");
  });

  it("labels custom themes like the menu and leaves a vanished theme unselected", () => {
    const { settings, q } = make();
    const mine = { ...MEADOW, id: "mine", name: "Mine", builtin: false };
    expect(themeLabel(mine)).toBe("Mine (custom)");
    expect(themeLabel(MEADOW)).toBe("Meadow");
    settings.update(
      snapshot({
        themes: [...BUILTIN_THEMES, mine],
        theme: { mode: "fixed", light: "meadow", dark: "catppuccin-mocha", fixed: "gone" },
      }),
    );
    const fixed = q<HTMLSelectElement>(".settings__fixed");
    expect([...fixed.options].map((o) => o.textContent)).toContain("Mine (custom)");
    expect(fixed.selectedIndex).toBe(-1);
  });

  it("reports theme changes with the rest of the theme state intact", () => {
    const { settings, hooks, q } = make();
    settings.update(snapshot());
    const fixedRadio = q<HTMLInputElement>("#settings-mode-fixed");
    fixedRadio.checked = true;
    fixedRadio.dispatchEvent(new Event("change"));
    expect(hooks.onTheme).toHaveBeenLastCalledWith({ ...defaultState().theme, mode: "fixed" });

    const autoRadio = q<HTMLInputElement>("#settings-mode-auto");
    autoRadio.checked = true;
    fixedRadio.checked = false;
    autoRadio.dispatchEvent(new Event("change"));
    expect(hooks.onTheme).toHaveBeenLastCalledWith({ ...defaultState().theme, mode: "auto" });

    const light = q<HTMLSelectElement>(".settings__light");
    light.value = "catppuccin-latte";
    light.dispatchEvent(new Event("change"));
    expect(hooks.onTheme).toHaveBeenLastCalledWith({ ...defaultState().theme, light: "catppuccin-latte" });

    const dark = q<HTMLSelectElement>(".settings__dark");
    dark.value = "tokyo-night";
    dark.dispatchEvent(new Event("change"));
    expect(hooks.onTheme).toHaveBeenLastCalledWith({ ...defaultState().theme, dark: "tokyo-night" });

    const fixed = q<HTMLSelectElement>(".settings__fixed");
    fixed.value = "catppuccin-frappe";
    fixed.dispatchEvent(new Event("change"));
    expect(hooks.onTheme).toHaveBeenLastCalledWith({ ...defaultState().theme, fixed: "catppuccin-frappe" });
    expect(hooks.onTheme).toHaveBeenCalledTimes(5);
  });

  it("ignores theme control events before the first update(); the slider clamps garbage", () => {
    const { hooks, q } = make();
    q<HTMLInputElement>("#settings-mode-fixed").dispatchEvent(new Event("change"));
    q<HTMLSelectElement>(".settings__fixed").dispatchEvent(new Event("change"));
    expect(hooks.onTheme).not.toHaveBeenCalled();
    const slider = q<HTMLInputElement>(".settings__font");
    slider.value = "99"; // the DOM clamps to max
    slider.dispatchEvent(new Event("input"));
    expect(hooks.onFontSize).toHaveBeenLastCalledWith(18);
    slider.value = "abc"; // non-numeric: the DOM resets a range to its midpoint
    slider.dispatchEvent(new Event("input"));
    expect(hooks.onFontSize).toHaveBeenLastCalledWith(14);
  });

  it("reports the highlight switch as a boolean", () => {
    const { settings, hooks, q } = make();
    settings.update(snapshot());
    const box = q<HTMLInputElement>("#settings-highlight");
    box.checked = false;
    box.dispatchEvent(new Event("change"));
    expect(hooks.onHighlight).toHaveBeenLastCalledWith(false);
    box.checked = true;
    box.dispatchEvent(new Event("change"));
    expect(hooks.onHighlight).toHaveBeenLastCalledWith(true);
    expect(hooks.onHighlight).toHaveBeenCalledTimes(2);
  });

  it("moves in 1 px steps and shows the value live", () => {
    const { settings, hooks, q } = make();
    settings.update(snapshot());
    const slider = q<HTMLInputElement>(".settings__font");
    expect(slider.step).toBe("1");
    for (let px = 10; px <= 18; px++) {
      slider.value = String(px);
      slider.dispatchEvent(new Event("input"));
      expect(hooks.onFontSize).toHaveBeenLastCalledWith(px);
      expect(q(".settings__font-value").textContent).toBe(`${px} px`);
    }
  });

  it("opens, toggles, closes on Esc / backdrop / Done, and reports close once", () => {
    const { settings, hooks, host, q } = make();
    settings.update(snapshot());
    settings.open();
    expect(settings.visible).toBe(true);
    expect(document.activeElement).toBe(q(".settings__panel"));
    settings.open(); // idempotent
    settings.toggle();
    expect(settings.visible).toBe(false);
    expect(hooks.onClose).toHaveBeenCalledTimes(1);
    settings.close(); // already closed: no second report
    expect(hooks.onClose).toHaveBeenCalledTimes(1);

    settings.toggle();
    expect(settings.visible).toBe(true);
    host.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(settings.visible).toBe(false);

    settings.open();
    q(".settings__panel").dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); // inside: stays
    expect(settings.visible).toBe(true);
    host.dispatchEvent(new KeyboardEvent("keydown", { key: "a" })); // other keys: stays
    expect(settings.visible).toBe(true);
    host.dispatchEvent(new MouseEvent("mousedown")); // backdrop
    expect(settings.visible).toBe(false);

    settings.open();
    q<HTMLButtonElement>(".settings__done").click();
    expect(settings.visible).toBe(false);
    expect(hooks.onClose).toHaveBeenCalledTimes(4);
  });

  it("traps Tab inside the dialog: wrapping at both ends, skipping disabled controls", () => {
    const { settings, host, q } = make();
    settings.update(snapshot()); // auto mode: the Fixed select is disabled
    settings.open();
    const tab = (shift = false) =>
      host.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey: shift, cancelable: true }));
    const done = q<HTMLButtonElement>(".settings__done");
    const first = q<HTMLInputElement>("#settings-mode-auto");
    // From the panel itself, Shift+Tab goes to the last control.
    expect(tab(true)).toBe(false);
    expect(document.activeElement).toBe(done);
    expect(tab(false)).toBe(false); // from the last control, Tab wraps to the first
    expect(document.activeElement).toBe(first);
    expect(tab(true)).toBe(false); // and back
    expect(document.activeElement).toBe(done);
    q<HTMLSelectElement>(".settings__light").focus();
    expect(tab(false)).toBe(true); // in the middle the browser moves focus itself
    expect(document.activeElement).toBe(q(".settings__light"));
    settings.update(
      snapshot({ theme: { mode: "fixed", light: "meadow", dark: "tokyo-night", fixed: "meadow" } }),
    );
    done.focus();
    tab(false);
    expect(document.activeElement).toBe(first);
    q<HTMLSelectElement>(".settings__fixed").focus(); // enabled now, and inside the loop
    expect(tab(false)).toBe(true);
  });

  it("has an Updates section whose checkbox mirrors and reports autoUpdate", () => {
    const { settings, hooks, q } = make();
    settings.update(snapshot({ autoUpdate: false }));
    const box = q<HTMLInputElement>("#settings-auto-update");
    expect(box.type).toBe("checkbox");
    expect(box.checked).toBe(false);
    expect(box.closest("label")!.textContent).toBe("Check for updates automatically (at most once a day)");
    const headings = [...document.querySelectorAll(".settings__heading")].map((h) => h.textContent);
    expect(headings).toContain("Updates");
    box.checked = true;
    box.dispatchEvent(new Event("change"));
    expect(hooks.onAutoUpdate).toHaveBeenCalledWith(true);
    settings.update(snapshot({ autoUpdate: true }));
    expect(box.checked).toBe(true);
  });
});
