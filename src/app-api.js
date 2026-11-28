// What an app's server side (server/apps/<id>/) may use from the server: a
// small, fixed set, so the server's own files can change underneath. Each app
// folder has an ops.js exporting
//   ops       { name: handler(ctx, args) }  -> called by the page as "<app id>.<name>"
//             ctx = { client, sftp, env, session }; args = the request's arguments
//   dispose?  (session) => void  -> the session ended: let go of what it held
export { execCapture } from './ssh.js';
export { call, codeError, reqPath, joinPath, baseName, typeOf, entry } from './util.js';
