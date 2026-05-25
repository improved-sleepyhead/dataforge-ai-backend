import { applyDecorators, UseGuards } from "@nestjs/common"

import { ServiceSignatureGuard } from "../guards/service-signature.guard"

export const ServiceAuth = () =>
  applyDecorators(UseGuards(ServiceSignatureGuard))
