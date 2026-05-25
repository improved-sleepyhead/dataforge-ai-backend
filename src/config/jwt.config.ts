import type { ConfigService } from "@nestjs/config"
import type { JwtModuleOptions } from "@nestjs/jwt"

export const JWT_ACCESS_TOKEN_TTL = "1h"
export const JWT_REFRESH_TOKEN_TTL = "7d"

export function getJwtSecret(configService: ConfigService): string {
  const secret = configService.get<string>("JWT_SECRET")

  if (!secret || secret.trim().length === 0) {
    throw new Error("JWT_SECRET is required for JWT auth")
  }

  return secret
}

export const getJwtConfig = (
  configService: ConfigService
): JwtModuleOptions => ({
  secret: getJwtSecret(configService),
  signOptions: { expiresIn: JWT_ACCESS_TOKEN_TTL }
})
