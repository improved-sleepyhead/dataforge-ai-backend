import { Inject, Injectable } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import * as AWS from "aws-sdk"

export interface SignedDownloadUrlInput {
  bucket: string
  contentDisposition?: string
  expiresInSeconds: number
  objectKey: string
}

export interface SignedDownloadUrlResult {
  expiresAtIso: string
  expiresInSeconds: number
  url: string
}

export interface S3LikeClient {
  getSignedUrlPromise(operation: "getObject", params: object): Promise<string>
}

export const OBJECT_STORAGE_S3_CLIENT = Symbol("OBJECT_STORAGE_S3_CLIENT")

@Injectable()
export class ObjectStorageService {
  constructor(
    private readonly configService: ConfigService,
    @Inject(OBJECT_STORAGE_S3_CLIENT)
    private readonly s3: S3LikeClient
  ) {}

  getDefaultBucket(): string {
    return this.configService.getOrThrow<string>("objectStorage.bucket")
  }

  async getSignedDownloadUrl(
    input: SignedDownloadUrlInput
  ): Promise<SignedDownloadUrlResult> {
    const params: Record<string, unknown> = {
      Bucket: input.bucket,
      Expires: input.expiresInSeconds,
      Key: input.objectKey
    }

    if (input.contentDisposition) {
      params.ResponseContentDisposition = input.contentDisposition
    }

    const url = await this.s3.getSignedUrlPromise("getObject", params)
    const expiresAtIso = new Date(
      Date.now() + input.expiresInSeconds * 1000
    ).toISOString()

    return {
      expiresAtIso,
      expiresInSeconds: input.expiresInSeconds,
      url
    }
  }
}

export function createS3Client(configService: ConfigService): S3LikeClient {
  const region = configService.getOrThrow<string>("objectStorage.region")
  const endpoint = configService.get<string | undefined>(
    "objectStorage.endpoint"
  )
  const accessKeyId = configService.get<string | undefined>(
    "objectStorage.accessKeyId"
  )
  const secretAccessKey = configService.get<string | undefined>(
    "objectStorage.secretAccessKey"
  )
  const forcePathStyle = configService.get<boolean>(
    "objectStorage.forcePathStyle"
  )

  return new AWS.S3({
    accessKeyId,
    endpoint,
    region,
    s3ForcePathStyle: forcePathStyle,
    secretAccessKey,
    signatureVersion: "v4"
  })
}
