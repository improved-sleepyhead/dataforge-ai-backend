import {
  Controller,
  Get,
  Param,
  UsePipes,
  ValidationPipe
} from "@nestjs/common"

import { Auth } from "src/common/decorators/auth.decorator"
import { CurrentUser } from "src/common/decorators/user.decorator"
import type { CurrentUserPayload } from "src/common/types/current-user.type"

import { ReportsService } from "./reports.service"

/**
 * UI-facing read APIs for analyze outputs (PRD §3.4 + §5.6).
 *
 * Backend never proxies large artifact bodies; clients use
 * `GET /artifacts/:artifactId/signed-download-url` to obtain a short-lived
 * signed URL when downloading the underlying file.
 */
@Controller()
@UsePipes(new ValidationPipe({ forbidNonWhitelisted: true, whitelist: true }))
export class ReportsController {
  constructor(private readonly reportsService: ReportsService) {}

  @Get("dataset-versions/:versionId/reports/latest")
  @Auth()
  getLatestReport(
    @Param("versionId") versionId: string,
    @CurrentUser() user: CurrentUserPayload
  ) {
    return this.reportsService.getLatestReport(versionId, user)
  }

  @Get("dataset-versions/:versionId/recommendations")
  @Auth()
  getRecommendations(
    @Param("versionId") versionId: string,
    @CurrentUser() user: CurrentUserPayload
  ) {
    return this.reportsService.getRecommendations(versionId, user)
  }

  @Get("dataset-versions/:versionId/review-queues")
  @Auth()
  getReviewQueues(
    @Param("versionId") versionId: string,
    @CurrentUser() user: CurrentUserPayload
  ) {
    return this.reportsService.getReviewQueues(versionId, user)
  }
}
