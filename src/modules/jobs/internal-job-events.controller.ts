import {
  BadRequestException,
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
import { JobEventService } from "./job-event.service"
import { PlatformJobStatus } from "./job-state-machine"

/**
 * Internal status bridge endpoint (PRD §5.7).
 *
 * Authentication: only callers with a valid service-to-service signature
 * (HMAC + timestamp + request id, see ServiceSignatureGuard) reach the
 * controller. User JWTs are explicitly NOT accepted here.
 *
 * MVP scope (this task): wire the protected endpoint shape and drive the
 * PlatformJob state machine through JobEventService. Artifact registration
 * and project-scope validation against ArtifactScopeValidator land in
 * TASK-016 once the full bridge contract is finalized.
 */
@Controller("internal/jobs")
@UsePipes(new ValidationPipe({ forbidNonWhitelisted: true, whitelist: true }))
export class InternalJobEventsController {
  constructor(private readonly jobEventService: JobEventService) {}

  @Post(":jobId/events")
  @HttpCode(202)
  @ServiceAuth()
  async append(
    @Param("jobId") jobId: string,
    @Body() dto: InternalJobEventDto
  ) {
    if (!isValidStatus(dto.status)) {
      throw new BadRequestException({
        code: "VALIDATION_ERROR",
        message: `Unknown PlatformJob status: ${dto.status}`
      })
    }
    if (
      dto.artifacts !== undefined &&
      dto.artifacts !== null &&
      dto.artifacts.length > 0
    ) {
      // Artifact registration from the bridge will be implemented in
      // TASK-016 together with ArtifactScopeValidator integration. We
      // explicitly reject here to avoid silent acceptance of artifact refs
      // before scope validation is in place.
      throw new BadRequestException({
        code: "BRIDGE_ARTIFACT_REGISTRATION_NOT_IMPLEMENTED",
        message:
          "Artifact registration from the status bridge is not yet implemented."
      })
    }
    const result = await this.jobEventService.append({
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
      stage: result.job.stage ?? null
    }
  }
}

function isValidStatus(value: string): boolean {
  return (Object.values(PlatformJobStatus) as readonly string[]).includes(value)
}
