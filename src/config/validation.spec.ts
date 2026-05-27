import { validate } from "./validation"

describe("config validation", () => {
  it("loads with a valid DATABASE_URL", () => {
    const env = validate({
      DATABASE_URL: "postgresql://user:password@localhost:5432/dataforgeai",
      PORT: "4300"
    })

    expect(env.DATABASE_URL).toBe(
      "postgresql://user:password@localhost:5432/dataforgeai"
    )
    expect(env.DATABASE_RUNTIME_MODE).toBe("local")
    expect(env.NODE_ENV).toBe("development")
    expect(env.PORT).toBe(4300)
  })

  it("fails clearly when DATABASE_URL is missing", () => {
    expect(() => validate({})).toThrow(
      "Configuration validation failed: DATABASE_URL is required"
    )
  })

  it("applies object storage defaults when nothing is configured", () => {
    const env = validate({
      DATABASE_URL: "postgresql://user:password@localhost:5432/dataforgeai"
    })

    expect(env.OBJECT_STORAGE_BUCKET).toBe("dataforgeai-artifacts")
    expect(env.OBJECT_STORAGE_REGION).toBe("us-east-1")
    expect(env.OBJECT_STORAGE_FORCE_PATH_STYLE).toBe(false)
    expect(env.OBJECT_STORAGE_SIGNED_URL_TTL_SECONDS).toBe(600)
    expect(env.OBJECT_STORAGE_ENDPOINT).toBeUndefined()
    expect(env.OBJECT_STORAGE_ACCESS_KEY_ID).toBeUndefined()
    expect(env.OBJECT_STORAGE_SECRET_ACCESS_KEY).toBeUndefined()
  })

  it("treats a custom endpoint as path-style by default for MinIO compat", () => {
    const env = validate({
      DATABASE_URL: "postgresql://user:password@localhost:5432/dataforgeai",
      OBJECT_STORAGE_BUCKET: "test-bucket",
      OBJECT_STORAGE_ENDPOINT: "http://minio.local:9000"
    })

    expect(env.OBJECT_STORAGE_BUCKET).toBe("test-bucket")
    expect(env.OBJECT_STORAGE_ENDPOINT).toBe("http://minio.local:9000")
    expect(env.OBJECT_STORAGE_FORCE_PATH_STYLE).toBe(true)
  })

  it("rejects signed URL TTL outside the 60..900 second window", () => {
    expect(() =>
      validate({
        DATABASE_URL: "postgresql://user:password@localhost:5432/dataforgeai",
        OBJECT_STORAGE_SIGNED_URL_TTL_SECONDS: "10"
      })
    ).toThrow(/OBJECT_STORAGE_SIGNED_URL_TTL_SECONDS must be an integer/)

    expect(() =>
      validate({
        DATABASE_URL: "postgresql://user:password@localhost:5432/dataforgeai",
        OBJECT_STORAGE_SIGNED_URL_TTL_SECONDS: "999999"
      })
    ).toThrow(/OBJECT_STORAGE_SIGNED_URL_TTL_SECONDS must be an integer/)

    const env = validate({
      DATABASE_URL: "postgresql://user:password@localhost:5432/dataforgeai",
      OBJECT_STORAGE_SIGNED_URL_TTL_SECONDS: "300"
    })
    expect(env.OBJECT_STORAGE_SIGNED_URL_TTL_SECONDS).toBe(300)
  })
})
