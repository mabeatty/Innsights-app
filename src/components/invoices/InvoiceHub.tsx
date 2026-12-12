import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import InvoiceIntake from "@/components/draws/InvoiceIntake";
import InvoicesTable from "./InvoicesTable";

/** The invoice hopper (new bills from email and Drive) above the invoice list, so a bill added from the hopper appears below it. */
export default function InvoiceHub() {
  const { accessLevel, isConsultant } = useAuth();
  const canEdit = accessLevel !== "view" && !isConsultant;
  const [projects, setProjects] = useState<{ id: string; name: string }[]>([]);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    (supabase as any).from("projects").select("id, name").order("name").then(({ data }: any) => setProjects(data ?? []));
  }, []);

  return (
    <div className="space-y-6">
      {canEdit && <InvoiceIntake projects={projects} canEdit={canEdit} onChanged={() => setVersion((v) => v + 1)} />}
      <InvoicesTable key={version} />
    </div>
  );
}
