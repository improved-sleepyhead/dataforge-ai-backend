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
})
