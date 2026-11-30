import { z } from "zod";

import { loginSchema } from "@/features/auth/schemas/login-schema";

export const recoveryEmailSchema = z.object({
  email: z.string().trim().pipe(loginSchema.shape.email),
});

export const recoveryPasswordSchema = z
  .object({
    password: loginSchema.shape.password.max(256, "密码不能超过 256 位。"),
    confirmPassword: z.string().min(1, "请再次输入密码。"),
  })
  .refine(({ password, confirmPassword }) => password === confirmPassword, {
    message: "两次输入的密码不一致。",
    path: ["confirmPassword"],
  });

export const recoveryTokenSchema = z.object({
  userId: z
    .string()
    .max(36)
    .regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/),
  secret: z.string().min(1).max(512).regex(/^\S+$/),
});
