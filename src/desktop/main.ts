import { join } from "node:path";
import { app, BrowserWindow, dialog, Menu, nativeTheme, screen, session, shell } from "electron";
import { orchaFolder } from "../connector/t3/tokenStore";
import type { RunningServer } from "../server";
import { portTaken, startOrcha } from "../server/start";
import { browserLink, isOrcha, PAGE_LIMITS } from "./links";
import { openVoiceTyping } from "./voice";
import { readPlace, savePlace, SMALLEST } from "./place";

/** The browser keeps small settings per address, so use the same port each time when it is free. */
const PORT = 41_739;
const BACKGROUND = "#0a0a0a";

/** Everything Orcha keeps is in one folder. Tests choose another one with --user-data-dir. */
if (!app.commandLine.hasSwitch("user-data-dir")) app.setPath("userData", orchaFolder());

let window: BrowserWindow | null = null;
let server: RunningServer | null = null;

/** Error texts can hold the address with its secret, so they are never shown or logged. */
function fail(): void {
  dialog.showErrorBox("Orcha had to stop", "Something went wrong. Please open Orcha again.");
  app.exit(1);
}
process.on("uncaughtException", fail);
process.on("unhandledRejection", fail);

if (app.requestSingleInstanceLock()) {
  app.on("second-instance", () => {
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  app.on("window-all-closed", () => app.quit());
  app.on("will-quit", () => void server?.close());
  void app.whenReady().then(open);
} else {
  app.quit();
}

/** The shortcut goes to whatever has the focus, so only when that is Orcha. */
async function dictate(): Promise<void> {
  if (!window?.isFocused()) throw new Error("Click into the message box and try again.");
  openVoiceTyping();
}

async function open(): Promise<void> {
  Menu.setApplicationMenu(null);
  nativeTheme.themeSource = "dark";
  // Both are next to each other in the build: dist/desktop and dist/app.
  const appFolder = join(import.meta.dirname, "..", "app");
  const start = (port: number) => startOrcha(appFolder, app.getPath("userData"), port, dictate);
  server = await start(PORT).catch((error) => {
    if (portTaken(error)) return start(0);
    throw error;
  });
  const { url } = server;
  const { origin } = new URL(url);

  const rules = session.defaultSession;
  rules.setPermissionRequestHandler((_contents, _permission, answer) => answer(false));
  rules.setPermissionCheckHandler(() => false);
  rules.on("will-download", (event) => event.preventDefault());

  const file = join(app.getPath("userData"), "window.json");
  const { maximized, ...place } = readPlace(file, screen.getAllDisplays().map((display) => display.workArea));
  window = new BrowserWindow({
    ...place,
    minWidth: SMALLEST.width,
    minHeight: SMALLEST.height,
    title: "Orcha",
    backgroundColor: BACKGROUND,
    show: false,
    // The packaged program has its own icon.
    ...(app.isPackaged ? {} : { icon: join(app.getAppPath(), "build", "icon.ico") }),
    webPreferences: { ...PAGE_LIMITS, devTools: !app.isPackaged },
  });
  const opened = window;
  const { webContents } = opened;

  const stay = (event: { readonly url: string; preventDefault(): void }) => {
    if (!isOrcha(event.url, origin)) event.preventDefault();
  };
  webContents.on("will-redirect", stay);
  webContents.on("will-frame-navigate", stay);
  webContents.on("will-attach-webview", (event) => event.preventDefault());
  webContents.setWindowOpenHandler(({ url: address }) => {
    const link = browserLink(address);
    if (link !== null) void shell.openExternal(link).catch(() => {});
    return { action: "deny" };
  });
  webContents.on("render-process-gone", (_event, { reason }) => {
    if (reason !== "clean-exit") fail();
  });

  opened.once("ready-to-show", () => {
    if (maximized) opened.maximize();
    opened.show();
  });
  opened.on("close", () => savePlace(file, opened.getNormalBounds(), opened.isMaximized()));
  opened.on("closed", () => (window = null));
  // Without this listener Electron prints the address, with its secret. -3 is a blocked or interrupted load.
  webContents.on("did-fail-load", (_event, code, _text, _address, isMainFrame) => {
    if (isMainFrame && code !== -3) fail();
  });
  await opened.loadURL(url).catch(() => {});
}
