import { Injectable, NotFoundException } from "@nestjs/common"

import { PrismaService } from "../../../prisma/prisma.service"
import { ProjectPolicyDto } from "../dto/project-policy.dto"

const DEFAULT_RISK_PROFILE = "MVP_SAFE"
const DEFAULT_POLICY_VERSION = "mvp_safe_v1"

@Injectable()
export class ProjectPolicyService {
  constructor(private readonly prisma: PrismaService) {}

  async getPolicy(projectId: string): Promise<ProjectPolicyDto> {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId }
    })
    if (!project) throw new NotFoundException("Project not found")

    return {
      policyVersion: project.policyVersion ?? DEFAULT_POLICY_VERSION,
      riskProfile: project.riskProfile ?? DEFAULT_RISK_PROFILE
    }
  }
}
