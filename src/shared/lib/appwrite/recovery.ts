import "server-only";

import { publicSiteUrl } from "@/shared/lib/appwrite/env";
import { appwriteFetch } from "@/shared/lib/appwrite/request";

export async function sendPasswordRecoveryEmail(email: string) {
  const url = new URL("/reset-password", publicSiteUrl);
  const isLocal = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.username || url.password || (url.protocol !== "https:" && !(isLocal && url.protocol === "http:"))) {
    throw new Error("Password recovery requires a public site URL with HTTPS or localhost.");
  }

  await appwriteFetch({
    path: "/account/recovery",
    method: "POST",
    body: { email, url: url.href },
  });
}

export async function resetPassword(userId: string, secret: string, password: string) {
  await appwriteFetch({
    path: "/account/recovery",
    method: "PUT",
    body: { userId, secret, password },
  });
}
