import type { GlobalRole } from "../constants/roles.constants"

export interface CurrentUserPayload {
  email?: string
  id: string
  name?: string
  role: GlobalRole
}
