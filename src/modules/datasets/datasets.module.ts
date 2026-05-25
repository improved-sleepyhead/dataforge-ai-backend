import { Module } from "@nestjs/common"

import { PrismaModule } from "../../prisma/prisma.module"
import { DatasetsController } from "./datasets.controller"
import { DatasetsService } from "./datasets.service"
import { DatasetVersionPolicyService } from "./policies/dataset-version-policy.service"

@Module({
  imports: [PrismaModule],
  controllers: [DatasetsController],
  providers: [DatasetsService, DatasetVersionPolicyService],
  exports: [DatasetsService, DatasetVersionPolicyService]
})
export class DatasetsModule {}
