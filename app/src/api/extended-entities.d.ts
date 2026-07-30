import type { Issue } from '@jetbrains/youtrack-workflow-types/workflowTypeScriptStubs';

/**
 * Extended Issue with app-specific extension properties
 */
export interface ExtendedIssue extends Issue {
  extensionProperties: {
  customNote?: string;
};
}

/**
 * Global storage extension properties for the app
 */
export interface AppGlobalStorageExtensionProperties {
  statsCache?: string;
}

/**
 * Map of entity types to their extended versions
 * Extended types have extension properties, others are 'never'
 */
export type ExtendedProperties = {
  Issue: ExtendedIssue;
  Project: never;
  Article: never;
  User: never;
  AppGlobalStorage: AppGlobalStorageExtensionProperties;
};