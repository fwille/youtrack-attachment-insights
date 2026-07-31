import { ExtractRPCFromHandler } from "../backend/types/utility";
import * as globalAttachmentsSummaryGETHandler from "../backend/router/global/attachments-summary/GET";
import * as globalPermissionsGETHandler from "../backend/router/global/permissions/GET";
import * as globalRefreshCachePOSTHandler from "../backend/router/global/refresh-cache/POST";
import * as globalStatsCacheGETHandler from "../backend/router/global/stats-cache/GET";

export type ApiRouter = {
    global: {
        'attachments-summary': {
            GET: ExtractRPCFromHandler<globalAttachmentsSummaryGETHandler.Handle>;
        };
        permissions: {
            GET: ExtractRPCFromHandler<globalPermissionsGETHandler.Handle>;
        };
        'refresh-cache': {
            POST: ExtractRPCFromHandler<globalRefreshCachePOSTHandler.Handle>;
        };
        'stats-cache': {
            GET: ExtractRPCFromHandler<globalStatsCacheGETHandler.Handle>;
        };
    };
};
