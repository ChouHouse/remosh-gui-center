// 設定 › 平板 › 桌面: how the tablet home screen lays out its icons. Shows at
// once and is saved in the background (like the taskbar's settings).
import { updateSettings } from '../../kernel/settings.js';

export const setTabletLayout = (change) =>
  updateSettings((s) => {
    Object.assign(s.tablet, change);
  }, { optimistic: true });
