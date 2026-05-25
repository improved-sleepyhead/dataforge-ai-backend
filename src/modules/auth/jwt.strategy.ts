import { Injectable, UnauthorizedException } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import { PassportStrategy } from "@nestjs/passport"
import { ExtractJwt, Strategy } from "passport-jwt"

import { getJwtSecret } from "src/config/jwt.config"
import type { CurrentUserPayload } from "src/common/types/current-user.type"
import { UserService } from "src/modules/user/user.service"

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    private configService: ConfigService,
    private userService: UserService
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: getJwtSecret(configService)
    })
  }

  async validate({ id }: { id: string }): Promise<CurrentUserPayload> {
    const user = await this.userService.getById(id)
    if (!user) throw new UnauthorizedException("User not found or banned")
    return user
  }
}
