import type { ExtendedAppGlobalStorage, ExtendedIssue, AppGlobalStorageExtensionProperties } from './extended-entities.js';

/**
 * Issue context with extended entity (includes extension properties)
 */
export type ExtendedIssueCtx<T extends import('@jetbrains/youtrack-apps-tools/dx').IssueCtx> =
  Omit<T, 'issue'> & { issue: ExtendedIssue };

/**
 * Extended global context with app-specific global storage extension properties
 */
export type ExtendedGlobalCtx<T extends import('@jetbrains/youtrack-apps-tools/dx').GlobalCtx> =
  Omit<T, 'globalStorage'> & {
    globalStorage: {
      extensionProperties: AppGlobalStorageExtensionProperties;
    };
  };
