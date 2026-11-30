import { describe, expect, it } from "vitest";

import { getPasswordStrength } from "@/features/auth/utils/password-strength";

describe("getPasswordStrength", () => {
  it("空密码视为太短", () => {
    expect(getPasswordStrength("")).toEqual({ score: 0, label: "太短" });
  });

  it("不足 8 位视为太短，即使字符种类丰富", () => {
    expect(getPasswordStrength("Ab1!")).toEqual({ score: 0, label: "太短" });
    expect(getPasswordStrength("Ab1!xY9")).toEqual({ score: 0, label: "太短" });
  });

  it("8 位但只有 1-2 种字符视为弱", () => {
    expect(getPasswordStrength("password")).toEqual({ score: 1, label: "弱" });
    expect(getPasswordStrength("abc12345")).toEqual({ score: 1, label: "弱" });
    expect(getPasswordStrength("abcdefghijklmnop")).toEqual({ score: 1, label: "弱" });
  });

  it("8 位且包含 3 种以上字符类型视为一般", () => {
    expect(getPasswordStrength("Abc12345")).toEqual({ score: 2, label: "一般" });
    expect(getPasswordStrength("Abc1234!")).toEqual({ score: 2, label: "一般" });
  });

  it("12 位且包含 3 种以上字符类型视为强", () => {
    expect(getPasswordStrength("Abc12345!xyz")).toEqual({ score: 3, label: "强" });
    expect(getPasswordStrength("correct-horse-9B")).toEqual({ score: 3, label: "强" });
  });

  it("12 位但字符类型单一时仍为弱", () => {
    expect(getPasswordStrength("abcdefghijkl")).toEqual({ score: 1, label: "弱" });
    expect(getPasswordStrength("123456789012")).toEqual({ score: 1, label: "弱" });
  });
});
