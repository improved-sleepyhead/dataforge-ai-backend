import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  UsePipes,
  ValidationPipe
} from "@nestjs/common"

import { Auth } from "src/common/decorators/auth.decorator"
import { CurrentUser } from "src/common/decorators/user.decorator"
import type { CurrentUserPayload } from "src/common/types/current-user.type"

import { CreateExportPackageDto } from "./dto/create-export-package.dto"
import { ExportPackageListQueryDto } from "./dto/export-package-list-query.dto"
import { ExportPackageSignedDownloadUrlDto } from "./dto/export-package-signed-download-url.dto"
import { ExportsService } from "./exports.service"

/**
 * ExportPackage APIs (PRD §5.11):
 *
 *   POST /dataset-versions/:versionId/export-packages
 *   GET  /dataset-versions/:versionId/export-packages
 *   GET  /export-packages/:exportPackageId
 *   POST /export-packages/:exportPackageId/signed-download-url
 */
@Controller()
@UsePipes(new ValidationPipe({ forbidNonWhitelisted: true, whitelist: true }))
export class ExportsController {
  constructor(private readonly exportsService: ExportsService) {}

  @Post("dataset-versions/:versionId/export-packages")
  @Auth()
  @HttpCode(202)
  create(
    @Param("versionId") versionId: string,
    @Body() dto: CreateExportPackageDto,
    @CurrentUser() user: CurrentUserPayload
  ) {
    return this.exportsService.createForVersion(versionId, dto, user)
  }

  @Get("dataset-versions/:versionId/export-packages")
  @Auth()
  list(
    @Param("versionId") versionId: string,
    @Query() query: ExportPackageListQueryDto,
    @CurrentUser() user: CurrentUserPayload
  ) {
    return this.exportsService.listForVersion(versionId, query, user)
  }

  @Get("export-packages/:exportPackageId")
  @Auth()
  getById(
    @Param("exportPackageId") exportPackageId: string,
    @CurrentUser() user: CurrentUserPayload
  ) {
    return this.exportsService.getById(exportPackageId, user)
  }

  @Post("export-packages/:exportPackageId/signed-download-url")
  @Auth()
  signedDownloadUrl(
    @Param("exportPackageId") exportPackageId: string,
    @Body() dto: ExportPackageSignedDownloadUrlDto,
    @CurrentUser() user: CurrentUserPayload
  ) {
    return this.exportsService.issueSignedDownloadUrl(
      exportPackageId,
      dto,
      user
    )
  }
}
