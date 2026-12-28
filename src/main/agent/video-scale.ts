import { nativeImage } from 'electron';
import { fitEdge, type Scaler } from './video';

/** The app's frame scaler: Electron's own image code, in memory only (main process). Quality 80 as measured in LIVE_VIDEO_REPORT. */
export const electronScaler = (quality = 80): Scaler => async (jpeg, longEdge) => {
  const img = nativeImage.createFromBuffer(Buffer.from(jpeg, 'base64')), s = img.getSize(), t = fitEdge(s.width, s.height, longEdge);
  if (t.width === s.width && t.height === s.height) return { jpeg, width: s.width, height: s.height };
  const r = img.resize({ width: t.width, height: t.height, quality: 'good' });
  return { jpeg: r.toJPEG(quality).toString('base64'), width: t.width, height: t.height };
};
