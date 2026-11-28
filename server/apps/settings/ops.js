// 設定 (public/js/apps/settings) on the server: the account and what the host is.
import { accountInfo, changePassword, createUser } from './account.js';
import { sysInfo } from './sysinfo.js';

export const ops = { accountInfo, changePassword, createUser, sysInfo };
