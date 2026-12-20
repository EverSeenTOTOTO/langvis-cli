/**
 * @license
 * Copyright 2025 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Returns a standardized error message for features disabled by admin settings.
 *
 * @param featureName The name of the disabled feature
 * @returns The formatted error message
 */
export function getAdminErrorMessage(featureName: string): string {
  return `${featureName} is disabled by your administrator. To enable it, please request an update to the settings at: https://goo.gle/manage-gemini-cli`;
}

/**
 * Returns a standardized error message for MCP servers blocked by the admin allowlist.
 *
 * @param blockedServers List of blocked server names
 * @returns The formatted error message
 */
export function getAdminBlockedMcpServersMessage(
  blockedServers: string[],
): string {
  const count = blockedServers.length;
  const serverText = count === 1 ? 'server is' : 'servers are';

  return `${count} MCP ${serverText} not allowlisted by your administrator. To enable ${
    count === 1 ? 'it' : 'them'
  }, please request an update to the settings at: https://goo.gle/manage-gemini-cli`;
}
