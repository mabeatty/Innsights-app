import { MoreHorizontal, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { Intake } from "./useIntake";

/** Refresh and inbox management for the email intake; says something only when it needs attention. */
export default function InboxMenu({ intake }: { intake: Intake }) {
  const { status, busy, run, connect } = intake;
  if (!status) return null;
  const inboxes = status.connections;
  const failing = inboxes.find((c) => c.last_error);

  if (inboxes.length === 0) {
    return <Button size="sm" className="h-9" disabled={!status.configured} onClick={connect}>Connect Google</Button>;
  }
  return (
    <div className="flex items-center gap-1">
      {failing && <span className="mr-1 text-xs text-destructive">{failing.email} failed to check</span>}
      <Button size="icon" variant="ghost" className="h-9 w-9" disabled={busy} onClick={() => run({ action: "scan" })} aria-label="Check email now" title="Check email now">
        <RefreshCw className={`h-4 w-4 ${busy ? "animate-spin" : ""}`} />
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="icon" variant="ghost" className="h-9 w-9" aria-label="Manage inboxes" title="Manage inboxes"><MoreHorizontal className="h-4 w-4" /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {inboxes.map((c) => (
            <DropdownMenuItem key={c.email} disabled={busy}
              onSelect={() => window.confirm(`Stop reading ${c.email}?`) && run({ action: "disconnect", email: c.email })}>
              <span className="mr-6">{c.email}</span>
              <span className="ml-auto text-xs text-muted-foreground">Disconnect</span>
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem disabled={!status.configured} onSelect={connect}>Connect another inbox</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
