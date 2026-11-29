"use client";

import { useState } from "react";
import { Copy } from "lucide-react";

export function CredentialSecret({ value, label, copyLabel, onHide }: {
  value: string;
  label: string;
  copyLabel: string;
  onHide?: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setCopyError(false);
    } catch {
      setCopyError(true);
    }
  }

  return <div className="console-stack console-divider">
    <label className="console-label">{label}<input className="form-input" value={value} readOnly autoComplete="off" onFocus={(event) => event.currentTarget.select()} /></label>
    <div className="console-actions">
      <button className="console-button console-button-secondary" type="button" onClick={() => void copy()}>
        <Copy size={15} aria-hidden /> {copyLabel}
      </button>
      {onHide && <button className="console-button console-button-secondary" type="button" onClick={onHide}>Hide</button>}
    </div>
    {copied && <p role="status">Copied to clipboard.</p>}
    {copyError && <p role="alert">Clipboard access is unavailable. Select the text to copy it.</p>}
  </div>;
}
