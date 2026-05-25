import { GlobalRole } from "src/common/constants/roles.constants"

export class MembershipDto {
  id: string
  organizationId: string
  projectId?: null | string
  role: GlobalRole
  userId: string
}
