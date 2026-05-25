import {
  BadRequestException,
  Injectable,
  NotFoundException,
  UnauthorizedException
} from "@nestjs/common"
import { JwtService } from "@nestjs/jwt"
import { verify } from "argon2"
import type { Response } from "express"

import {
  JWT_ACCESS_TOKEN_TTL,
  JWT_REFRESH_TOKEN_TTL
} from "src/config/jwt.config"
import { mapUserToDto } from "src/modules/user/user.mapper"
import { UserService } from "src/modules/user/user.service"
import type { UserRecord } from "../../prisma/prisma.service"
import { AuthDto } from "./dto/auth.dto"
import { LoginDto } from "./dto/login.dto"

@Injectable()
export class AuthService {
  readonly EXPIRE_DAY_REFRESH_TOKEN = 7
  readonly REFRESH_TOKEN_NAME = "refreshToken"

  constructor(
    private jwt: JwtService,
    private userService: UserService
  ) {}

  async login(dto: LoginDto) {
    const user = await this.validateUser(dto)
    const tokens = this.issueTokens(user.id)

    return {
      user: mapUserToDto(user),
      ...tokens
    }
  }

  async register(dto: AuthDto) {
    const oldUser = await this.userService.getByEmail(dto.email)
    if (oldUser)
      throw new BadRequestException("Пользователь с таким email уже существует")

    const user = await this.userService.create({
      email: dto.email,
      name: dto.name,
      password: dto.password
    })

    const tokens = this.issueTokens(user.id)

    return {
      user,
      ...tokens
    }
  }

  async getNewTokens(refreshToken: string) {
    try {
      const result = await this.jwt.verifyAsync<{ id?: string }>(refreshToken)
      if (!result || !result.id) {
        throw new UnauthorizedException("Invalid refresh token")
      }

      const user = await this.userService.getById(result.id)
      if (!user) {
        throw new NotFoundException("User not found")
      }

      const tokens = this.issueTokens(user.id)

      return {
        user,
        ...tokens
      }
    } catch {
      throw new UnauthorizedException("Invalid refresh token signature")
    }
  }

  private issueTokens(userId: string) {
    const data = { id: userId }

    const accessToken = this.jwt.sign(data, {
      expiresIn: JWT_ACCESS_TOKEN_TTL
    })

    const refreshToken = this.jwt.sign(data, {
      expiresIn: JWT_REFRESH_TOKEN_TTL
    })

    return { accessToken, refreshToken }
  }

  private async validateUser(dto: LoginDto): Promise<UserRecord> {
    const user = await this.userService.getByEmail(dto.email)

    if (!user) throw new NotFoundException("User not found")

    const isValid = await verify(user.password, dto.password)

    if (!isValid) throw new UnauthorizedException("Invalid password")

    return user
  }

  addRefreshTokenToResponse(res: Response, refreshToken: string) {
    const expiresIn = new Date()
    expiresIn.setDate(expiresIn.getDate() + this.EXPIRE_DAY_REFRESH_TOKEN)

    res.cookie(this.REFRESH_TOKEN_NAME, refreshToken, {
      httpOnly: true,
      domain: "localhost",
      expires: expiresIn,
      secure: true,
      sameSite: "none"
    })
  }

  removeRefreshTokenFromResponse(res: Response) {
    res.cookie(this.REFRESH_TOKEN_NAME, "", {
      httpOnly: true,
      domain: "localhost",
      expires: new Date(0),
      secure: true,
      sameSite: "none"
    })
  }
}
