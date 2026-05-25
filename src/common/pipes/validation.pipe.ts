import { ValidationPipe } from "@nestjs/common"

export const createValidationPipe = () =>
  new ValidationPipe({
    forbidUnknownValues: true,
    transform: true,
    whitelist: true
  })
