import { Module } from "@nestjs/common"

import { ComputeClientService } from "./compute-client.service"
import { COMPUTE_HTTP_CLIENT, NodeFetchComputeHttpClient } from "./compute-http"
import { ComputeSignatureService } from "./compute-signature.service"

@Module({
  providers: [
    ComputeClientService,
    ComputeSignatureService,
    { provide: COMPUTE_HTTP_CLIENT, useClass: NodeFetchComputeHttpClient }
  ],
  exports: [ComputeClientService, ComputeSignatureService]
})
export class ComputeModule {}
