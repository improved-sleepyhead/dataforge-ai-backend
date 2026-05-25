import { Injectable, UnauthorizedException } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import { PassportStrategy } from "@nestjs/passport"
import { ExtractJwt, Strategy } from "passport-jwt"

import { UserService } from "src/modules/user/user.service"
import type { CurrentUserPayload } from "../../common/types/current-user.type"

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    private configService: ConfigService,
    private userService: UserService
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: configService.get<string>("JWT_SECRET")
    })
  }

  async validate({ id }: { id: string }): Promise<CurrentUserPayload> {
    const user = await this.userService.getById(id)
    if (!user) throw new UnauthorizedException("User not found or banned")
    return user
  }
}
