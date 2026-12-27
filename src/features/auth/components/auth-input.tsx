"use client";

import { useId, useState, type ReactNode } from "react";
import { Check, Eye, EyeOff, LockKeyhole, Mail, UserRound } from "lucide-react";
import type { UseFormRegisterReturn } from "react-hook-form";

import type { PasswordStrengthScore } from "@/features/auth/utils/password-strength";

type AuthInputProps = {
  label: string;
  labelAction?: ReactNode;
  type: "email" | "password" | "text";
  autoComplete: string;
  placeholder: string;
  error?: string;
  registration: UseFormRegisterReturn;
  supportingContent?: ReactNode;
  supportingStatus?: "success";
  /** 密码强度（0-3），传入时在反馈区显示分段进度条。 */
  strength?: PasswordStrengthScore;
};

export function AuthInput({
  label,
  labelAction,
  type,
  autoComplete,
  placeholder,
  error,
  registration,
  supportingContent,
  supportingStatus,
  strength,
}: AuthInputProps) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  const isPassword = type === "password";
  const Icon = isPassword ? LockKeyhole : type === "email" ? Mail : UserRound;
  const ToggleIcon = visible ? EyeOff : Eye;
  const feedback = error || supportingContent;
  const success = Boolean(!error && feedback && supportingStatus === "success");

  return (
    <div className="auth-field">
      <label htmlFor={id}>{label}</label>
      <div className="auth-control" data-invalid={Boolean(error)}>
        <Icon size={17} aria-hidden="true" />
        <input
          {...registration}
          id={id}
          type={isPassword && visible ? "text" : type}
          required
          autoComplete={autoComplete}
          autoCapitalize={type === "text" ? undefined : "none"}
          spellCheck={type === "text" ? undefined : false}
          placeholder={placeholder}
          aria-invalid={Boolean(error)}
          aria-describedby={feedback ? id + "-hint" : undefined}
        />
        {isPassword && (
          <button
            type="button"
            aria-label={`${visible ? "隐藏" : "显示"}${label}`}
            aria-controls={id}
            aria-pressed={visible}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => setVisible((current) => !current)}
          >
            <ToggleIcon size={18} aria-hidden="true" />
          </button>
        )}
      </div>
      {labelAction}
      <div
        id={id + "-hint"}
        className={error ? "auth-error" : "auth-hint"}
        data-reserved="true"
        aria-live="polite"
        aria-atomic="true"
      >
        {!error && strength !== undefined && (
          <span className="auth-strength" data-score={strength} aria-hidden="true">
            <span />
            <span />
            <span />
          </span>
        )}
        {feedback && (
          <span
            className="auth-feedback-text"
            data-success={success || undefined}
            data-tone={!error && strength === 1 ? "warning" : undefined}
          >
            {success && <Check size={15} aria-hidden="true" />}
            {feedback}
          </span>
        )}
      </div>
    </div>
  );
}
