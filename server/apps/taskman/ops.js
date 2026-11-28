// 工作管理員 (public/js/apps/taskman) on the server: usage figures, one process, ending a process.
import { stats } from './stats.js';
import { procInfo, kill } from './process.js';

export const ops = { stats, procInfo, kill };
