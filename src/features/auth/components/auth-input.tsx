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
  reserveFeedback?: boolean;
  /** 密码强度（0-3），传入时在反馈区显示分段进度条。 */
  strength?: PasswordStrengthScore;
  /** 反馈内容由异步请求产生时开启播报，避免键入时逐字朗读。 */
  feedbackLive?: boolean;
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
  reserveFeedback = false,
  strength,
  feedbackLive = false,
}: AuthInputProps) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  const isPassword = type === "password";
  const Icon = isPassword ? LockKeyhole : type === "email" ? Mail : UserRound;
  const ToggleIcon = visible ? EyeOff : Eye;
  const feedback = error || supportingContent;
  const success = Boolean(!error && feedback && supportingStatus === "success");
  const showSlot = Boolean(feedback || reserveFeedback || strength !== undefined);

  return (
    <div className="auth-field">
      <div className="auth-field-heading">
        <label htmlFor={id}>{label}</label>
        {labelAction}
      </div>
      <div className="auth-control" data-invalid={Boolean(error)}>
        <Icon size={17} aria-hidden="true" />
        <input
          {...registration}
          id={id}
          type={isPassword && visible ? "text" : type}
          autoComplete={autoComplete}
          placeholder={placeholder}
          aria-invalid={Boolean(error)}
          aria-describedby={feedback ? id + "-hint" : undefined}
        />
        {isPassword && (
          <button
            type="button"
            aria-label={visible ? "隐藏密码" : "显示密码"}
            aria-pressed={visible}
            onClick={() => setVisible(!visible)}
          >
            <ToggleIcon size={18} aria-hidden="true" />
          </button>
        )}
      </div>
      {showSlot && (
        <div
          id={id + "-hint"}
          className={error ? "auth-error" : "auth-hint"}
          data-reserved={reserveFeedback || undefined}
          aria-live={error || feedbackLive ? "polite" : undefined}
        >
          {strength !== undefined && (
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
              data-tone={strength === 1 ? "warning" : undefined}
            >
              {success && <Check size={15} aria-hidden="true" />}
              {feedback}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
