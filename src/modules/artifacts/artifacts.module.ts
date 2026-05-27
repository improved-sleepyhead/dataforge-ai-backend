import { Module } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"

import { ProjectsModule } from "../projects/projects.module"
import { ArtifactScopeValidator } from "./artifact-scope.validator"
import { ArtifactsController } from "./artifacts.controller"
import { ArtifactsService } from "./artifacts.service"
import {
  createS3Client,
  OBJECT_STORAGE_S3_CLIENT,
  ObjectStorageService
} from "./object-storage.service"
import { SignedUrlService } from "./signed-url.service"

@Module({
  imports: [ProjectsModule],
  controllers: [ArtifactsController],
  providers: [
    ArtifactScopeValidator,
    ArtifactsService,
    ObjectStorageService,
    SignedUrlService,
    {
      inject: [ConfigService],
      provide: OBJECT_STORAGE_S3_CLIENT,
      useFactory: (configService: ConfigService) =>
        createS3Client(configService)
    }
  ],
  exports: [
    ArtifactScopeValidator,
    ArtifactsService,
    ObjectStorageService,
    SignedUrlService
  ]
})
export class ArtifactsModule {}
