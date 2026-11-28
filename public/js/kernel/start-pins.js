// The apps pinned to the start menu (settings: start.pinned; every app until
// it is changed). The start menu shows them; the desktop and the file cabinet
// offer 釘選到開始 through pinApp.
import { errText } from '../core/errors.js';
import { toast } from './notify.js';
import { getSettings, updateSettings } from './settings.js';
import { listApps } from './apps.js';
import { tt } from '../core/i18n.js';

export const startPinnedIds = () => getSettings().start.pinned ?? listApps().map((app) => app.id);
const setPinned = (ids) =>
  updateSettings((s) => {
    s.start.pinned = ids;
  }, { optimistic: true }).catch((err) => toast(tt('無法儲存釘選：{0}', errText(err)), true));
export const isPinned = (id) => startPinnedIds().includes(id);
export const pinApp = (id) => (isPinned(id) ? null : setPinned([...startPinnedIds(), id]));
export const unpinApp = (id) => setPinned(startPinnedIds().filter((x) => x !== id));
