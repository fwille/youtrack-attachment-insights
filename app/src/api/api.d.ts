import { ExtractRPCFromHandler } from "../backend/types/utility";
import * as globalAttachmentsSummaryGETHandler from "../backend/router/global/attachments-summary/GET";
import * as globalDemoGETHandler from "../backend/router/global/demo/GET";
import * as globalEchoPOSTHandler from "../backend/router/global/echo/POST";
import * as globalPermissionsGETHandler from "../backend/router/global/permissions/GET";
import * as globalRefreshCachePOSTHandler from "../backend/router/global/refresh-cache/POST";
import * as globalStatsCacheGETHandler from "../backend/router/global/stats-cache/GET";
import * as issueDetailsGETHandler from "../backend/router/issue/details/GET";
import * as projectDemoGETHandler from "../backend/router/project/demo/GET";

export type ApiRouter = {
    global: {
        'attachments-summary': {
            GET: ExtractRPCFromHandler<globalAttachmentsSummaryGETHandler.Handle>;
        };
        demo: {
            GET: ExtractRPCFromHandler<globalDemoGETHandler.Handle>;
        };
        echo: {
            POST: ExtractRPCFromHandler<globalEchoPOSTHandler.Handle>;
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
    issue: {
        details: {
            GET: ExtractRPCFromHandler<issueDetailsGETHandler.Handle>;
        };
    };
    project: {
        demo: {
            GET: ExtractRPCFromHandler<projectDemoGETHandler.Handle>;
        };
    };
};
