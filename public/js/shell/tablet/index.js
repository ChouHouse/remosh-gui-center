// Tablet mode: 設定's user card switches it on (開始 › 使用者 › 平板模式), the
// dock's 桌面模式 button switches it off. See mode.js for what changes.
import { translateDom } from '../../core/i18n.js';
import { screenEl } from '../screen.js';
import './mode.js';
import './windows.js';
import './home.js';
import './dock.js';

translateDom(screenEl); // the parts made above, in the language already chosen
