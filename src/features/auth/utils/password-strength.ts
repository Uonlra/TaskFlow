export type PasswordStrengthScore = 0 | 1 | 2 | 3;

export type PasswordStrength = {
  score: PasswordStrengthScore;
  label: "太短" | "弱" | "一般" | "强";
};

const LABELS: Record<PasswordStrengthScore, PasswordStrength["label"]> = {
  0: "太短",
  1: "弱",
  2: "一般",
  3: "强",
};

const CHARACTER_CLASSES = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/] as const;

export function getPasswordStrength(password: string): PasswordStrength {
  if (password.length < 8) return { score: 0, label: LABELS[0] };

  const variety = CHARACTER_CLASSES.filter((pattern) => pattern.test(password)).length;

  if (variety < 3) return { score: 1, label: LABELS[1] };
  if (password.length >= 12) return { score: 3, label: LABELS[3] };
  return { score: 2, label: LABELS[2] };
}
