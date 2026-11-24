/**
 * Single sandboxed preload (sandboxed preloads cannot load shared chunks).
 * Exposes ONLY the API for the page it is loaded into. Every call is still checked in the main process
 * against the sending window, authenticated (admin) and validated with zod.
 */
import { contextBridge, ipcRenderer } from 'electron';
import { AdminChannels, LeaderboardChannels, LeaderboardEvents, PlayerChannels, PlayerEvents } from '../shared/channels';
import type { AdminApi, BoardApi, PlayerApi } from '../shared/ipc';

const invoke = (channel: string) => (payload?: unknown) => ipcRenderer.invoke(channel, payload);
const subscribe = (channel: string) => (cb: () => void) => {
  const listener = () => cb();
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};
/** Like `subscribe`, but passes the main process's single string argument through. */
const subscribeWith = (channel: string) => (cb: (reason: string) => void) => {
  const listener = (_e: unknown, reason: string) => cb(reason);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

const path = (globalThis as { location?: { pathname: string } }).location?.pathname ?? '';
const isAdmin = /\/admin\.html$/.test(path);
const isBoard = /\/leaderboard\.html$/.test(path);

if (isBoard) {
  // Read-only display surface: two getters and a refresh signal, nothing that can change state.
  const api = Object.fromEntries(Object.entries(LeaderboardChannels).map(([name, channel]) => [name, invoke(channel as string)])) as unknown as BoardApi;
  api.onChanged = subscribe(LeaderboardEvents.changed);
  contextBridge.exposeInMainWorld('cthBoard', api);
} else if (isAdmin) {
  const api = Object.fromEntries(Object.entries(AdminChannels).map(([name, channel]) => [name, invoke(channel as string)])) as unknown as AdminApi;
  contextBridge.exposeInMainWorld('cthAdmin', api);
} else {
  const api = Object.fromEntries(Object.entries(PlayerChannels).map(([name, channel]) => [name, invoke(channel as string)])) as unknown as PlayerApi;
  api.onAdminRequested = subscribe(PlayerEvents.adminRequested);
  api.onContentChanged = subscribe(PlayerEvents.contentChanged);
  api.onInterrupted = subscribeWith(PlayerEvents.interrupted);
  api.onVisibility = ((cb: (onScreen: boolean) => void) => {
    const listener = (_e: unknown, onScreen: boolean) => cb(onScreen);
    ipcRenderer.on(PlayerEvents.visibility, listener);
    return () => ipcRenderer.removeListener(PlayerEvents.visibility, listener);
  }) as PlayerApi['onVisibility'];
  contextBridge.exposeInMainWorld('cth', api);
}
