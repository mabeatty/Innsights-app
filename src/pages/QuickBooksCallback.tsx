import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";

export default function QuickBooksCallback() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [status, setStatus] = useState("Connecting to QuickBooks…");

  useEffect(() => {
    const code = searchParams.get("code");
    const realmId = searchParams.get("realmId");
    // A project connection puts the project id in front of the state ("<project id>.<random>").
    const projectId = (searchParams.get("state") ?? "").split(".")[0].match(/^[0-9a-f-]{36}$/i)?.[0] ?? null;
    const home = projectId ? `/project/${projectId}` : "/expenses/settings";

    if (!code || !realmId) {
      toast.error("Missing authorization parameters.");
      navigate(home);
      return;
    }

    (async () => {
      try {
        const { data, error } = await supabase.functions.invoke("quickbooks-callback", {
          body: { code, realm_id: realmId, project_id: projectId },
        });

        if (error || !data?.success) {
          toast.error("Failed to connect QuickBooks.");
          navigate(home);
          return;
        }

        toast.success(`Connected to QuickBooks${data.company_name ? `: ${data.company_name}` : ""}!`);

        // Auto-sync Chart of Accounts after connecting (the organization's own connection only)
        if (!projectId) {
        setStatus("Syncing Chart of Accounts…");
        const { data: syncData, error: syncErr } = await supabase.functions.invoke("quickbooks-sync-accounts");
        if (syncErr) {
          console.error("Auto-sync failed:", syncErr);
        } else {
          toast.success(`Synced ${syncData?.count || 0} accounts from QuickBooks.`);
        }
        }

        navigate(home);
      } catch (err) {
        console.error(err);
        toast.error("Connection failed.");
        navigate(home);
      }
    })();
  }, [searchParams, navigate]);

  return (
    <div className="flex min-h-screen items-center justify-center text-muted-foreground">
      {status}
    </div>
  );
}
