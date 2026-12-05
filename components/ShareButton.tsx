"use client";
import { useEffect, useState } from "react";
import { shareText, xIntentUrl } from "@/lib/share";

export default function ShareButton({ question, status }: { question: string; status: string }) {
  const text = shareText(question, status);
  const [href, setHref] = useState(() => xIntentUrl(text, ""));
  const [copied, setCopied] = useState("");

  useEffect(() => setHref(xIntentUrl(text, window.location.href)), [text]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied("Link copied");
    } catch {
      setCopied("Couldn't copy. Copy the address bar link instead.");
    }
    setTimeout(() => setCopied(""), 2000);
  }

  return (
    <div className="share">
      <a className="btn btn--secondary" href={href} target="_blank" rel="noopener noreferrer">
        Share on X<span className="sr-only"> (opens in new tab)</span>
      </a>
      <button type="button" className="btn btn--secondary" onClick={copy}>Copy link</button>
      <span role="status" aria-live="polite" className="muted">{copied}</span>
    </div>
  );
}
