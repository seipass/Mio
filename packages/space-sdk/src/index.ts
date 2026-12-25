export * from './theme.js';
export * from './client.js';
export * from './host.js';

export type { MioSpaceClient } from './client.js';

declare global {
  interface Window {
    MioSpace?: import('./client.js').MioSpaceClient;
  }
}
