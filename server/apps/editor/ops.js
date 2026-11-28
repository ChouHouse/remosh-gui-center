// Procoder (public/js/apps/editor) on the server: the files its language analysers need.
import { pyCollect } from './python.js';
import { jsCollect } from './node.js';

export const ops = { pyCollect, jsCollect };
