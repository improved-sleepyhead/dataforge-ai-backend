import { Module } from "@nestjs/common"
import { ConfigModule } from "@nestjs/config"

import { configuration } from "./config/configuration"
import { validate } from "./config/validation"
import { AuthModule } from "./modules/auth/auth.module"
import { UserModule } from "./modules/user/user.module"

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [configuration],
      validate
    }),
    AuthModule,
    UserModule
  ]
})
export class AppModule {}
