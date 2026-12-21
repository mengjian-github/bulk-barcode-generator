// Local label presets: the tool keeps up to PRESET_LIMIT saved settings on the
// device only — never sent anywhere. Shared by the home tool and the books tool.

export const PRESET_LIMIT = 3;

export type Preset = {
  name: string;
  format: string;
  height: number;
  moduleWidth: number;
  caption: string;
  showText: boolean;
};

const KEY = "bbg-presets";

export function loadPresets(): Preset[] {
  try {
    const saved = localStorage.getItem(KEY);
    if (!saved) return [];
    const parsed = JSON.parse(saved) as Preset[];
    return Array.isArray(parsed) ? parsed.slice(0, PRESET_LIMIT) : [];
  } catch {
    return [];
  }
}

/** Persist one preset. Returns false when the device is already at PRESET_LIMIT. */
export function savePreset(preset: Preset): boolean {
  const presets = loadPresets();
  if (presets.length >= PRESET_LIMIT) return false;
  try {
    localStorage.setItem(KEY, JSON.stringify([...presets, preset]));
    return true;
  } catch {
    return false;
  }
}

export function removePreset(index: number): Preset[] {
  const presets = loadPresets().filter((_, i) => i !== index);
  try {
    localStorage.setItem(KEY, JSON.stringify(presets));
  } catch {
    /* storage unavailable */
  }
  return presets;
}
