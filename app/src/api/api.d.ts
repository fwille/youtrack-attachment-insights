import { ExtractRPCFromHandler } from "../backend/types/utility";
import * as globalAttachmentsSummaryGETHandler from "../backend/router/global/attachments-summary/GET";
import * as globalDemoGETHandler from "../backend/router/global/demo/GET";
import * as globalEchoPOSTHandler from "../backend/router/global/echo/POST";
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
