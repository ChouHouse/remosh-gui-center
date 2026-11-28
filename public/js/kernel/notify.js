// How the kernel tells the user something or asks a question. The kernel has
// no screen of its own: the shell plugs in the real toast, dialog and app
// chooser (shell/ui.js calls setNotifier when it loads), and everything below
// the shell calls these.
//
//   toast(text, isError)        a short message that goes away by itself
//   dialog({ title, message, buttons, input })   see shell/ui.js; resolves to
//                               the chosen button's value
//   chooseApp(name, apps)       which of these apps should open the file
//                               called `name`; resolves to the app, or null
//   pickPath({ mode, title, start, name })   the system's file chooser
//                               (shell/picker.js); resolves to a path or null
let impl = {
  // Until the shell is there: the console, and "cancel" for every question.
  toast: (text) => console.warn(text),
  dialog: async ({ buttons }) => buttons.find((b) => b.cancel)?.value ?? null,
  chooseApp: async () => null,
  pickPath: async () => null,
};

export function setNotifier(parts) {
  impl = { ...impl, ...parts };
}

export const toast = (text, isError) => impl.toast(text, isError);
export const dialog = (options) => impl.dialog(options);
export const chooseApp = (name, apps) => impl.chooseApp(name, apps);
export const pickPath = (options) => impl.pickPath(options);
