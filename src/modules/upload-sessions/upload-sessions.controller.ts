import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  Req,
  UsePipes,
  ValidationPipe
} from "@nestjs/common"

import { Auth } from "src/common/decorators/auth.decorator"
import { CurrentUser } from "src/common/decorators/user.decorator"
import type { CurrentUserPayload } from "src/common/types/current-user.type"

import { CompleteUploadSessionDto } from "./dto/complete-upload-session.dto"
import { CreateUploadSessionDto } from "./dto/create-upload-session.dto"
import { UploadSessionsService } from "./upload-sessions.service"

interface RawBodyLikeRequest {
  headers: Record<string, string | string[] | undefined>
}

const CONTENT_TYPE_JSON = /^application\/json(\s*;.*)?$/i

/**
 * Controllers for direct-to-object-storage upload sessions.
 *
 * Backend NEVER accepts raw file bodies — every endpoint here is JSON-only and
 * rejects multipart/octet-stream traffic with a stable error code. Raw archive
 * upload happens directly between the browser and object storage through the
 * signed PUT URL returned by `POST /datasets/:datasetId/upload-sessions`.
 */
@Controller()
@UsePipes(new ValidationPipe({ forbidNonWhitelisted: true, whitelist: true }))
export class UploadSessionsController {
  constructor(private readonly uploadSessionsService: UploadSessionsService) {}

  @Post("datasets/:datasetId/upload-sessions")
  @Auth()
  @Header("Cache-Control", "no-store")
  createSession(
    @Param("datasetId") datasetId: string,
    @Body() dto: CreateUploadSessionDto,
    @CurrentUser() user: CurrentUserPayload,
    @Req() request: RawBodyLikeRequest
  ) {
    assertJsonRequest(request)
    return this.uploadSessionsService.create(datasetId, dto, user)
  }

  @Get("upload-sessions/:uploadSessionId")
  @Auth()
  getSession(
    @Param("uploadSessionId") uploadSessionId: string,
    @CurrentUser() user: CurrentUserPayload
  ) {
    return this.uploadSessionsService.getById(uploadSessionId, user)
  }

  @Post("upload-sessions/:uploadSessionId/complete")
  @Auth()
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  complete(
    @Param("uploadSessionId") uploadSessionId: string,
    @Body() dto: CompleteUploadSessionDto,
    @CurrentUser() user: CurrentUserPayload,
    @Req() request: RawBodyLikeRequest
  ) {
    assertJsonRequest(request)
    return this.uploadSessionsService.complete(uploadSessionId, dto, user)
  }

  @Post("upload-sessions/:uploadSessionId/abort")
  @Auth()
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  abort(
    @Param("uploadSessionId") uploadSessionId: string,
    @CurrentUser() user: CurrentUserPayload,
    @Req() request: RawBodyLikeRequest
  ) {
    assertJsonRequest(request)
    return this.uploadSessionsService.abort(uploadSessionId, user)
  }
}

/**
 * Defense-in-depth: even though Nest's JSON body parser is the only parser
 * registered for these routes, we explicitly reject non-JSON content types so
 * malformed clients never accidentally stream raw archive bytes through the
 * NestJS process.
 */
function assertJsonRequest(request: RawBodyLikeRequest): void {
  const raw = request.headers["content-type"]
  const contentType = Array.isArray(raw) ? raw[0] : raw
  if (!contentType) return
  if (!CONTENT_TYPE_JSON.test(contentType)) {
    throw new BadRequestException({
      code: "VALIDATION_ERROR",
      message: "Upload session endpoints accept JSON only."
    })
  }
}
