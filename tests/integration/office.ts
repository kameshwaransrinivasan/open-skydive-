import type { WindowInfo } from '../../src/shared/types';

/** The modal Office 2016 shows on this laptop because Office is not activated. */
export const isActivationWizard = (x: WindowInfo, pid: number) => x.pid === pid && x.className === 'NUIDialog' && /Activation Wizard/i.test(x.title);

/**
 * Office 2016 on this laptop is not activated: a modal "Microsoft Office Activation Wizard" of the same process takes the
 * front. It is closed with WM_CLOSE, as its X button does; nothing is activated or changed. Watches for `ms` because the
 * wizard can appear some seconds after the document window. Returns what was closed, for the test's record.
 */
export async function closeActivationWizard(list: () => Promise<WindowInfo[]>, close: (hwnd: number) => Promise<unknown>, pid: number, ms = 15_000): Promise<string[]> {
  const closed: string[] = [], end = Date.now() + ms, sleep = (t: number) => new Promise((r) => setTimeout(r, t));
  while (Date.now() < end) {
    const wiz = (await list()).find((x) => isActivationWizard(x, pid));
    if (wiz) { closed.push(`closed "${wiz.title}"`); await close(wiz.hwnd); await sleep(1500); if (Date.now() > end - 12_000) break; } else await sleep(500);
  }
  return closed;
}
