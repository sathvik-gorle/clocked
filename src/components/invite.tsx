"use client";

import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { useApp } from "./app-provider";
import { Button, Label, Panel } from "./ui";

export const prettyCode = (code: string) => code.replace(/(.{4})(?=.)/g, "$1-");

export function useInviteLink() {
  const { workspace } = useApp();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    const link = `${window.location.origin}/?invite=${workspace.invite_code}`;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      window.prompt("Copy this invite link", link);
    }
  };
  return { copied, copy, code: prettyCode(workspace.invite_code) };
}

/** Shown in place of the roommate card until someone joins. */
export function InviteCard() {
  const { copied, copy, code } = useInviteLink();
  return (
    <Panel title="Invite your roommate">
      <p className="text-[15px] leading-relaxed text-muted">
        Send them the link. They create an account and land in this workspace — their clock shows up here live.
      </p>
      <div className="mt-5 flex items-center justify-between gap-3 rounded-2xl bg-surface-2 py-3 pl-4 pr-3">
        <div className="min-w-0">
          <Label>Invite code</Label>
          <div className="mt-0.5 truncate font-mono text-[15px] font-medium tracking-wider">{code}</div>
        </div>
        <Button size="sm" variant="primary" onClick={copy}>
          {copied ? <Check /> : <Copy />}
          {copied ? "Copied" : "Copy link"}
        </Button>
      </div>
    </Panel>
  );
}
