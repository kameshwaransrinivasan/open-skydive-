/**
 * SET-05 Model speed for the one runtime model, Qwen3.5-2B on Ollama. Both settings use the same model, the same fixed
 * num_ctx (changing num_ctx makes Ollama reload the model, measured 11.6 s) and the same sampling. They differ only in
 * what was measured to change behaviour on this laptop (docs/QWEN_RUNTIME_REPORT.md, "SET-05"):
 * - `imageEdge`: the long edge of the screen picture the planner sees (main.ts sets `live.maxEdge` from it). Fewer image
 *   tokens means a shorter prompt evaluation before the first command.
 * - `keepAliveMin`: the least time the model stays loaded after a request. A command after the model was unloaded pays
 *   the reload (measured in the report); Fastest keeps it loaded longer, at the cost of holding its VRAM and RAM.
 */
export type ModelSpeed = 'default' | 'fastest';
export interface SpeedProfile { label: string; imageEdge: number; keepAliveMin: number; hint: string }
export const SPEED_PROFILES: Record<ModelSpeed, SpeedProfile> = {
  default: { label: 'Default', imageEdge: 1024, keepAliveMin: 0, hint: 'Sharper screen pictures. The model unloads after the idle time you set.' },
  fastest: { label: 'Fastest', imageEdge: 640, keepAliveMin: 15, hint: 'Smaller screen pictures, so the first command comes sooner; the model stays loaded for at least 15 minutes (uses about 1.6 GB of graphics memory while loaded).' },
};
export const speedProfile = (s: ModelSpeed | undefined | null): SpeedProfile => SPEED_PROFILES[s === 'fastest' ? 'fastest' : 'default'];
/** keep_alive for a request: the person's idle setting, raised to the profile's minimum. */
export const keepAliveFor = (s: ModelSpeed | undefined | null, settingMin: number) => Math.max(settingMin, speedProfile(s).keepAliveMin);
