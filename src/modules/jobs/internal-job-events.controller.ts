import {
  Body,
  Controller,
  HttpCode,
  Param,
  Post,
  UsePipes,
  ValidationPipe
} from "@nestjs/common"

import { ServiceAuth } from "src/common/decorators/service-auth.decorator"

import { InternalJobEventDto } from "./dto/internal-job-event.dto"
import { JobBridgeIngestService } from "./job-bridge-ingest.service"

/**
 * Internal status bridge endpoint (PRD §5.7 + §6.5).
 *
 * Authentication: only callers with a valid service-to-service signature
 * (HMAC + timestamp + request id, see ServiceSignatureGuard) reach the
 * controller. User JWTs are explicitly NOT accepted here.
 *
 * Behaviour: input DTO is validated by class-validator; everything else
 * (state machine, scope check, kind allowlist, visibility assignment,
 * artifact registration and JobEvent append) lives in
 * JobBridgeIngestService inside one Prisma transaction.
 */
@Controller("internal/jobs")
@UsePipes(new ValidationPipe({ forbidNonWhitelisted: true, whitelist: true }))
export class InternalJobEventsController {
  constructor(private readonly bridgeIngestService: JobBridgeIngestService) {}

  @Post(":jobId/events")
  @HttpCode(202)
  @ServiceAuth()
  async append(
    @Param("jobId") jobId: string,
    @Body() dto: InternalJobEventDto
  ) {
    const result = await this.bridgeIngestService.ingest({
      artifacts: dto.artifacts,
      computeRunId: dto.computeRunId,
      message: dto.message ?? null,
      platformJobId: jobId,
      progress: dto.progress ?? null,
      stage: dto.stage,
      status: dto.status,
      stepCount: dto.stepCount ?? null,
      stepIndex: dto.stepIndex ?? null
    })
    return {
      duplicateTerminal: result.duplicateTerminal,
      eventId: result.event.id,
      jobStatus: result.job.status,
      progress: result.job.progress ?? null,
      registeredArtifactIds: result.registeredArtifactIds,
      stage: result.job.stage ?? null
    }
  }
}
