import { NextResponse, type NextRequest } from "next/server";

import {
  recoveryEmailSchema,
  recoveryPasswordSchema,
  recoveryTokenSchema,
} from "@/features/auth/schemas/recovery-schema";
import { hasAppwritePublicEnv } from "@/shared/lib/appwrite/env";
import { resetPassword, sendPasswordRecoveryEmail } from "@/shared/lib/appwrite/recovery";
import { AppwriteRequestError } from "@/shared/lib/appwrite/request";

const emailResponse = { message: "如果该邮箱已注册，你会收到一封密码重置邮件。" };
const invalidLinkResponse = {
  code: "invalid_recovery_link",
  message: "重置链接无效、已过期或已使用，请重新申请。",
};

export async function POST(request: NextRequest) {
  const payload = await request.json().catch(() => null);
  const parsed = recoveryEmailSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json({ message: "请输入有效的邮箱地址。" }, { status: 400 });
  }

  if (!hasAppwritePublicEnv) {
    return NextResponse.json({ message: "当前环境未配置密码找回服务。" }, { status: 503 });
  }

  try {
    await sendPasswordRecoveryEmail(parsed.data.email);
  } catch (error) {
    if (error instanceof AppwriteRequestError && error.type === "user_not_found") {
      return NextResponse.json(emailResponse);
    }
    return recoveryFailure(error, "暂时无法发送重置邮件，请稍后再试。");
  }

  return NextResponse.json(emailResponse);
}

export async function PUT(request: NextRequest) {
  const payload = await request.json().catch(() => null);
  const token = recoveryTokenSchema.safeParse(payload);
  if (!token.success) {
    return NextResponse.json(invalidLinkResponse, { status: 400 });
  }

  const password = recoveryPasswordSchema.safeParse(payload);
  if (!password.success) {
    return NextResponse.json({ message: password.error.issues[0]?.message ?? "请输入有效的新密码。" }, { status: 400 });
  }

  if (!hasAppwritePublicEnv) {
    return NextResponse.json({ message: "当前环境未配置密码找回服务。" }, { status: 503 });
  }

  try {
    await resetPassword(token.data.userId, token.data.secret, password.data.password);
  } catch (error) {
    if (error instanceof AppwriteRequestError) {
      if (error.type === "user_invalid_token" || error.type === "user_not_found") {
        return NextResponse.json(invalidLinkResponse, { status: 400 });
      }
      if (error.type === "user_password_recently_used" || error.type === "user_password_personal_data") {
        return NextResponse.json({ message: "该密码不符合账号的密码要求，请换一个新密码。" }, { status: 400 });
      }
    }
    return recoveryFailure(error, "暂时无法重置密码，请稍后再试。");
  }

  return NextResponse.json({ message: "密码已重置，请使用新密码登录。" });
}

function recoveryFailure(error: unknown, message: string) {
  if (error instanceof AppwriteRequestError && error.status === 429) {
    return NextResponse.json({ message: "操作过于频繁，请稍后再试。" }, { status: 429 });
  }
  return NextResponse.json({ message }, { status: 503 });
}
