import {type HostAPI} from '../../@types/globals';
import {type ApiRouter} from './api';
import {appId} from '../app-id';
import {createApiLogger} from '../common/utils/logger';
import {createApi as createApiBase} from '@jetbrains/youtrack-apps-tools/dx/api';

export const createApi = <T extends ApiRouter>(host: HostAPI) => {
  // `@jetbrains/youtrack-apps-tools/dx/api`'s own `HostAPI` type (unexported,
  // so it can't be imported and reconciled directly) declares `fetchApp`'s
  // options.query as `unknown`, while our @types/globals.d.ts HostAPI (via
  // ring-ui-built's RequestParams) declares it as `Record<string, unknown>
  // | undefined` — two independently-authored types for what's the same
  // real object at runtime, and structurally incompatible from tsc's
  // perspective. `Parameters<typeof createApiBase>[0]` pulls the exact
  // type this call needs without having to name or duplicate it.
  return createApiBase<T>(host as Parameters<typeof createApiBase>[0], {
    appId,
    loggerFactory: (scope) => createApiLogger(scope),
    // Only validate in dev builds — tree-shakes api.zod.ts out of production bundles
    zodImport: import.meta.env.DEV ? () => import('./api.zod') : undefined
  });
};
