import { usePlaidLink } from "react-plaid-link";
import { useEffect, useState, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Popover, PopoverContent, PopoverTrigger,
} from "@/components/ui/popover";
import { Calendar } from "@/components/ui/calendar";
import { CalendarIcon, Check, ExternalLink } from "lucide-react";
import { cn } from "@/lib/utils";
import { format, parseISO } from "date-fns";
import { toast } from "sonner";
import { useProjectAutosave } from "@/hooks/useProjectAutosave";
import { PROJECT_STATUSES } from "@/lib/projectStatus";
import ProjectQuickBooks from "@/components/ProjectQuickBooks";
import { ProjectApprovers } from "@/components/invoices/ProjectApprovers";

const US_STATES = [
  "AL","AK","AZ","AR","CA","CO","CT","DE","FL","GA","HI","ID","IL","IN","IA",
  "KS","KY","LA","ME","MD","MA","MI","MN","MS","MO","MT","NE","NV","NH","NJ",
  "NM","NY","NC","ND","OH","OK","OR","PA","RI","SC","SD","TN","TX","UT","VT",
  "VA","WA","WV","WI","WY","DC",
];

export interface ProjectBasics {
  name: string;
  brand_id: string;
  secondary_brand_id: string | null;
  project_type: "Development" | "Asset Management";
}

interface ProjectInfoFormProps {
  projectId: string;
  project: ProjectBasics;
  brands: { id: string; name: string }[];
  /** Name, brand and type can only be changed by someone with edit access. */
  canEditProject: boolean;
  onSaved?: () => void;
  brandName: string;
  roomMatrixCount: number | null;
  onInfoChange?: (info: any) => void;
}

interface InfoRow {
  id?: string;
  entity_name: string;
  property_name: string;
  street_address: string;
  city: string;
  state: string;
  zip_code: string;
  project_status: string;
  total_room_count: number | null;
  target_opening_date: string | null;
  owner_name: string;
  owner_email: string;
  general_contractor: string;
  architect: string;
  interior_designer: string;
  clickup_list_id: string;
}

const EMPTY: InfoRow = {
  entity_name: "", property_name: "", street_address: "", city: "", state: "", zip_code: "",
  project_status: "", total_room_count: null, target_opening_date: null,
  owner_name: "", owner_email: "", general_contractor: "", architect: "", interior_designer: "",
  clickup_list_id: "",
};

export function ProjectInfoForm({ projectId, project, brands, canEditProject, onSaved, brandName, roomMatrixCount, onInfoChange }: ProjectInfoFormProps) {
  const [basics, setBasics] = useState<ProjectBasics>(project);
  const { state: saveState, change, flush, hasInfoRow } = useProjectAutosave(projectId, onSaved);
  const setBasic = <K extends keyof ProjectBasics>(field: K, value: ProjectBasics[K], now = true) => {
    setBasics(prev => ({ ...prev, [field]: value }));
    if (!canEditProject) return;
    // A project can't be left without a name, so a blank one waits until something is typed.
    if (field === "name" && !String(value).trim()) return;
    change("project", { [field]: field === "name" ? String(value).trim() : value }, now);
  };
  const [info, setInfo] = useState<InfoRow>(EMPTY);
  const [loaded, setLoaded] = useState(false);

  const fetchInfo = useCallback(async () => {
    const { data } = await supabase
      .from("project_info")
      .select("*")
      .eq("project_id", projectId)
      .maybeSingle();
    if (data) {
      const row: InfoRow = {
        entity_name: data.entity_name ?? "",
        property_name: data.property_name ?? "",
        street_address: data.street_address ?? "",
        city: data.city ?? "",
        state: data.state ?? "",
        zip_code: data.zip_code ?? "",
        project_status: data.project_status ?? "",
        total_room_count: data.total_room_count,
        target_opening_date: data.target_opening_date,
        owner_name: data.owner_name ?? "",
        owner_email: data.owner_email ?? "",
        general_contractor: data.general_contractor ?? "",
        architect: data.architect ?? "",
        interior_designer: data.interior_designer ?? "",
        clickup_list_id: "",
      };
      // Fetch clickup_list_id from projects table
      const { data: projData } = await supabase
        .from("projects")
        .select("clickup_list_id")
        .eq("id", projectId)
        .maybeSingle();
      if (projData?.clickup_list_id) {
        row.clickup_list_id = projData.clickup_list_id;
      }
      setInfo(row);
      onInfoChange?.(row);
    }
    hasInfoRow.current = !!data;
    setLoaded(true);
  }, [projectId, onInfoChange, hasInfoRow]);

  useEffect(() => { fetchInfo(); }, [fetchInfo]);

  // Auto-fill room count from matrix if no manual override
  useEffect(() => {
    if (loaded && roomMatrixCount !== null && (info.total_room_count === null || info.total_room_count === 0)) {
      setInfo(prev => ({ ...prev, total_room_count: roomMatrixCount }));
    }
  }, [roomMatrixCount, loaded]);

  const update = (field: keyof InfoRow, value: any, now = false) => {
    setInfo(prev => {
      const next = { ...prev, [field]: value };
      onInfoChange?.(next);
      return next;
    });
    if (field === "clickup_list_id") change("project", { clickup_list_id: value || null }, now);
    // A project must always have a status; a new info row is created with whatever has been filled in so far.
    else if (hasInfoRow.current) change("info", { [field]: value }, now);
    else {
      const { clickup_list_id, ...filled } = { ...info, [field]: value };
      if (filled.project_status) change("info", filled, now);
    }
  };

  const mapsUrl = [info.street_address, info.city, info.state, info.zip_code].filter(Boolean).length > 0
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([info.street_address, info.city, info.state, info.zip_code].filter(Boolean).join(", "))}`
    : null;

  if (!loaded) return <p className="text-muted-foreground text-sm">Loading…</p>;

  return (
    // Leaving any field saves it without waiting for the typing pause.
    <div className="space-y-8" onBlur={() => flush()}>
      <p role="status" className="flex items-center justify-end gap-2 text-xs text-muted-foreground -mb-6">
        {saveState === "saving" && "Saving…"}
        {saveState === "saved" && <><Check className="h-3.5 w-3.5" /> All changes saved</>}
        {saveState === "idle" && "Changes save automatically"}
        {saveState === "error" && <><span className="text-destructive">Not saved</span><Button variant="outline" size="sm" onClick={() => flush()}>Retry</Button></>}
      </p>

      {/* Project basics */}
      <section className="space-y-4">
        <h3 className="text-sm font-semibold text-muted-foreground">Project</h3>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="project-name">Project Name</Label>
            <Input id="project-name" value={basics.name} disabled={!canEditProject} onChange={e => setBasic("name", e.target.value, false)} />
          </div>
          <div className="space-y-1.5">
            <Label>Project Type</Label>
            <Select value={basics.project_type} disabled={!canEditProject} onValueChange={v => setBasic("project_type", v as ProjectBasics["project_type"])}>
              <SelectTrigger aria-label="Project Type"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="Development">Development</SelectItem>
                <SelectItem value="Asset Management">Asset Management</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Brand</Label>
            <Select value={basics.brand_id} disabled={!canEditProject} onValueChange={v => { if (basics.secondary_brand_id === v) setBasic("secondary_brand_id", null, false); setBasic("brand_id", v); }}>
              <SelectTrigger aria-label="Brand"><SelectValue placeholder="Select brand" /></SelectTrigger>
              <SelectContent>
                {brands.map(b => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Secondary Brand</Label>
            <Select value={basics.secondary_brand_id || "__none__"} disabled={!canEditProject} onValueChange={v => setBasic("secondary_brand_id", v === "__none__" ? null : v)}>
              <SelectTrigger aria-label="Secondary Brand"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__">None — single brand</SelectItem>
                {brands.filter(b => b.id !== basics.brand_id).map(b => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">For dual-brand projects with two separate room blocks.</p>
          </div>
        </div>
      </section>

      {/* Entity Name */}
      <section className="space-y-4">
        <h3 className="text-sm font-semibold text-muted-foreground">Entity</h3>
        <Field label="Entity Name" value={info.entity_name} onChange={v => update("entity_name", v)} placeholder="e.g. Ashland Hotel LLC" />
      </section>

      {/* Property Details */}
      <section className="space-y-4">
        <h3 className="text-sm font-semibold text-muted-foreground">Property Details</h3>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Street Address" value={info.street_address} onChange={v => update("street_address", v)} className="sm:col-span-2" />
          <Field label="City" value={info.city} onChange={v => update("city", v)} />
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label>State</Label>
              <Select value={info.state} onValueChange={v => update("state", v, true)}>
                <SelectTrigger><SelectValue placeholder="Select" /></SelectTrigger>
                <SelectContent className="max-h-60">
                  {US_STATES.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <Field label="Zip Code" value={info.zip_code} onChange={v => update("zip_code", v)} />
          </div>
        </div>
        {mapsUrl && (
          <a href={mapsUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-sm text-primary hover:underline">
            <ExternalLink className="h-3.5 w-3.5" /> View on Google Maps
          </a>
        )}
      </section>

      {/* Project Details */}
      <section className="space-y-4">
        <h3 className="text-sm font-semibold text-muted-foreground">Project Details</h3>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label>Project Status</Label>
            <Select value={info.project_status} onValueChange={v => update("project_status", v, true)}>
              <SelectTrigger><SelectValue placeholder="Select" /></SelectTrigger>
              <SelectContent>
                {PROJECT_STATUSES.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Total Room Count {roomMatrixCount !== null ? <span className="text-muted-foreground font-normal">(from matrix: {roomMatrixCount})</span> : null}</Label>
            <Input type="number" value={info.total_room_count ?? ""} onChange={e => update("total_room_count", e.target.value ? Number(e.target.value) : null)} />
          </div>
          <div className="space-y-1.5">
            <Label>Target Opening Date</Label>
            <Popover>
              <PopoverTrigger asChild>
                <Button variant="outline" className={cn("w-full justify-start text-left font-normal", !info.target_opening_date && "text-muted-foreground")}>
                  <CalendarIcon className="mr-2 h-4 w-4" />
                  {info.target_opening_date ? format(parseISO(info.target_opening_date), "PPP") : "Pick a date"}
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-auto p-0" align="start">
                <Calendar
                  mode="single"
                  selected={info.target_opening_date ? parseISO(info.target_opening_date) : undefined}
                  onSelect={d => update("target_opening_date", d ? format(d, "yyyy-MM-dd") : null, true)}
                  className={cn("p-3 pointer-events-auto")}
                />
              </PopoverContent>
            </Popover>
          </div>
        </div>
      </section>

      {/* Contacts */}
      <section className="space-y-4">
        <h3 className="text-sm font-semibold text-muted-foreground">Contacts</h3>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Owner Name" value={info.owner_name} onChange={v => update("owner_name", v)} />
          <Field label="Owner Email" value={info.owner_email} onChange={v => update("owner_email", v)} type="email" />
          <Field label="General Contractor" value={info.general_contractor} onChange={v => update("general_contractor", v)} />
          <Field label="Architect" value={info.architect} onChange={v => update("architect", v)} />
          <Field label="Interior Designer" value={info.interior_designer} onChange={v => update("interior_designer", v)} />
        </div>
      </section>

      {/* Integrations */}
      <section className="space-y-4">
        <h3 className="text-sm font-semibold text-muted-foreground">Integrations</h3>
        <Field label="ClickUp List ID" value={info.clickup_list_id} onChange={v => update("clickup_list_id", v)} placeholder="e.g. 901234567890" />
        <ProjectAccountField projectId={projectId} />
      </section>

      {/* QuickBooks company for this project's entity */}
      <ProjectQuickBooks projectId={projectId} />

      {/* Invoice Approvers */}
      <ProjectApprovers projectId={projectId} />
    </div>
  );
}

function Field({ label, value, onChange, type = "text", className = "", placeholder }: {
  label: string; value: string; onChange: (v: string) => void; type?: string; className?: string; placeholder?: string;
}) {
  return (
    <div className={cn("space-y-1.5", className)}>
      <Label>{label}</Label>
      <Input type={type} value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder} />
    </div>
  );
}

function ConnectBankButton({ projectId, onDone }: { projectId: string; onDone: () => void }) {
  const [linkToken, setLinkToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const start = async () => {
    setLoading(true);
    const { data, error } = await supabase.functions.invoke("create-link-token");
    setLoading(false);
    if (error || !data?.link_token) { toast.error("Could not start the bank connection."); return; }
    localStorage.setItem("plaid_link_token", data.link_token);
    localStorage.setItem("plaid_project_id", projectId);
    localStorage.setItem("plaid_return_to", window.location.pathname + window.location.search);
    setLinkToken(data.link_token);
  };
  const { open, ready } = usePlaidLink({
    token: linkToken,
    onSuccess: async (public_token, metadata) => {
      localStorage.removeItem("plaid_project_id");
      const { data, error } = await supabase.functions.invoke("exchange-public-token", {
        body: { public_token, project_id: projectId, institution_name: metadata.institution?.name || "Unknown", institution_id: metadata.institution?.institution_id || "" },
      });
      if (error) { toast.error("Failed to connect the bank."); return; }
      toast.success(data?.linked ? "Bank account connected and linked to this project" : "Bank connected. Pick the account for this project below.");
      onDone();
    },
    onExit: () => { setLinkToken(null); },
  });
  useEffect(() => { if (linkToken && ready) open(); }, [linkToken, ready, open]);
  return (
    <Button type="button" variant="outline" size="sm" onClick={start} disabled={loading}>
      {loading ? "Connecting…" : "Connect a bank account"}
    </Button>
  );
}

function ProjectAccountField({ projectId }: { projectId: string }) {
  const { isPartner } = useAuth();
  const [accounts, setAccounts] = useState<{ id: string; label: string }[]>([]);
  const [selected, setSelected] = useState<string>("");
  const [loaded, setLoaded] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!isPartner) return;
    (async () => {
      const [{ data: accts }, { data: proj }] = await Promise.all([
        supabase.from("plaid_accounts").select("id, institution_name, mask, name"),
        supabase.from("projects").select("plaid_account_id").eq("id", projectId).single(),
      ]);
      if (accts) {
        setAccounts(accts.map((a: any) => ({
          id: a.id,
          label: `${a.institution_name}${a.mask ? ` — ${a.mask}` : ""} (${a.name})`,
        })));
      }
      setSelected((proj as any)?.plaid_account_id ?? "");
      setLoaded(true);
    })();
  }, [projectId, isPartner, reload]);

  if (!isPartner || !loaded) return null;

  const handleChange = async (value: string) => {
    const accountId = value === "none" ? null : value;
    setSelected(accountId ?? "");
    const { error } = await supabase
      .from("projects")
      .update({ plaid_account_id: accountId } as any)
      .eq("id", projectId);
    if (error) toast.error("Failed to link account");
    else toast.success(accountId ? "Account linked to project" : "Account unlinked");
  };

  return (
    <div className="space-y-1.5">
      <Label>Project Account</Label>
      <Select value={selected || "none"} onValueChange={handleChange}>
        <SelectTrigger><SelectValue placeholder="Select an account" /></SelectTrigger>
        <SelectContent>
          <SelectItem value="none">No account linked</SelectItem>
          {accounts.map(a => (
            <SelectItem key={a.id} value={a.id}>{a.label}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      <p className="text-xs text-muted-foreground">Link a bank account (connected under Expenses › Expense Settings) to show its real balance as this project's Cash Balance. Without one, the balance comes from QuickBooks.</p>
      <ConnectBankButton projectId={projectId} onDone={() => setReload(r => r + 1)} />
    </div>
  );
}
