import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  UsePipes,
  ValidationPipe
} from "@nestjs/common"

import { GlobalRole } from "src/common/constants/roles.constants"
import { Auth } from "src/common/decorators/auth.decorator"
import { CurrentUser } from "src/common/decorators/user.decorator"
import type { CurrentUserPayload } from "src/common/types/current-user.type"
import { AnalyzeService } from "./analyze.service"
import { DatasetVersionActionsService } from "./dataset-version-actions.service"
import { DatasetsService } from "./datasets.service"
import { AnalyzeDatasetVersionDto } from "./dto/analyze.dto"
import { CreateDatasetDto } from "./dto/create-dataset.dto"

@Controller()
@UsePipes(new ValidationPipe({ forbidNonWhitelisted: true, whitelist: true }))
export class DatasetsController {
  constructor(
    private readonly datasetsService: DatasetsService,
    private readonly datasetVersionActionsService: DatasetVersionActionsService,
    private readonly analyzeService: AnalyzeService
  ) {}

  @Post("projects/:projectId/datasets")
  @Auth(GlobalRole.ADMIN, GlobalRole.ML_ENGINEER, GlobalRole.DATA_STEWARD)
  create(
    @Param("projectId") projectId: string,
    @Body() dto: CreateDatasetDto,
    @CurrentUser() user: CurrentUserPayload
  ) {
    return this.datasetsService.create(projectId, dto, user)
  }

  @Get("projects/:projectId/datasets")
  @Auth()
  listForProject(
    @Param("projectId") projectId: string,
    @CurrentUser() user: CurrentUserPayload
  ) {
    return this.datasetsService.listForProject(projectId, user)
  }

  @Get("datasets/:datasetId")
  @Auth()
  getById(
    @Param("datasetId") datasetId: string,
    @CurrentUser() user: CurrentUserPayload
  ) {
    return this.datasetsService.getById(datasetId, user)
  }

  @Get("datasets/:datasetId/versions")
  @Auth()
  listVersions(
    @Param("datasetId") datasetId: string,
    @CurrentUser() user: CurrentUserPayload
  ) {
    return this.datasetsService.listVersions(datasetId, user)
  }

  @Get("dataset-versions/:versionId/available-actions")
  @Auth()
  getAvailableActions(
    @Param("versionId") versionId: string,
    @CurrentUser() user: CurrentUserPayload
  ) {
    return this.datasetVersionActionsService.getAvailableActions(
      versionId,
      user
    )
  }

  @Post("dataset-versions/:versionId/analyze")
  @Auth()
  @HttpCode(202)
  analyze(
    @Param("versionId") versionId: string,
    @Body() dto: AnalyzeDatasetVersionDto,
    @CurrentUser() user: CurrentUserPayload
  ) {
    return this.analyzeService.analyze(
      versionId,
      { idempotencyKey: dto.idempotencyKey },
      user
    )
  }
}
