import { ConfigService } from "@nestjs/config"
import { NestFactory } from "@nestjs/core"
import * as cookieParser from "cookie-parser"

import { AppModule } from "./app.module"
import { HttpExceptionFilter } from "./common/filters/http-exception.filter"
import { RequestIdInterceptor } from "./common/interceptors/request-id.interceptor"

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

  // Global error normalisation (PRD section 5.2 / steering 04). Every thrown
  // error becomes a stable ErrorResponse without leaking stack traces.
  app.useGlobalFilters(new HttpExceptionFilter())
  // Request id propagation (PRD section 12.1) so logs and ErrorResponse can
  // correlate.
  app.useGlobalInterceptors(new RequestIdInterceptor())

  // Graceful shutdown: hook SIGTERM/SIGINT into Nest lifecycle hooks so
  // PrismaService.onModuleDestroy gets a chance to disconnect cleanly when
  // Kubernetes sends a stop signal (PRD section 14.3 runtime).
  app.enableShutdownHooks()

  await app.listen(port)
}
void bootstrap()
