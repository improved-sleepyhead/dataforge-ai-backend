import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable
} from "@nestjs/common"
import { Reflector } from "@nestjs/core"

import { GlobalRole } from "../constants/roles.constants"
import { ROLES_KEY } from "../decorators/auth.decorator"
import type { CurrentUserPayload } from "../types/current-user.type"

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<GlobalRole[]>(
      ROLES_KEY,
      [context.getHandler(), context.getClass()]
    )

    if (!requiredRoles || requiredRoles.length === 0) {
      return true
    }

    const { user } = context
      .switchToHttp()
      .getRequest<{ user?: CurrentUserPayload }>()

    if (!user) {
      throw new ForbiddenException("User not recognized")
    }

    if (user.role === GlobalRole.ADMIN) return true

    if (!requiredRoles.includes(user.role)) {
      throw new ForbiddenException(
        "У вас нет прав для выполнения этой операции"
      )
    }

    return true
  }
}
