import { MoreHorizontal, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { Intake } from "./useIntake";

/** One quiet menu for the less common invoice actions: upload several, check email now, and manage the inboxes. */
export default function InboxMenu({ intake, showInboxes, onUploadMultiple }: { intake: Intake; showInboxes: boolean; onUploadMultiple: () => void }) {
  const { status, busy, run, connect } = intake;
  const inboxes = showInboxes ? status?.connections ?? [] : [];
  const addInbox = () => {
    const email = window.prompt("Company email address to watch for invoices and waivers:")?.trim();
    if (email) void run({ action: "add_inbox", email });
  };
  const failing = inboxes.find((c) => c.last_error);

  return (
    <div className="flex items-center gap-1">
      {failing && <span className="mr-1 text-xs text-destructive">{failing.email} failed to check</span>}
      {(status?.connections?.length ?? 0) > 0 && (
        <Button size="sm" variant="outline" className="h-9 gap-1.5 rounded-full" disabled={busy} onClick={() => run({ action: "scan" })} title="Read every connected inbox for new invoices now">
          <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} />{busy ? "Scanning…" : "Scan now"}
        </Button>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="icon" variant="ghost" className="h-9 w-9" aria-label="More" title="More"><MoreHorizontal className="h-4 w-4" /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={onUploadMultiple}>Upload multiple invoices</DropdownMenuItem>
          {showInboxes && status && (
            inboxes.length === 0 ? (
              <DropdownMenuItem disabled={!status.configured} onSelect={status.delegated ? addInbox : connect}>{status.delegated ? "Add an inbox" : "Connect Google"}</DropdownMenuItem>
            ) : (
              <>
                <DropdownMenuItem disabled={busy} onSelect={() => run({ action: "scan" })}>{busy ? "Checking email\u2026" : "Check email now"}</DropdownMenuItem>
                <DropdownMenuSeparator />
                {inboxes.map((c) => (
                  <DropdownMenuItem key={c.email} disabled={busy}
                    onSelect={() => window.confirm(`Stop watching ${c.email}?`) && run({ action: "disconnect", email: c.email })}>
                    <span className="mr-6">{c.email}</span>
                    <span className="ml-auto text-xs text-muted-foreground">{status.delegated ? "Remove" : "Disconnect"}</span>
                  </DropdownMenuItem>
                ))}
                <DropdownMenuItem disabled={!status.configured} onSelect={status.delegated ? addInbox : connect}>{status.delegated ? "Add an inbox" : "Connect another inbox"}</DropdownMenuItem>
              </>
            )
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
