// tmux 終端管理器 (public/js/apps/tmux) on the server.
import { tmuxList, tmuxDo } from './tmux.js';

export const ops = { list: tmuxList, do: tmuxDo };
