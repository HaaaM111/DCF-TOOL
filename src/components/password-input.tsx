"use client";

import { useState, type ComponentPropsWithoutRef } from "react";
import { EyeInvisibleOutlined, EyeOutlined } from "@ant-design/icons";

type PasswordInputProps = Omit<ComponentPropsWithoutRef<"input">, "type"> & {
  visibilityLabel?: string;
};

export default function PasswordInput({ visibilityLabel = "密码", ...props }: PasswordInputProps) {
  const [visible, setVisible] = useState(false);
  const action = visible ? `隐藏${visibilityLabel}` : `显示${visibilityLabel}`;

  return (
    <div className="auth-password">
      <input {...props} type={visible ? "text" : "password"} />
      <button
        type="button"
        className="auth-password-toggle"
        aria-label={action}
        aria-pressed={visible}
        aria-controls={props.id}
        title={action}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => setVisible((current) => !current)}
      >
        {visible ? <EyeInvisibleOutlined aria-hidden="true" /> : <EyeOutlined aria-hidden="true" />}
      </button>
    </div>
  );
}
