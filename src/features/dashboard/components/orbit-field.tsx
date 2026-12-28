import { memo, useId } from "react";

export const OrbitField = memo(function OrbitField() {
  const rim = useId();
  return (
    <div className="orbit-field" aria-hidden="true">
      <span className="orbit-field__outer" />
      <svg fill="none">
        <defs>
          <linearGradient id={rim} x1=".46" y1="0" x2=".54" y2="1">
            <stop stopColor="var(--orbit-blue)" stopOpacity=".16" />
            <stop offset=".5" stopColor="var(--orbit-sky)" stopOpacity=".56" />
            <stop offset="1" stopColor="var(--orbit-blue)" stopOpacity=".64" />
          </linearGradient>
        </defs>
        <ellipse cx="50%" cy="50%" rx="50%" ry="50%" stroke={`url(#${rim})`} strokeWidth="1.5" />
      </svg>
      <span className="orbit-field__inner">
        <svg fill="none">
          <ellipse
            cx="50%"
            cy="50%"
            rx="50%"
            ry="50%"
            stroke="var(--orbit-blue)"
            strokeWidth="1.6"
            strokeDasharray="3 9"
          />
        </svg>
        <span className="orbit-field__bead orbit-field__bead--far" />
      </span>
      <div className="orbit-field__disc">
        <span className="orbit-field__pulse" />
        <span className="orbit-field__edge" />
      </div>
      <span className="orbit-field__bead" />
    </div>
  );
});
