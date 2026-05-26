import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  UsePipes,
  ValidationPipe
} from "@nestjs/common"

import { Auth } from "src/common/decorators/auth.decorator"
import { CurrentUser } from "src/common/decorators/user.decorator"
import type { CurrentUserPayload } from "src/common/types/current-user.type"
import { ArtifactsService } from "./artifacts.service"
import { CreateSignedDownloadUrlDto } from "./dto/signed-download-url.dto"

@Controller("artifacts")
@UsePipes(new ValidationPipe({ forbidNonWhitelisted: true, whitelist: true }))
export class ArtifactsController {
  constructor(private readonly artifactsService: ArtifactsService) {}

  @Get(":artifactId")
  @Auth()
  getById(
    @Param("artifactId") artifactId: string,
    @CurrentUser() user: CurrentUserPayload
  ) {
    return this.artifactsService.getById(artifactId, user)
  }

  @Get(":artifactId/preview-summary")
  @Auth()
  getPreviewSummary(
    @Param("artifactId") artifactId: string,
    @CurrentUser() user: CurrentUserPayload
  ) {
    return this.artifactsService.getPreviewSummary(artifactId, user)
  }

  @Post(":artifactId/signed-download-url")
  @Auth()
  issueSignedDownloadUrl(
    @Param("artifactId") artifactId: string,
    @Body() dto: CreateSignedDownloadUrlDto,
    @CurrentUser() user: CurrentUserPayload
  ) {
    return this.artifactsService.issueSignedDownloadUrl(
      artifactId,
      dto.filenameHint,
      user
    )
  }
}
