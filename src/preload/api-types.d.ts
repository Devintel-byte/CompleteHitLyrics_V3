import type { AdminApi, PlayerApi } from '../shared/ipc';

declare global {
  interface Window {
    cth: PlayerApi;
    cthAdmin: AdminApi;
  }
}
export {};
