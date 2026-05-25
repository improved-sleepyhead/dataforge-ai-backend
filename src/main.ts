import { ConfigService } from "@nestjs/config"
import { NestFactory } from "@nestjs/core"
import * as cookieParser from "cookie-parser"

import { AppModule } from "./app.module"

async function bootstrap() {
  const app = await NestFactory.create(AppModule)
  const configService = app.get(ConfigService)
  const apiPrefix = configService.get<string>("app.apiPrefix", "api")
  const port = configService.get<number>("app.port", 4200)

  app.setGlobalPrefix(apiPrefix)
  app.use(cookieParser())
  app.enableCors({
    origin: ["http://localhost:3000"],
    credentials: true,
    exposedHeaders: "set-cookie"
  })

  await app.listen(port)
}
void bootstrap()
