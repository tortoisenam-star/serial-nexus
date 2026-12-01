import type { ProtocolPlugin } from './types.js';

export function defineProtocol(plugin: ProtocolPlugin): ProtocolPlugin {
  return plugin;
}
