import { useEffect, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  Mail,
  Plus,
  MoreHorizontal,
  Loader2,
  Eye,
  Edit,
  Trash2,
  Copy,
  Send,
  Users,
  FileText,
  ChevronRight,
  ArrowLeft,
  Check,
  Calendar,
  AlertCircle,
  FileSpreadsheet,
  Layers,
  ChevronsUpDown,
  DollarSign,
  UserCheck,
  X,
  FlaskConical,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Clock,
  PauseCircle,
  PlayCircle,
  Folder,
  FolderOpen,
} from "lucide-react";
import { Button } from "@/components/ui/button.tsx";
import { Card } from "@/components/ui/card.tsx";
import { Input } from "@/components/ui/input.tsx";
import { Label } from "@/components/ui/label.tsx";
import { Badge } from "@/components/ui/badge.tsx";
import { Checkbox } from "@/components/ui/checkbox.tsx";
import { Skeleton } from "@/components/ui/skeleton.tsx";
import { cn } from "@/lib/utils.ts";
import { api } from "@/lib/api.ts";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu.tsx";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet.tsx";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog.tsx";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover.tsx";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select.tsx";
import { toast } from "sonner";
import TemplatePickerModal from "@/components/TemplatePickerModal.tsx";
import SimpleEditor from "@/components/SimpleEditor.tsx";
import MultiTemplateTestModal from "@/components/MultiTemplateTestModal.tsx";
import LiveCampaignMonitor from "@/components/LiveCampaignMonitor.tsx";
import { PauseDialog, timingSentence, useResume, when } from "./_components/send-controls.tsx";
import { safePreviewHtml } from "@/lib/email-preview.ts";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog.tsx";

// The server's pre-send spam checks: the mail still goes, but each warning makes the spam folder more likely.
function showSpamWarnings(warnings?: string[]) {
  for (const w of warnings ?? []) toast.warning(w, { duration: 10000 });
}

export default function CampaignsPage() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  // Wizard Drawer State
  const [wizardOpen, setWizardOpen] = useState(false);
  const [step, setStep] = useState(1);
  const [campaignId, setCampaignId] = useState<number | null>(null);
  // Status of the campaign open in the wizard; Save as Draft only changes it for a draft or a scheduled one.
  const [editingStatus, setEditingStatus] = useState<string | null>(null);
  const [editingScheduledAt, setEditingScheduledAt] = useState<string | null>(null);

  // Step 1: Details
  const [name, setName] = useState("");
  const [subject, setSubject] = useState("");
  const [previewText, setPreviewText] = useState("");
  const [fromName, setFromName] = useState("");
  const [fromEmail, setFromEmail] = useState("");
  const [replyToName, setReplyToName] = useState("");
  const [replyToEmail, setReplyToEmail] = useState("");
  const [replyToEmails, setReplyToEmails] = useState<string[]>([]);
  const [newReplyToEmail, setNewReplyToEmail] = useState("");
  const [replyToListId, setReplyToListId] = useState<number | null>(null);

  const handleAddReplyToEmail = () => {
    const trimmed = newReplyToEmail.trim().toLowerCase();
    if (!trimmed) return;
    if (!trimmed.includes("@")) {
      toast.error("Please enter a valid receptionist email address.");
      return;
    }
    if (replyToEmails.includes(trimmed)) {
      toast.error("This receptionist email address is already added.");
      return;
    }
    setReplyToEmails([...replyToEmails, trimmed]);
    setNewReplyToEmail("");
  };

  // Sender Domain Sheet State
  const [sendersSheetOpen, setSendersSheetOpen] = useState(false);
  const [newSenderName, setNewSenderName] = useState("");
  const [newSenderEmail, setNewSenderEmail] = useState("");

  // Step 2: Audience / Recipients
  const [recipientTab, setRecipientTab] = useState<"lists" | "folders" | "segments" | "individual">("lists");
  const [selectedListIds, setSelectedListIds] = useState<number[]>([]);
  const [excludedListIds, setExcludedListIds] = useState<number[]>([]);
  const [individualEmails, setIndividualEmails] = useState<string[]>([]);
  const [newIndividualEmail, setNewIndividualEmail] = useState("");
  const [skipUnengaged, setSkipUnengaged] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [listPopoverOpen, setListPopoverOpen] = useState(false);
  const [folderPopoverOpen, setFolderPopoverOpen] = useState(false);
  const [excludeListPopoverOpen, setExcludeListPopoverOpen] = useState(false);
  const [replyListPopoverOpen, setReplyListPopoverOpen] = useState(false);
  const audienceId = selectedListIds[0] ? String(selectedListIds[0]) : "";

  const handleAddIndividualEmail = () => {
    const trimmed = newIndividualEmail.trim().toLowerCase();
    if (!trimmed) return;
    if (!trimmed.includes("@")) {
      toast.error("Please enter a valid email address.");
      return;
    }
    if (individualEmails.includes(trimmed)) {
      toast.error("This email address is already added.");
      return;
    }
    if (individualEmails.length >= 10) {
      toast.error("You can add up to 10 individual contact email addresses.");
      return;
    }
    setIndividualEmails([...individualEmails, trimmed]);
    setNewIndividualEmail("");
  };

  // Step 3: Template
  const [selectedTemplateId, setSelectedTemplateId] = useState<number | null>(null);
  const [selectedTemplateHtml, setSelectedTemplateHtml] = useState<string>("");

  // Step 5: Test Email State & Quota Modal State
  const [testEmail, setTestEmail] = useState<string>("");
  const [lastTestSentTo, setLastTestSentTo] = useState<{ email: string; time: string } | null>(null);
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [sendConfirmOpen, setSendConfirmOpen] = useState(false);

  // Template Picker / Editor State
  const [pickerOpen, setPickerOpen] = useState(false);
  const [editorMode, setEditorMode] = useState<"none" | "simple">("none");
  const [multiModalOpen, setMultiModalOpen] = useState(false);
  const [multiModalMode, setMultiModalMode] = useState<"test" | "combine">("test");

  // Report Modal State

  // Delete Confirm State
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  // Bulk Delete State
  const [selectedCampaigns, setSelectedCampaigns] = useState<number[]>([]);

  // Queries
  const { data: campaigns, isLoading: isLoadingCampaigns } = useQuery({
    queryKey: ["campaigns"],
    queryFn: () => api.campaigns.list(),
    // Live counts while anything is going out; quiet otherwise.
    refetchInterval: (q) => (q.state.data?.some((c: any) => c.status === "sending" || c.status === "scheduled") ? 10_000 : false),
  });

  const { data: campaignsStats } = useQuery({
    queryKey: ["campaigns-stats"],
    queryFn: () => api.campaigns.stats(),
    refetchInterval: (q) => ((q.state.data?.sending ?? 0) + (q.state.data?.scheduled ?? 0) > 0 ? 10_000 : false),
  });

  const { data: listsData } = useQuery({
    queryKey: ["lists-for-campaign"],
    queryFn: () => api.lists.list({ pageSize: 10000 }),
    enabled: wizardOpen,
  });

  const { data: senders } = useQuery({
    queryKey: ["senders-for-campaign"],
    queryFn: () => api.senders.list(),
    enabled: wizardOpen && step === 1,
  });

  const { data: templates } = useQuery({
    queryKey: ["templates-for-campaign"],
    queryFn: () => api.templates.list(),
    enabled: wizardOpen && step === 3,
  });

  // Contact Stats Query for Step 2 & 5
  const listIdsParam = selectedListIds.length > 0 ? selectedListIds.join(",") : "";
  const { data: audienceStats, isLoading: isLoadingAudienceStats } = useQuery({
    queryKey: ["audience-stats", listIdsParam],
    queryFn: () => api.contacts.stats({ listIds: listIdsParam }),
    enabled: wizardOpen && selectedListIds.length > 0,
  });

  // Step 5 asks the server who Send would reach and how long it takes, by the sender's own rules (excluded lists,
  // individual contacts, already-sent, the daily limit). It replaced a list-only count and an SES-only "plan limit".
  const { data: estimate, isLoading: isLoadingEstimate, dataUpdatedAt: estimateAt } = useQuery({
    queryKey: ["send-estimate", campaignId],
    queryFn: () => api.campaigns.estimate(campaignId!),
    enabled: wizardOpen && step === 5 && !!campaignId,
    staleTime: 0,
  });
  const sendCount = estimate?.recipients ?? 0;

  const lists = listsData?.data ?? [];

  // Group lists by folder so attaching a folder selects EVERY list inside it (zero missed contacts).
  const foldersWithLists = (() => {
    const map = new Map<number, { id: number; name: string; lists: any[]; totalMembershipCount: number }>();
    for (const l of lists) {
      const fId = Number(l.folderId);
      if (!Number.isFinite(fId) || fId <= 0) continue;
      let entry = map.get(fId);
      if (!entry) {
        entry = { id: fId, name: l.folderName && l.folderName !== "—" ? l.folderName : `Folder #${fId}`, lists: [], totalMembershipCount: 0 };
        map.set(fId, entry);
      }
      entry.lists.push(l);
      entry.totalMembershipCount += Number(l.contactCount ?? 0);
    }
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
  })();

  const toggleFolderSelection = (folder: { id: number; name: string; lists: any[] }) => {
    const folderListIds = folder.lists.map((l: any) => l.id);
    const allSelected = folderListIds.length > 0 && folderListIds.every((id: number) => selectedListIds.includes(id));
    if (allSelected) {
      setSelectedListIds(selectedListIds.filter((id) => !folderListIds.includes(id)));
    } else {
      setSelectedListIds([...new Set([...selectedListIds, ...folderListIds])]);
    }
  };

  const fullySelectedFolders = foldersWithLists.filter(
    (f) => f.lists.length > 0 && f.lists.every((l: any) => selectedListIds.includes(l.id))
  );
  const partiallySelectedFolders = foldersWithLists.filter(
    (f) =>
      f.lists.some((l: any) => selectedListIds.includes(l.id)) &&
      !f.lists.every((l: any) => selectedListIds.includes(l.id))
  );

  // Live exchange rate for cost estimate in step 5
  const { data: campaignExchangeRate } = useQuery({
    queryKey: ["billing-exchange-rate"],
    queryFn: () => api.billing.exchangeRate(),
    staleTime: 5 * 60 * 1000,
    enabled: wizardOpen && step === 5,
  });

  // Mutations
  const createCampaignMutation = useMutation({
    mutationFn: (data: any) => api.campaigns.create(data),
    onSuccess: (data) => {
      setCampaignId(data.id);
      queryClient.invalidateQueries({ queryKey: ["campaigns"] });
      queryClient.invalidateQueries({ queryKey: ["campaigns-stats"] });
      setStep(2);
    },
    onError: (err: any) => {
      const serverDetails = err?.response?.data?.details;
      const serverError = err?.response?.data?.error;
      const msg = serverDetails ? `${serverError || "Save failed"}: ${serverDetails}` : (serverError || err?.message || "Failed to save campaign details.");
      toast.error(msg, { duration: 6000 });
    },
  });

  const updateCampaignMutation = useMutation({
    mutationFn: (vars: { id: number; data: any }) => api.campaigns.update(vars.id, vars.data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["campaigns"] });
      queryClient.invalidateQueries({ queryKey: ["campaigns-stats"] });
    },
    onError: (err: any) => {
      const serverDetails = err?.response?.data?.details;
      const serverError = err?.response?.data?.error;
      const msg = serverDetails ? `${serverError || "Update failed"}: ${serverDetails}` : (serverError || err?.message || "Failed to update campaign.");
      toast.error(msg, { duration: 6000 });
    },
  });

  // The server checks the email and builds the list of everyone before it answers, which takes up to a minute for a
  // big list, and the Send button used to spin all that time. Now the progress page opens at once and shows
  // "Getting ready" while it runs (it reads this mutation by its key); these callbacks still fire after the wizard is gone.
  const sendCampaignMutation = useMutation({
    mutationKey: ["send-campaign"],
    mutationFn: (id: number) => api.campaigns.send(id),
    onSuccess: (data: any, id: number) => {
      queryClient.invalidateQueries({ queryKey: ["campaigns"] });
      queryClient.invalidateQueries({ queryKey: ["campaigns-stats"] });
      queryClient.invalidateQueries({ queryKey: ["campaign-progress", String(id)] });
      toast.success(data?.recipientCount ? `Sending to ${Number(data.recipientCount).toLocaleString()} people.` : "This campaign is already sending.");
      showSpamWarnings(data?.warnings);
    },
    onError: (err: any, id: number) => {
      queryClient.invalidateQueries({ queryKey: ["campaign-progress", String(id)] });
      const serverDetails = err?.response?.data?.details;
      const serverError = err?.response?.data?.error;
      const msg = serverDetails ? `${serverError || "Send failed"}: ${serverDetails}` : (serverError || err?.message || "Failed to send campaign.");
      toast.error(msg, { duration: 6000 });
    },
  });

  const sendTestEmailMutation = useMutation({
    mutationFn: (vars: { testEmail: string }) => {
      const resolvedReplyToEmail = replyToEmails.length > 0 ? replyToEmails.join(",") : null;
      const draftData = {
        subject,
        fromName: fromName || senders?.[0]?.name || "Talent Suite 2026",
        fromEmail: fromEmail || senders?.[0]?.email || "events@premiumroles.com",
        replyToEmail: resolvedReplyToEmail,
        replyToListId,
        templateHtml: selectedTemplateHtml,
      };
      return api.campaigns.sendTest(campaignId || 0, vars.testEmail, draftData);
    },
    onSuccess: (data: any, vars) => {
      const sentTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      setLastTestSentTo({ email: vars.testEmail, time: sentTime });
      toast.success(`Test email sent to ${vars.testEmail}! Please check your inbox.`);
      showSpamWarnings(data?.warnings);
    },
    onError: (err: any) => {
      const serverDetails = err?.response?.data?.details;
      const serverError = err?.response?.data?.error;
      const msg = serverDetails ? `${serverError || "Failed to send test email"}: ${serverDetails}` : (serverError || err?.message || "Failed to send test email.");
      toast.error(msg, { duration: 6000 });
    },
  });

  const handleSendTestEmail = () => {
    if (!testEmail || !testEmail.trim() || !testEmail.includes("@")) {
      toast.error("Please enter a valid test email address.");
      return;
    }
    if (!selectedTemplateHtml) {
      toast.error("Please select or design an email template before sending a test email.");
      return;
    }
    sendTestEmailMutation.mutate({ testEmail: testEmail.trim() });
  };

  const deleteCampaignMutation = useMutation({
    mutationFn: (id: number) => api.campaigns.delete(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["campaigns"] });
      queryClient.invalidateQueries({ queryKey: ["campaigns-stats"] });
      toast.success("Campaign deleted.");
      setDeleteOpen(false);
      setDeletingId(null);
    },
    onError: (err: Error) => toast.error(err.message || "Failed to delete campaign.", { duration: 8000 }),
  });

  const bulkDeleteMutation = useMutation({
    mutationFn: (ids: number[]) => api.campaigns.deleteBulk(ids),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["campaigns"] });
      queryClient.invalidateQueries({ queryKey: ["campaigns-stats"] });
      toast.success(`Deleted ${data.affected} campaign${data.affected === 1 ? "" : "s"}.`);
      setSelectedCampaigns([]);
      setBulkDeleteOpen(false);
    },
    onError: (err: Error) => toast.error(err.message || "Failed to delete selected campaigns.", { duration: 8000 }),
  });

  const duplicateCampaignMutation = useMutation({
    mutationFn: (id: number) => api.campaigns.duplicate(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["campaigns"] });
      queryClient.invalidateQueries({ queryKey: ["campaigns-stats"] });
      toast.success("Campaign duplicated.");
    },
    onError: () => {
      toast.error("Failed to duplicate campaign.");
    },
  });

  const [pauseTarget, setPauseTarget] = useState<{ id: number; name: string } | null>(null);
  const resume = useResume();

  const createSenderMutation = useMutation({
    mutationFn: (data: { name: string; email: string }) => api.senders.create(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["senders-for-campaign"] });
      toast.success("Sender added successfully!");
      setNewSenderName("");
      setNewSenderEmail("");
    },
    onError: () => {
      toast.error("Failed to add sender.");
    },
  });

  const resetWizard = () => {
    setStep(1);
    setCampaignId(null);
    setEditingStatus(null);
    setEditingScheduledAt(null);
    setName("");
    setSubject("");
    setPreviewText("");
    setFromName("");
    setFromEmail("");
    setReplyToName("");
    setReplyToEmail("");
    setReplyToEmails([]);
    setNewReplyToEmail("");
    setReplyToListId(null);
    setRecipientTab("lists");
    setSelectedListIds([]);
    setExcludedListIds([]);
    setIndividualEmails([]);
    setNewIndividualEmail("");
    setSkipUnengaged(false);
    setShowAdvanced(false);
    setListPopoverOpen(false);
    setExcludeListPopoverOpen(false);
    setSelectedTemplateId(null);
    setSelectedTemplateHtml("");
    setTestEmail("");
    setLastTestSentTo(null);
  };

  const handleOpenCreate = () => {
    resetWizard();
    setWizardOpen(true);
  };

  // Find in CAREER141 (10 Nov) hands over a list it just saved: open a new campaign with that list already chosen
  // and named after it, then take the hand-over out of the address so a refresh does not open another one.
  const [handOver, setHandOver] = useSearchParams();
  useEffect(() => {
    const listId = Number(handOver.get("newWithList"));
    if (!Number.isInteger(listId) || listId <= 0) return;
    const listName = handOver.get("listName") ?? "";
    resetWizard();
    setSelectedListIds([listId]);
    if (listName) setName(listName);
    setWizardOpen(true);
    setHandOver({}, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per hand-over; the wizard setters are stable
  }, [handOver]);

  const handleOpenEdit = async (campaign: any) => {
    // A sending campaign isn't edited (the server refuses it too): its progress page has Pause.
    const showProgress = () => {
      setWizardOpen(false);
      resetWizard();
      toast.info("This campaign is sending. Pause it first if you need to edit it.");
      navigate(`/campaigns/${campaign.id}/progress`);
    };
    if (campaign.status === "sending") return showProgress();
    resetWizard();
    setCampaignId(campaign.id);
    setWizardOpen(true);

    let fullCampaign = campaign;
    try {
      fullCampaign = await api.campaigns.get(campaign.id);
    } catch (err) {
      console.warn("Failed to fetch fresh campaign details, using list item fallback:", err);
    }
    if (fullCampaign.status === "sending") return showProgress(); // the list was out of date
    setEditingStatus(fullCampaign.status ?? null);
    setEditingScheduledAt(fullCampaign.status === "scheduled" ? fullCampaign.scheduledAt ?? null : null);

    setName(fullCampaign.name || "");
    setSubject(fullCampaign.subject || "");
    setPreviewText(fullCampaign.previewText || "");
    setFromName(fullCampaign.fromName || "");
    setFromEmail(fullCampaign.fromEmail || "");
    setReplyToName(fullCampaign.replyToName || "");
    setReplyToEmail(fullCampaign.replyToEmail || "");

    if (fullCampaign.replyToEmail) {
      const emails = String(fullCampaign.replyToEmail).split(",").map(e => e.trim()).filter(Boolean);
      setReplyToEmails(emails);
    } else {
      setReplyToEmails([]);
    }

    setReplyToListId(fullCampaign.replyToListId ? Number(fullCampaign.replyToListId) : null);
    setSkipUnengaged(Boolean(fullCampaign.skipUnengaged));

    if (fullCampaign.audienceType === "individual" || fullCampaign.individualEmails) {
      setRecipientTab("individual");
      const emails = String(fullCampaign.individualEmails || "").split(",").map(e => e.trim()).filter(Boolean);
      setIndividualEmails(emails);
    } else {
      setRecipientTab("lists");
    }

    let listIds: number[] = [];
    if (fullCampaign.audienceListIds) {
      listIds = String(fullCampaign.audienceListIds)
        .split(",")
        .map(id => Number(id.trim()))
        .filter(n => !isNaN(n) && n > 0);
    } else if (fullCampaign.audienceId && Number(fullCampaign.audienceId) > 0) {
      listIds = [Number(fullCampaign.audienceId)];
    }
    setSelectedListIds(listIds);

    if (fullCampaign.excludeListIds) {
      const exc = String(fullCampaign.excludeListIds)
        .split(",")
        .map(id => Number(id.trim()))
        .filter(n => !isNaN(n) && n > 0);
      setExcludedListIds(exc);
      if (exc.length > 0) setShowAdvanced(true);
    } else {
      setExcludedListIds([]);
    }

    setSelectedTemplateHtml(fullCampaign.templateHtml || "");
    setStep(1);
  };

  const handleSaveDraft = () => {
    const resolvedReplyToEmail = replyToEmails.length > 0 ? replyToEmails.join(",") : null;
    const payload = {
      name: name || "Untitled Campaign Draft",
      subject: subject || "",
      previewText: previewText || null,
      fromName: fromName || "Default Sender",
      fromEmail: fromEmail || "",
      replyToName: replyToName.trim() || null,
      replyToEmail: resolvedReplyToEmail,
      replyToListId,
      audienceType: recipientTab === "individual" ? "individual" : "list",
      audienceId: selectedListIds[0] || 0,
      audienceListIds: recipientTab === "individual" ? null : (selectedListIds.length > 0 ? selectedListIds.join(",") : null),
      individualEmails: recipientTab === "individual" ? (individualEmails.length > 0 ? individualEmails.join(",") : null) : null,
      excludeListIds: excludedListIds.length > 0 ? excludedListIds.join(",") : null,
      skipUnengaged,
      templateHtml: selectedTemplateHtml || "",
      // Only a new, draft or scheduled campaign becomes a draft; a sent or paused one keeps its status (it used to
      // turn back into a draft, and a sending one stopped).
      ...(!campaignId || editingStatus === "draft" || editingStatus === "scheduled" ? { status: "draft" } : {}),
    };

    if (campaignId) {
      updateCampaignMutation.mutate(
        { id: campaignId, data: payload },
        {
          onSuccess: () => {
            toast.success(
              editingStatus === "scheduled" ? "Saved as a draft. It is no longer scheduled."
                : editingStatus === "draft" ? "Draft saved." : "Changes saved.",
            );
            setWizardOpen(false);
            resetWizard();
          },
        }
      );
    } else {
      createCampaignMutation.mutate(payload, {
        onSuccess: () => {
          toast.success("Draft created and saved!");
          setWizardOpen(false);
          resetWizard();
        },
      });
    }
  };

  const handleNextStep1 = () => {
    if (!fromName || !fromEmail) {
      toast.error("Please provide a sender name and email.");
      return;
    }
    if (!testEmail) {
      setTestEmail(fromEmail);
    }
    const resolvedReplyToEmail = replyToEmails.length > 0 ? replyToEmails.join(",") : null;

    console.log("[STEP 1] replyToEmails:", replyToEmails, "resolved:", resolvedReplyToEmail);

    const step1Data = { fromName, fromEmail, replyToName, replyToEmail: resolvedReplyToEmail, replyToListId };

    if (campaignId) {
      // Existing campaign — update immediately
      updateCampaignMutation.mutate(
        { id: campaignId, data: step1Data },
        { onSuccess: () => setStep(2) }
      );
    } else {
      // NEW campaign — create a draft immediately so replyToEmail is persisted
      createCampaignMutation.mutate(
        {
          name: name || "Untitled Campaign",
          subject: subject || "(No subject)",
          previewText: previewText || null,
          fromName,
          fromEmail,
          replyToName: replyToName.trim() || null,
          replyToEmail: resolvedReplyToEmail,
          replyToListId,
          templateHtml: "",
          audienceType: "list",
          audienceId: 0,
          audienceListIds: null,
          individualEmails: null,
          excludeListIds: null,
          skipUnengaged: false,
        },
        {
          onSuccess: (data) => {
            setCampaignId(data.id);
            console.log("[STEP 1] Campaign draft created with ID:", data.id, "replyToEmail:", data.replyToEmail);
            setStep(2);
          },
        }
      );
    }
  };

  const handleNextStep2 = () => {
    if (recipientTab === "individual") {
      if (individualEmails.length === 0) {
        toast.error("Please add at least one individual contact email address.");
        return;
      }
    } else {
      if (selectedListIds.length === 0) {
        toast.error("Please select at least one target audience list.");
        return;
      }
    }

    // campaignId is always set now (created in Step 1)
    updateCampaignMutation.mutate(
      {
        id: campaignId!,
        data: {
          audienceType: recipientTab === "individual" ? "individual" : "list",
          audienceId: selectedListIds[0] || 0,
          audienceListIds: recipientTab === "individual" ? null : selectedListIds.join(","),
          individualEmails: recipientTab === "individual" ? individualEmails.join(",") : null,
          excludeListIds: excludedListIds.length > 0 ? excludedListIds.join(",") : null,
          skipUnengaged,
        },
      },
      { onSuccess: () => setStep(3) }
    );
  };

  const handleNextStep3 = () => {
    if (!subject) {
      toast.error("Subject is missing. Please add a subject line before sending.");
      return;
    }
    if (!name) {
      toast.error("Campaign Name is missing.");
      return;
    }

    const resolvedReplyToEmail = replyToEmails.length > 0 ? replyToEmails.join(",") : null;

    console.log("[CAMPAIGN WIZARD] handleNextStep3 replyToEmails state:", replyToEmails);
    console.log("[CAMPAIGN WIZARD] resolvedReplyToEmail being saved:", resolvedReplyToEmail);

    const payload = {
      name,
      subject,
      previewText,
      fromName,
      fromEmail,
      replyToName: replyToName.trim() || null,
      replyToEmail: resolvedReplyToEmail,
      replyToListId,
      audienceType: recipientTab === "individual" ? "individual" : "list",
      audienceId: selectedListIds[0] || 0,
      audienceListIds: recipientTab === "individual" ? null : selectedListIds.join(","),
      individualEmails: recipientTab === "individual" ? individualEmails.join(",") : null,
      excludeListIds: excludedListIds.length > 0 ? excludedListIds.join(",") : null,
      skipUnengaged,
      templateHtml: selectedTemplateHtml,
    };

    // campaignId is always set now (created in Step 1)
    updateCampaignMutation.mutate(
      { id: campaignId!, data: payload },
      { onSuccess: () => setStep(4) }
    );
  };

  const handleSelectTemplate = async (template: any) => {
    try {
      const fullTemplate = await api.templates.get(template.id);
      setSelectedTemplateId(template.id);
      setSelectedTemplateHtml(fullTemplate.contentHtml || "");
      setPickerOpen(false); // Close the modal

      if (campaignId) {
        updateCampaignMutation.mutate({
          id: campaignId,
          data: {
            templateHtml: fullTemplate.contentHtml || "",
          },
        });
      }
    } catch {
      toast.error("Failed to fetch template HTML.");
    }
  };

  const handleSelectOption = (option: "drag-drop" | "simple" | "html") => {
    setPickerOpen(false);
    if (option === "simple") {
      setEditorMode("simple");
      // Hide the wizard momentarily to show the full-screen editor
      setWizardOpen(false);
    } else {
      toast.info(`${option} editor coming soon!`);
    }
  };

  const handleOpenEditorForCurrent = () => {
    setWizardOpen(false);
    setEditorMode("simple");
  };

  const handleSimpleEditorSave = async (savedName: string, savedHtml: string) => {
    const cleanHtml = savedHtml.trim();
    setSelectedTemplateHtml(cleanHtml);

    // 1. Update existing campaign draft if created
    if (campaignId) {
      updateCampaignMutation.mutate({
        id: campaignId,
        data: { templateHtml: cleanHtml },
      });
    } else if (name && name.trim()) {
      try {
        const newCamp = await api.campaigns.create({
          name: name.trim(),
          subject: subject.trim() || name.trim(),
          fromName: fromName || "Talent Suite 2026",
          fromEmail: fromEmail || "events@premiumroles.com",
          templateHtml: cleanHtml,
        });
        setCampaignId(newCamp.id);
      } catch (err) {
        console.warn("Failed to auto-create draft for template save:", err);
      }
    }

    // 2. Update selected base template if linked
    if (selectedTemplateId) {
      try {
        await api.templates.update(selectedTemplateId, {
          name: savedName.trim() || "Campaign Template",
          contentHtml: cleanHtml,
        });
        queryClient.invalidateQueries({ queryKey: ["templates-for-campaign"] });
      } catch (err) {
        console.warn("Failed to update base template record:", err);
      }
    }

    setEditorMode("none");
    setWizardOpen(true);
    toast.success("Email design & attachments updated successfully!");
  };

  const createCampaignTemplateMutation = useMutation({
    mutationFn: (data: any) => api.templates.create(data),
    onSuccess: (newTemplate) => {
      handleSelectTemplate(newTemplate);
      setEditorMode("none");
      setWizardOpen(true); // Bring back the wizard
      toast.success("Template created and assigned!");
    },
    onError: () => {
      toast.error("Failed to create template.");
    }
  });

  const handleNextStep4 = () => {
    if (!selectedTemplateHtml) {
      toast.error("Please select an email template.");
      return;
    }
    if (campaignId) {
      updateCampaignMutation.mutate(
        {
          id: campaignId,
          data: {
            templateHtml: selectedTemplateHtml,
          },
        },
        { onSuccess: () => setStep(5) }
      );
    } else {
      setStep(5);
    }
  };

  const handleNext = () => {
    if (step === 1) handleNextStep1();
    else if (step === 2) handleNextStep2();
    else if (step === 3) handleNextStep3();
    else if (step === 4) handleNextStep4();
  };

  const [scheduleAt, setScheduleAt] = useState("");
  const scheduleCampaignMutation = useMutation({
    // datetime-local is the sender's own clock; toISOString turns it into the absolute moment the server stores.
    mutationFn: (vars: { id: number; at: string }) => api.campaigns.schedule(vars.id, new Date(vars.at).toISOString()),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["campaigns"] });
      queryClient.invalidateQueries({ queryKey: ["campaigns-stats"] });
      toast.success(`Scheduled for ${format(new Date(data.scheduledAt), "d MMM yyyy, h:mm a")}. It sends by itself.`);
      showSpamWarnings(data.warnings);
      setScheduleAt("");
      setWizardOpen(false);
      resetWizard();
    },
    onError: (err: any) => toast.error(err?.message || "Failed to schedule campaign.", { duration: 6000 }),
  });

  // A sent campaign's Send reaches only people who haven't had it yet (new contacts): that is /resume.
  const isResend = editingStatus === "sent";
  const confirmSend = () => {
    if (!campaignId) return;
    setSendConfirmOpen(false);
    if (isResend) resume.mutate(campaignId, { onSuccess: () => { setWizardOpen(false); resetWizard(); } });
    else {
      sendCampaignMutation.mutate(campaignId);
      setWizardOpen(false);
      resetWizard();
      // Straight to the progress page: getting ready, then how far it got, time left and when it finishes.
      navigate(`/campaigns/${campaignId}/progress`);
    }
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case "draft":
        return <Badge variant="secondary" className="bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-300">Draft</Badge>;
      case "scheduled":
        return <Badge className="bg-blue-100 text-blue-800 hover:bg-blue-100 dark:bg-blue-900/30 dark:text-blue-400">Scheduled</Badge>;
      case "sending":
        return <Badge className="bg-amber-100 text-amber-800 animate-pulse hover:bg-amber-100 dark:bg-amber-900/30 dark:text-amber-400">Sending</Badge>;
      case "paused":
        return <Badge className="bg-orange-100 text-orange-800 hover:bg-orange-100 dark:bg-orange-900/30 dark:text-orange-400">Paused</Badge>;
      case "sent":
        return <Badge className="bg-emerald-100 text-emerald-800 hover:bg-emerald-100 dark:bg-emerald-900/30 dark:text-emerald-400">Sent</Badge>;
      default:
        return <Badge variant="outline">{status}</Badge>;
    }
  };

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      {/* Header and stats */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight bg-gradient-to-r from-emerald-500 to-green-600 bg-clip-text text-transparent">
            Email Campaigns
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Create, manage, and track bulk newsletters and marketing campaigns.
          </p>
        </div>
        <Button onClick={handleOpenCreate} className="bg-emerald-600 hover:bg-emerald-700 text-white shadow-md transition-all">
          <Plus className="size-4 mr-2" />
          Create Campaign
        </Button>
      </div>

      {/* Stats Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-4">
        <Card className="p-4 bg-card border border-border/60 hover:shadow-md transition-shadow">
          <p className="text-xs font-semibold text-muted-foreground uppercase">Total</p>
          <p className="text-2xl font-bold mt-1">{campaignsStats?.total ?? 0}</p>
        </Card>
        <Card className="p-4 bg-card border border-border/60 hover:shadow-md transition-shadow">
          <p className="text-xs font-semibold text-emerald-600 uppercase">Sent</p>
          <p className="text-2xl font-bold mt-1 text-emerald-600">{campaignsStats?.sent ?? 0}</p>
        </Card>
        <Card className="p-4 bg-card border border-border/60 hover:shadow-md transition-shadow">
          <p className="text-xs font-semibold text-amber-500 uppercase">Sending</p>
          <p className="text-2xl font-bold mt-1 text-amber-500">{campaignsStats?.sending ?? 0}</p>
        </Card>
        <Card className="p-4 bg-card border border-border/60 hover:shadow-md transition-shadow">
          <p className="text-xs font-semibold text-blue-500 uppercase">Scheduled</p>
          <p className="text-2xl font-bold mt-1 text-blue-500">{campaignsStats?.scheduled ?? 0}</p>
        </Card>
        <Card className="p-4 bg-card border border-border/60 hover:shadow-md transition-shadow">
          <p className="text-xs font-semibold text-gray-500 uppercase">Drafts</p>
          <p className="text-2xl font-bold mt-1 text-gray-500">{campaignsStats?.draft ?? 0}</p>
        </Card>
      </div>

      {/* Live multi-campaign monitor (sending / paused / scheduled / finished today) */}
      <LiveCampaignMonitor />

      {/* Campaigns list */}
      <Card className="border border-border/50 overflow-hidden shadow-sm">
        {selectedCampaigns.length > 0 && (
          <div className="bg-muted/50 p-3 border-b border-border flex items-center justify-between">
            <span className="text-sm font-medium">{selectedCampaigns.length} campaigns selected</span>
            <Button 
              variant="destructive" 
              size="sm"
              onClick={() => setBulkDeleteOpen(true)}
              disabled={bulkDeleteMutation.isPending}
            >
              {bulkDeleteMutation.isPending ? <Loader2 className="size-4 animate-spin mr-2" /> : <Trash2 className="size-4 mr-2" />}
              Delete Selected
            </Button>
          </div>
        )}
        {isLoadingCampaigns ? (
          <div className="p-6 space-y-4">
            <Skeleton className="h-8 w-1/4" />
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </div>
        ) : !campaigns || campaigns.length === 0 ? (
          <div className="text-center py-16 px-4 space-y-3">
            <div className="size-12 rounded-full bg-emerald-50 dark:bg-emerald-950/30 flex items-center justify-center mx-auto text-emerald-600">
              <Mail className="size-6" />
            </div>
            <h3 className="text-lg font-semibold">No campaigns yet</h3>
            <p className="text-sm text-muted-foreground max-w-sm mx-auto">
              Ready to send your first newsletter? Click the Create Campaign button to get started.
            </p>
            <Button onClick={handleOpenCreate} variant="outline" className="mt-2">
              Start Wizard
            </Button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/30 text-muted-foreground font-medium">
                  <th className="p-4 w-10">
                    <Checkbox
                      checked={campaigns.length > 0 && selectedCampaigns.length === campaigns.length}
                      onCheckedChange={(checked) => {
                        if (checked) {
                          setSelectedCampaigns(campaigns.map((c: any) => c.id));
                        } else {
                          setSelectedCampaigns([]);
                        }
                      }}
                    />
                  </th>
                  <th className="p-4">Campaign Name</th>
                  <th className="p-4">Status</th>
                  <th className="p-4">Recipients</th>
                  <th className="p-4">Date</th>
                  <th className="p-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/40">
                {campaigns.map((campaign: any) => (
                  <tr key={campaign.id} className="hover:bg-muted/20 transition-colors">
                    <td className="p-4 w-10">
                      <Checkbox
                        checked={selectedCampaigns.includes(campaign.id)}
                        onCheckedChange={(checked) => {
                          if (checked) {
                            setSelectedCampaigns((prev) => [...prev, campaign.id]);
                          } else {
                            setSelectedCampaigns((prev) => prev.filter((id) => id !== campaign.id));
                          }
                        }}
                      />
                    </td>
                    <td className="p-4 select-none">
                      <button
                        type="button"
                        onClick={() => handleOpenEdit(campaign)}
                        className="block text-left font-semibold text-gray-900 dark:text-gray-100 hover:text-emerald-600 transition-colors cursor-pointer"
                      >
                        {campaign.name}
                      </button>
                      <div className="text-xs text-muted-foreground mt-0.5 line-clamp-1">{campaign.subject}</div>
                    </td>
                    <td className="p-4">
                      {["sending", "paused"].includes(campaign.status) ? (
                        <button type="button" className="cursor-pointer" aria-label={`See progress of ${campaign.name}`} onClick={() => navigate(`/campaigns/${campaign.id}/progress`)}>
                          {getStatusBadge(campaign.status)}
                        </button>
                      ) : (
                        getStatusBadge(campaign.status)
                      )}
                      {campaign.status === "scheduled" && campaign.scheduledAt && (
                        <div className="text-xs text-muted-foreground mt-1">{format(new Date(campaign.scheduledAt), "d MMM, h:mm a")}</div>
                      )}
                      {/* The sweep pauses a scheduled send it could not start (server/lib/campaign-sender.ts). */}
                      {campaign.status === "paused" && campaign.scheduledAt && !campaign.totalRecipients && (
                        <div className="text-xs text-red-600 mt-1 max-w-[180px]">Scheduled send didn't start. Open it and press Send to see why.</div>
                      )}
                    </td>
                    <td className="p-4">
                      <span className="font-medium">{(campaign.totalRecipients || 0).toLocaleString()}</span>
                    </td>
                    <td className="p-4 text-muted-foreground text-xs">
                      {campaign.status === "sent" && campaign.sentAt ? (
                        <span>Sent {format(new Date(campaign.sentAt), "MMM d, yyyy h:mm a")}</span>
                      ) : (
                        <span>Created {format(new Date(campaign.createdAt), "MMM d, yyyy")}</span>
                      )}
                    </td>
                    <td className="p-4 text-right">
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon" className="size-8 cursor-pointer" aria-label={`Actions for ${campaign.name}`}>
                            <MoreHorizontal className="size-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-44">
                          {campaign.status !== "sending" && (
                            <DropdownMenuItem className="cursor-pointer font-medium" onClick={() => handleOpenEdit(campaign)}>
                              <Edit className="size-4 mr-2" />
                              {campaign.status === "draft" ? "Edit Draft" : campaign.status === "sent" ? "Edit / Resend" : "Edit"}
                            </DropdownMenuItem>
                          )}
                          {["sent", "sending", "paused"].includes(campaign.status) && (
                            <DropdownMenuItem
                              className="cursor-pointer font-medium text-emerald-600 focus:text-emerald-700"
                              onClick={() => navigate(`/analytics/${campaign.id}`)}
                            >
                              <Eye className="size-4 mr-2" />
                              View Report
                            </DropdownMenuItem>
                          )}
                          {["sending", "paused", "scheduled"].includes(campaign.status) && (
                            <DropdownMenuItem className="cursor-pointer font-medium" onClick={() => navigate(`/campaigns/${campaign.id}/progress`)}>
                              <Clock className="size-4 mr-2" />
                              View Progress
                            </DropdownMenuItem>
                          )}
                          {campaign.status === "sending" && (
                            <DropdownMenuItem
                              className="cursor-pointer text-amber-600 focus:text-amber-700 font-medium"
                              onClick={() => setPauseTarget({ id: campaign.id, name: campaign.name })}
                            >
                              <PauseCircle className="size-4 mr-2" />
                              Pause Sending
                            </DropdownMenuItem>
                          )}
                          {campaign.status === "paused" && (
                            <DropdownMenuItem
                              className="cursor-pointer text-emerald-600 focus:text-emerald-700 font-medium"
                              disabled={resume.isPending}
                              onClick={() => resume.mutate(campaign.id)}
                            >
                              <PlayCircle className="size-4 mr-2" />
                              Resume Sending
                            </DropdownMenuItem>
                          )}
                          <DropdownMenuItem className="cursor-pointer" onClick={() => duplicateCampaignMutation.mutate(campaign.id)}>
                            <Copy className="size-4 mr-2" />
                            Duplicate
                          </DropdownMenuItem>
                          {campaign.status !== "sending" && (
                            <DropdownMenuItem
                              className="cursor-pointer text-destructive focus:text-destructive"
                              onClick={() => {
                                setDeletingId(campaign.id);
                                setDeleteOpen(true);
                              }}
                            >
                              <Trash2 className="size-4 mr-2" />
                              Delete
                            </DropdownMenuItem>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Wizard Drawer */}
      <Sheet open={wizardOpen} onOpenChange={setWizardOpen}>
        <SheetContent className="w-full sm:max-w-2xl overflow-y-auto flex flex-col p-0">
          <SheetHeader className="p-6 border-b border-border bg-muted/20">
            <SheetTitle className="text-xl font-bold flex items-center justify-between">
              <span>{campaignId ? "Edit Campaign" : "New Campaign"}</span>
              <span className="text-xs font-semibold px-2.5 py-1 bg-primary/10 text-primary rounded-full">
                Step {step} of 5
              </span>
            </SheetTitle>
          </SheetHeader>

          {/* Progress Bar */}
          <div className="w-full h-1 bg-muted">
            <div
              className="h-full bg-emerald-500 transition-all duration-300"
              style={{ width: `${(step / 5) * 100}%` }}
            />
          </div>

          <div className="flex-1 p-6 space-y-6">
            {/* Step 1: Sender */}
            {step === 1 && (
              <div className="space-y-4">
                <div>
                  <h3 className="text-lg font-semibold">Who is sending this email campaign?</h3>
                  <p className="text-xs text-muted-foreground">To preselect your default sender as the campaign sender, please verify it in your sender settings.</p>
                </div>
                <div className="space-y-3">
                  <div className="space-y-1">
                    <div className="flex justify-between items-center">
                      <Label>Email address</Label>
                      <Button variant="link" size="sm" className="h-auto p-0 text-emerald-600 font-semibold" onClick={() => setSendersSheetOpen(true)}>
                        <Plus className="size-3 mr-1" /> Add a new sender
                      </Button>
                    </div>
                    <Select
                      value={fromEmail ? `${fromName}|${fromEmail}` : ""}
                      onValueChange={(v) => {
                        const [n, e] = v.split("|");
                        setFromName(n);
                        setFromEmail(e);
                      }}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue placeholder="Select a sender..." />
                      </SelectTrigger>
                      <SelectContent>
                        {senders?.map((s) => (
                          <SelectItem key={s.id} value={`${s.name}|${s.email}`}>
                            {s.name} &lt;{s.email}&gt;
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <Label htmlFor="camp-from-name">Name</Label>
                      <Input
                        id="camp-from-name"
                        placeholder="Who is sending the campaign?"
                        value={fromName}
                        onChange={(e) => setFromName(e.target.value)}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="camp-from-email">Email (Read Only)</Label>
                      <Input
                        id="camp-from-email"
                        value={fromEmail}
                        readOnly
                        className="bg-muted"
                      />
                    </div>
                  </div>

                  {/* Custom Reply-To Inbox & Receptionist List Section */}
                  <div className="pt-3 border-t space-y-4">
                    <div>
                      <Label className="font-semibold text-sm">Reply-To / Receptionist Inbox (Optional)</Label>
                      <p className="text-xs text-muted-foreground">Specify individual email addresses or choose a Receptionist Contact List to receive campaign replies in Gmail or Outlook.</p>
                    </div>

                    <div className="space-y-3">
                      {/* Select a Receptionist Contact List (Searchable Popover) */}
                      <div className="space-y-1">
                        <Label className="text-xs font-semibold">Select Receptionist Contact List (Optional)</Label>
                        <Popover open={replyListPopoverOpen} onOpenChange={setReplyListPopoverOpen}>
                          <PopoverTrigger asChild>
                            <Button
                              variant="outline"
                              role="combobox"
                              aria-expanded={replyListPopoverOpen}
                              className="w-full justify-between text-left font-normal h-9 text-sm border-input"
                            >
                              <span className="truncate">
                                {!replyToListId
                                  ? "-- None (Use Manual Email Below) --"
                                  : lists.find((l: any) => l.id === replyToListId)
                                  ? `📋 ${lists.find((l: any) => l.id === replyToListId).name} (${lists.find((l: any) => l.id === replyToListId).contactCount ?? 0} contacts)`
                                  : `List #${replyToListId}`}
                              </span>
                              <ChevronsUpDown className="ml-2 size-4 shrink-0 opacity-50" />
                            </Button>
                          </PopoverTrigger>
                          <PopoverContent className="w-[--radix-popover-trigger-width] p-0" align="start">
                            <Command>
                              <CommandInput placeholder="Search receptionist lists by name or ID..." className="text-xs" />
                              <CommandList className="max-h-[220px] overflow-y-auto p-1" onWheel={(e) => e.stopPropagation()}>
                                <CommandEmpty>No lists found matching search.</CommandEmpty>
                                <CommandGroup>
                                  {/* Option to clear / select none */}
                                  <CommandItem
                                    value="none select-none clear"
                                    onSelect={() => {
                                      setReplyToListId(null);
                                      setReplyListPopoverOpen(false);
                                    }}
                                    className="cursor-pointer text-xs flex items-center justify-between py-2 text-muted-foreground italic border-b mb-1"
                                  >
                                    <span>-- None (Use Manual Email Below) --</span>
                                    {!replyToListId && <Check className="size-3.5 text-primary" />}
                                  </CommandItem>

                                  {lists.map((list: any) => {
                                    const isSelected = replyToListId === list.id;
                                    const searchValue = `${list.name} id-${list.id}`;
                                    return (
                                      <CommandItem
                                        key={list.id}
                                        value={searchValue}
                                        onSelect={() => {
                                          setReplyToListId(list.id);
                                          setReplyListPopoverOpen(false);
                                        }}
                                        className="cursor-pointer text-xs flex items-center justify-between py-2"
                                      >
                                        <div className="flex items-center gap-2">
                                          <span className="font-semibold">📋 {list.name}</span>
                                          <span className="text-[10px] text-muted-foreground">#{list.id}</span>
                                        </div>
                                        <div className="flex items-center gap-1.5">
                                          <span className="text-[11px] text-muted-foreground">({list.contactCount ?? 0} contacts)</span>
                                          {isSelected && <Check className="size-3.5 text-emerald-600 font-bold" />}
                                        </div>
                                      </CommandItem>
                                    );
                                  })}
                                </CommandGroup>
                              </CommandList>
                            </Command>
                          </PopoverContent>
                        </Popover>
                      </div>

                      {/* Dynamic One-by-One Receptionist Email Adder */}
                      <div className="space-y-2 pt-2 border-t">
                        <Label className="text-xs font-semibold">Add Individual Receptionist Email Addresses</Label>
                        <div className="flex gap-2">
                          <Input
                            placeholder="Enter receptionist email address (e.g. support@company.com)..."
                            value={newReplyToEmail}
                            onChange={(e) => setNewReplyToEmail(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                handleAddReplyToEmail();
                              }
                            }}
                            className="h-10 text-sm"
                          />
                          <Button
                            type="button"
                            onClick={handleAddReplyToEmail}
                            disabled={!newReplyToEmail.trim()}
                            className="h-10 text-xs font-bold gap-1 px-4 shrink-0"
                          >
                            <Plus className="size-4" /> Add Email
                          </Button>
                        </div>

                        {/* Added Receptionist Emails List / Badges */}
                        {replyToEmails.length === 0 ? (
                          <div className="p-3.5 border border-dashed rounded-lg bg-slate-50 dark:bg-slate-900/40 text-center space-y-1">
                            <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">No individual receptionist emails added yet.</p>
                            <p className="text-[11px] text-muted-foreground">Type an email address above and click Add Email to add receptionists one by one.</p>
                          </div>
                        ) : (
                          <div className="space-y-2 pt-1">
                            <div className="flex items-center justify-between text-xs font-semibold text-slate-600 dark:text-slate-400">
                              <span>Added Receptionist Inboxes ({replyToEmails.length})</span>
                              <button
                                type="button"
                                onClick={() => setReplyToEmails([])}
                                className="text-red-600 hover:underline cursor-pointer text-xs"
                              >
                                Clear all
                              </button>
                            </div>
                            <div className="flex flex-wrap gap-2 p-3 bg-muted/30 border rounded-lg">
                              {replyToEmails.map((email, idx) => (
                                <Badge
                                  key={idx}
                                  variant="secondary"
                                  className="py-1 px-3 bg-blue-50 dark:bg-blue-950/40 text-blue-900 dark:text-blue-200 border border-blue-200 dark:border-blue-800 text-xs font-semibold flex items-center gap-1.5"
                                >
                                  <span>📬 {email}</span>
                                  <X
                                    className="size-3.5 cursor-pointer hover:text-red-600 ml-1"
                                    onClick={() => setReplyToEmails(replyToEmails.filter((_, i) => i !== idx))}
                                  />
                                </Badge>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* Reply-To Display Name */}
                        <div className="space-y-1 pt-2">
                          <Label htmlFor="camp-reply-name" className="text-xs font-semibold">Reply-To Display Name (Optional)</Label>
                          <Input
                            id="camp-reply-name"
                            placeholder="e.g. Support Team"
                            value={replyToName}
                            onChange={(e) => setReplyToName(e.target.value)}
                            className="h-9 text-sm"
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Step 2: Recipients */}
            {step === 2 && (
              <div className="space-y-4">
                <div>
                  <h3 className="text-lg font-semibold">Recipients</h3>
                  <p className="text-xs text-muted-foreground">The people who receive your campaign</p>
                </div>

                {/* Recipient Tabs: Lists | Folders | Segments | Individual contacts */}
                <div className="flex items-center gap-1 border-b pb-2 flex-wrap">
                  <button
                    type="button"
                    onClick={() => setRecipientTab("lists")}
                    className={cn(
                      "px-3.5 py-1.5 text-xs font-bold rounded-md transition-colors cursor-pointer flex items-center gap-1.5",
                      recipientTab === "lists"
                        ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 shadow-sm"
                        : "text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                    )}
                  >
                    <span>Lists</span>
                    {selectedListIds.length > 0 && (
                      <span className="px-1.5 py-0.2 bg-emerald-500 text-white rounded-full text-[10px] font-extrabold">
                        {selectedListIds.length}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setRecipientTab("folders")}
                    className={cn(
                      "px-3.5 py-1.5 text-xs font-bold rounded-md transition-colors cursor-pointer flex items-center gap-1.5",
                      recipientTab === "folders"
                        ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 shadow-sm"
                        : "text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                    )}
                  >
                    <Folder className="size-3.5" />
                    <span>Folders</span>
                    {fullySelectedFolders.length > 0 && (
                      <span className="px-1.5 py-0.2 bg-emerald-500 text-white rounded-full text-[10px] font-extrabold">
                        {fullySelectedFolders.length}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setRecipientTab("segments")}
                    className={cn(
                      "px-3.5 py-1.5 text-xs font-bold rounded-md transition-colors cursor-pointer",
                      recipientTab === "segments"
                        ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 shadow-sm"
                        : "text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                    )}
                  >
                    Segments
                  </button>
                  <button
                    type="button"
                    onClick={() => setRecipientTab("individual")}
                    className={cn(
                      "px-3.5 py-1.5 text-xs font-bold rounded-md transition-colors cursor-pointer flex items-center gap-1.5",
                      recipientTab === "individual"
                        ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 shadow-sm"
                        : "text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                    )}
                  >
                    <span>Individual contacts</span>
                    {individualEmails.length > 0 && (
                      <span className="px-1.5 py-0.2 bg-emerald-500 text-white rounded-full text-[10px] font-extrabold">
                        {individualEmails.length}
                      </span>
                    )}
                  </button>
                </div>

                <div className="space-y-4">
                  {/* ── TAB 1: LISTS ── */}
                  {recipientTab === "lists" && (
                    <div className="space-y-3">
                      <div className="space-y-1">
                        <div className="flex items-center justify-between mb-1">
                          <Label className="font-semibold text-sm">Send to</Label>
                          {selectedListIds.length > 0 && (
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                                {selectedListIds.length} {selectedListIds.length === 1 ? "list" : "lists"} selected
                              </span>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() => setSelectedListIds([])}
                                className="h-auto p-0 text-xs text-red-600 hover:text-red-700 hover:bg-transparent"
                              >
                                Clear selection
                              </Button>
                            </div>
                          )}
                        </div>

                        <Popover open={listPopoverOpen} onOpenChange={setListPopoverOpen}>
                          <PopoverTrigger asChild>
                            <Button
                              variant="outline"
                              role="combobox"
                              aria-expanded={listPopoverOpen}
                              className="w-full justify-between text-left font-normal h-10 border-input"
                            >
                              <span className="truncate">
                                {selectedListIds.length === 0
                                  ? "Select list(s), segment(s) or individual contacts"
                                  : selectedListIds.length === 1
                                  ? lists.find((l: any) => l.id === selectedListIds[0])?.name ?? "1 list selected"
                                  : `${selectedListIds.length} lists selected (${selectedListIds.map(id => lists.find((l: any) => l.id === id)?.name).filter(Boolean).join(", ")})`}
                              </span>
                              <ChevronsUpDown className="ml-2 size-4 shrink-0 opacity-50" />
                            </Button>
                          </PopoverTrigger>
                          <PopoverContent className="w-[--radix-popover-trigger-width] p-0" align="start">
                            <Command>
                              <CommandInput placeholder="Search lists by name or ID..." />
                              <CommandList
                                className="max-h-[280px] overflow-y-auto pointer-events-auto touch-auto p-1"
                                onWheel={(e) => e.stopPropagation()}
                              >
                                <CommandEmpty>No lists found.</CommandEmpty>
                                <CommandGroup>
                                  <div className="flex items-center justify-between px-2 py-1.5 border-b border-border/50 text-xs">
                                    <div className="flex items-center gap-2">
                                      <button
                                        type="button"
                                        onClick={() => setSelectedListIds(lists.map((l: any) => l.id))}
                                        className="text-primary hover:underline font-medium cursor-pointer"
                                      >
                                        Select All ({lists.length})
                                      </button>
                                      {selectedListIds.length > 0 && (
                                        <>
                                          <span className="text-gray-300">|</span>
                                          <button
                                            type="button"
                                            onClick={() => setSelectedListIds([])}
                                            className="text-red-600 hover:underline font-medium cursor-pointer flex items-center gap-1"
                                          >
                                            Clear Selection
                                          </button>
                                        </>
                                      )}
                                    </div>
                                    <span className="text-muted-foreground">{selectedListIds.length} / {lists.length} selected</span>
                                  </div>
                                  {lists.map((list: any) => {
                                    const isSelected = selectedListIds.includes(list.id);
                                    const uniqueValue = `${list.name} id-${list.id}`;
                                    return (
                                      <CommandItem
                                        key={list.id}
                                        value={uniqueValue}
                                        onSelect={() => {
                                          if (isSelected) {
                                            setSelectedListIds(selectedListIds.filter((id) => id !== list.id));
                                          } else {
                                            setSelectedListIds([...selectedListIds, list.id]);
                                          }
                                        }}
                                        className="cursor-pointer flex items-center justify-between py-2"
                                      >
                                        <div className="flex items-center gap-2">
                                          <Checkbox
                                            checked={isSelected}
                                            onCheckedChange={() => {
                                              if (isSelected) {
                                                setSelectedListIds(selectedListIds.filter((id) => id !== list.id));
                                              } else {
                                                setSelectedListIds([...selectedListIds, list.id]);
                                              }
                                            }}
                                          />
                                          <div className="flex flex-col">
                                            <span className="font-semibold text-sm">{list.name}</span>
                                            <span className="text-[10px] text-muted-foreground">
                                              ID: #{list.id}{list.folderName && list.folderName !== "—" ? ` · ${list.folderName}` : ""}
                                            </span>
                                          </div>
                                        </div>
                                        <span className="text-xs text-muted-foreground">
                                          ({list.contactCount ?? 0} contacts)
                                        </span>
                                      </CommandItem>
                                    );
                                  })}
                                </CommandGroup>
                              </CommandList>
                            </Command>
                          </PopoverContent>
                        </Popover>

                        {/* Selected List Badges/Pills */}
                        {selectedListIds.length > 0 && (
                          <div className="space-y-1.5 pt-2">
                            <div className="flex flex-wrap gap-1.5">
                              {selectedListIds.map((id) => {
                                const listObj = lists.find((l: any) => l.id === id);
                                return (
                                  <Badge
                                    key={id}
                                    variant="secondary"
                                    className="flex items-center gap-1 text-xs py-1 px-2.5 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-800"
                                  >
                                    <span className="font-medium">{listObj?.name || `List #${id}`} <span className="opacity-70 text-[10px]">#{id}</span></span>
                                    <span className="text-[10px] text-emerald-600 dark:text-emerald-400">({listObj?.contactCount ?? 0})</span>
                                    <X
                                      className="size-3 cursor-pointer ml-0.5 hover:text-red-500"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setSelectedListIds(selectedListIds.filter((item) => item !== id));
                                      }}
                                    />
                                  </Badge>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* ── TAB 2: FOLDERS (attaches every list inside selected folder) ── */}
                  {recipientTab === "folders" && (
                    <div className="space-y-3">
                      <div className="space-y-1">
                        <div className="flex items-center justify-between mb-1">
                          <Label className="font-semibold text-sm">Attach folder(s)</Label>
                          {selectedListIds.length > 0 && (
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                                {fullySelectedFolders.length > 0
                                  ? `${fullySelectedFolders.length} ${fullySelectedFolders.length === 1 ? "folder" : "folders"} · `
                                  : ""}
                                {selectedListIds.length} {selectedListIds.length === 1 ? "list" : "lists"} selected
                              </span>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() => setSelectedListIds([])}
                                className="h-auto p-0 text-xs text-red-600 hover:text-red-700 hover:bg-transparent"
                              >
                                Clear selection
                              </Button>
                            </div>
                          )}
                        </div>

                        <Popover open={folderPopoverOpen} onOpenChange={setFolderPopoverOpen}>
                          <PopoverTrigger asChild>
                            <Button
                              variant="outline"
                              role="combobox"
                              aria-expanded={folderPopoverOpen}
                              className="w-full justify-between text-left font-normal h-10 border-input"
                            >
                              <span className="truncate flex items-center gap-2">
                                <FolderOpen className="size-4 shrink-0 text-muted-foreground" />
                                {fullySelectedFolders.length === 0 && partiallySelectedFolders.length === 0
                                  ? "Search and attach folder(s) — selects all lists inside"
                                  : fullySelectedFolders.length === 1 && partiallySelectedFolders.length === 0
                                  ? `${fullySelectedFolders[0].name} (${fullySelectedFolders[0].lists.length} lists attached)`
                                  : `${fullySelectedFolders.length} folder(s) attached${partiallySelectedFolders.length > 0 ? ` · ${partiallySelectedFolders.length} partial` : ""} (${selectedListIds.length} lists)`}
                              </span>
                              <ChevronsUpDown className="ml-2 size-4 shrink-0 opacity-50" />
                            </Button>
                          </PopoverTrigger>
                          <PopoverContent className="w-[--radix-popover-trigger-width] p-0" align="start">
                            <Command>
                              <CommandInput placeholder="Search folders by name or ID..." />
                              <CommandList
                                className="max-h-[300px] overflow-y-auto pointer-events-auto touch-auto p-1"
                                onWheel={(e) => e.stopPropagation()}
                              >
                                <CommandEmpty>No folders found.</CommandEmpty>
                                <CommandGroup>
                                  <div className="flex items-center justify-between px-2 py-1.5 border-b border-border/50 text-xs">
                                    <span className="text-muted-foreground">
                                      Clicking a folder attaches every list inside it
                                    </span>
                                    <span className="text-muted-foreground">{foldersWithLists.length} folders</span>
                                  </div>
                                  {foldersWithLists.map((folder) => {
                                    const folderListIds = folder.lists.map((l: any) => l.id);
                                    const selectedCount = folderListIds.filter((id: number) => selectedListIds.includes(id)).length;
                                    const allSelected = selectedCount === folderListIds.length && folderListIds.length > 0;
                                    const isPartial = selectedCount > 0 && !allSelected;
                                    const uniqueValue = `${folder.name} id-${folder.id}`;
                                    return (
                                      <CommandItem
                                        key={folder.id}
                                        value={uniqueValue}
                                        onSelect={() => toggleFolderSelection(folder)}
                                        className="cursor-pointer flex items-center justify-between py-2.5 gap-3"
                                      >
                                        <div className="flex items-center gap-2.5 min-w-0">
                                          <Checkbox
                                            checked={allSelected ? true : isPartial ? "indeterminate" : false}
                                            onCheckedChange={() => toggleFolderSelection(folder)}
                                          />
                                          <Folder className={cn("size-4 shrink-0", allSelected ? "text-emerald-500" : "text-muted-foreground")} />
                                          <div className="flex flex-col min-w-0">
                                            <span className="font-semibold text-sm truncate">{folder.name}</span>
                                            <span className="text-[10px] text-muted-foreground truncate">
                                              ID: #{folder.id} · {folder.lists.length} {folder.lists.length === 1 ? "list" : "lists"}
                                              {isPartial ? ` (${selectedCount}/${folder.lists.length} selected)` : ""}
                                            </span>
                                          </div>
                                        </div>
                                        <span className="text-xs text-muted-foreground shrink-0">
                                          ({folder.totalMembershipCount.toLocaleString()} contacts)
                                        </span>
                                      </CommandItem>
                                    );
                                  })}
                                </CommandGroup>
                              </CommandList>
                            </Command>
                          </PopoverContent>
                        </Popover>

                        {/* Attached Folder Summary Cards */}
                        {(fullySelectedFolders.length > 0 || partiallySelectedFolders.length > 0) && (
                          <div className="space-y-2 pt-2">
                            {fullySelectedFolders.map((folder) => (
                              <div
                                key={folder.id}
                                className="rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 p-3 space-y-1.5"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex items-center gap-2 min-w-0">
                                    <FolderOpen className="size-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                                    <span className="font-bold text-sm text-emerald-900 dark:text-emerald-100 truncate">
                                      {folder.name}
                                    </span>
                                    <Badge variant="secondary" className="text-[10px] bg-emerald-600 text-white shrink-0">
                                      All {folder.lists.length} {folder.lists.length === 1 ? "list" : "lists"}
                                    </Badge>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => toggleFolderSelection(folder)}
                                    className="text-emerald-700 dark:text-emerald-300 hover:text-red-500 cursor-pointer shrink-0"
                                    title="Remove folder and all its lists"
                                  >
                                    <X className="size-4" />
                                  </button>
                                </div>
                                <div className="flex flex-wrap gap-1">
                                  {folder.lists.map((l: any) => (
                                    <span
                                      key={l.id}
                                      className="text-[11px] px-2 py-0.5 rounded bg-white/80 dark:bg-slate-900/70 border border-emerald-200/80 dark:border-emerald-800/80 text-slate-700 dark:text-slate-200"
                                    >
                                      {l.name} <span className="text-muted-foreground">({Number(l.contactCount ?? 0).toLocaleString()})</span>
                                    </span>
                                  ))}
                                </div>
                              </div>
                            ))}
                            {partiallySelectedFolders.map((folder) => {
                              const pickedCount = folder.lists.filter((l: any) => selectedListIds.includes(l.id)).length;
                              return (
                                <div
                                  key={folder.id}
                                  className="rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 p-3 flex items-center justify-between gap-2 text-xs"
                                >
                                  <div className="flex items-center gap-2 min-w-0">
                                    <Folder className="size-4 text-amber-600 shrink-0" />
                                    <span className="font-semibold truncate">{folder.name}</span>
                                    <span className="text-muted-foreground">({pickedCount}/{folder.lists.length} lists selected)</span>
                                  </div>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    className="h-7 text-xs shrink-0"
                                    onClick={() => toggleFolderSelection(folder)}
                                  >
                                    Attach all {folder.lists.length}
                                  </Button>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* ── TAB 3: SEGMENTS ── */}
                  {recipientTab === "segments" && (
                    <div className="p-6 bg-muted/20 border rounded-lg text-center space-y-2">
                      <p className="text-sm font-semibold">Dynamic Contact Segments</p>
                      <p className="text-xs text-muted-foreground">Select saved dynamic filter segments or switch to Lists or Individual contacts tab.</p>
                    </div>
                  )}

                  {/* ── TAB 3: INDIVIDUAL CONTACTS ── */}
                  {recipientTab === "individual" && (
                    <div className="space-y-4">
                      <div className="space-y-2">
                        <Label className="font-semibold text-xs text-slate-600 dark:text-slate-400">
                          Add up to 10 email addresses from your contacts.
                        </Label>
                        <div className="flex gap-2">
                          <Input
                            placeholder="Enter contact email address (e.g. john@example.com)..."
                            value={newIndividualEmail}
                            onChange={(e) => setNewIndividualEmail(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                handleAddIndividualEmail();
                              }
                            }}
                            className="h-10 text-sm"
                          />
                          <Button
                            type="button"
                            onClick={handleAddIndividualEmail}
                            disabled={individualEmails.length >= 10 || !newIndividualEmail.trim()}
                            className="h-10 text-xs font-bold gap-1 px-4"
                          >
                            <Plus className="size-4" /> Add contact
                          </Button>
                        </div>
                      </div>

                      {/* Empty State Box */}
                      {individualEmails.length === 0 ? (
                        <div className="p-8 border border-dashed rounded-xl bg-slate-50 dark:bg-slate-900/40 text-center space-y-3">
                          <div className="size-10 rounded-full bg-slate-200 dark:bg-slate-800 flex items-center justify-center mx-auto text-slate-600 dark:text-slate-400">
                            <UserCheck className="size-5" />
                          </div>
                          <div className="space-y-1">
                            <p className="text-sm font-bold text-slate-800 dark:text-slate-200">There are no contacts in this list yet.</p>
                            <p className="text-xs text-muted-foreground">Add up to 10 email addresses from your contacts.</p>
                          </div>
                        </div>
                      ) : (
                        /* Individual Email Pills List */
                        <div className="space-y-2">
                          <div className="flex items-center justify-between text-xs font-semibold text-slate-600 dark:text-slate-400">
                            <span>Selected Individual Contacts ({individualEmails.length} / 10)</span>
                            <button
                              type="button"
                              onClick={() => setIndividualEmails([])}
                              className="text-red-600 hover:underline cursor-pointer"
                            >
                              Clear all
                            </button>
                          </div>
                          <div className="flex flex-wrap gap-2 p-3 bg-muted/20 border rounded-lg">
                            {individualEmails.map((email, idx) => (
                              <Badge
                                key={idx}
                                variant="secondary"
                                className="py-1 px-3 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-800 text-xs font-semibold flex items-center gap-1.5"
                              >
                                <span>{email}</span>
                                <X
                                  className="size-3.5 cursor-pointer hover:text-red-600 ml-1"
                                  onClick={() => setIndividualEmails(individualEmails.filter((_, i) => i !== idx))}
                                />
                              </Badge>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Skip Unengaged Contacts */}
                  <div className="flex items-center space-x-2 pt-1">
                    <Checkbox
                      id="skip-unengaged-check"
                      checked={skipUnengaged}
                      onCheckedChange={(c) => setSkipUnengaged(Boolean(c))}
                    />
                    <Label htmlFor="skip-unengaged-check" className="font-normal text-sm cursor-pointer">
                      Don’t send to unengaged contacts
                    </Label>
                  </div>

                  {/* Advanced Options Toggle */}
                  <div>
                    <button
                      type="button"
                      onClick={() => setShowAdvanced(!showAdvanced)}
                      className="text-sm font-semibold text-emerald-600 hover:underline cursor-pointer flex items-center gap-1"
                    >
                      {showAdvanced ? "Hide advanced options" : "Advanced options"}
                      <ChevronRight className={cn("size-3.5 transition-transform", showAdvanced && "rotate-90")} />
                    </button>

                    {showAdvanced && (
                      <div className="mt-3 p-4 bg-muted/20 border rounded-lg space-y-4">
                        {/* Exclusion Lists */}
                        <div className="space-y-1.5">
                          <Label className="font-semibold text-xs text-red-600 dark:text-red-400">
                            Don’t send to (Exclusion Lists)
                          </Label>
                          <Popover open={excludeListPopoverOpen} onOpenChange={setExcludeListPopoverOpen}>
                            <PopoverTrigger asChild>
                              <Button
                                variant="outline"
                                role="combobox"
                                className="w-full justify-between text-left font-normal h-9 text-xs"
                              >
                                <span className="truncate text-muted-foreground">
                                  {excludedListIds.length === 0
                                    ? "Select list(s), segment(s) or individual contacts to exclude"
                                    : `${excludedListIds.length} exclusion lists selected`}
                                </span>
                                <ChevronsUpDown className="ml-2 size-3.5 opacity-50" />
                              </Button>
                            </PopoverTrigger>
                            <PopoverContent className="w-[--radix-popover-trigger-width] p-0" align="start">
                              <Command>
                                <CommandInput placeholder="Search exclusion lists..." className="text-xs" />
                                <CommandList className="max-h-[220px] overflow-y-auto p-1" onWheel={(e) => e.stopPropagation()}>
                                  <CommandEmpty>No lists found.</CommandEmpty>
                                  <CommandGroup>
                                    {lists.map((list: any) => {
                                      const isExcluded = excludedListIds.includes(list.id);
                                      return (
                                        <CommandItem
                                          key={list.id}
                                          value={`${list.name} exclude-${list.id}`}
                                          onSelect={() => {
                                            if (isExcluded) setExcludedListIds(excludedListIds.filter(id => id !== list.id));
                                            else setExcludedListIds([...excludedListIds, list.id]);
                                          }}
                                          className="cursor-pointer text-xs flex items-center justify-between py-1.5"
                                        >
                                          <div className="flex items-center gap-2">
                                            <Checkbox checked={isExcluded} />
                                            <span>{list.name}</span>
                                          </div>
                                          <span className="text-[10px] text-muted-foreground">({list.contactCount ?? 0})</span>
                                        </CommandItem>
                                      );
                                    })}
                                  </CommandGroup>
                                </CommandList>
                              </Command>
                            </PopoverContent>
                          </Popover>

                          {/* Excluded Badges */}
                          {excludedListIds.length > 0 && (
                            <div className="flex flex-wrap gap-1 pt-1">
                              {excludedListIds.map(id => (
                                <Badge key={id} variant="outline" className="bg-red-50 text-red-700 border-red-200 text-[11px] gap-1">
                                  <span>Excluded: {lists.find(l => l.id === id)?.name || `#${id}`}</span>
                                  <X className="size-3 cursor-pointer hover:text-red-900" onClick={() => setExcludedListIds(excludedListIds.filter(i => i !== id))} />
                                </Badge>
                              ))}
                            </div>
                          )}
                        </div>

                        {/* Filter Conditions */}
                        <div className="pt-1">
                          <Button type="button" variant="outline" size="sm" className="h-8 text-xs gap-1.5" onClick={() => toast.info("Custom condition filter added!")}>
                            <Plus className="size-3" /> Filter recipients (Add a condition)
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Recipient & Quota Summary Box */}
                  <div className="bg-slate-50 dark:bg-slate-900/60 p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-1">
                    <div className="flex items-center gap-2 text-sm font-extrabold text-slate-900 dark:text-slate-100">
                      <span>
                        {recipientTab === "individual"
                          ? `${individualEmails.length} recipients`
                          : `${isLoadingAudienceStats ? "..." : (audienceStats?.sendable ?? audienceStats?.subscribed ?? 0).toLocaleString()} recipients`}
                      </span>
                      {recipientTab !== "individual" && selectedListIds.length > 0 && (
                        <span className="text-xs font-medium text-muted-foreground">
                          across {selectedListIds.length} {selectedListIds.length === 1 ? "list" : "lists"}
                          {fullySelectedFolders.length > 0
                            ? ` (${fullySelectedFolders.length} ${fullySelectedFolders.length === 1 ? "folder" : "folders"})`
                            : ""}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      Big lists are fine: whatever doesn't fit today's send limit goes out by itself over the next days.
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* Step 3: Subject */}
            {step === 3 && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                <div className="space-y-6">
                  <div className="space-y-4">
                    <div>
                      <h3 className="text-lg font-semibold">Subject</h3>
                      <p className="text-xs text-muted-foreground">Add a subject line for this campaign.</p>
                    </div>
                    <div className="space-y-3">
                      <div className="space-y-1">
                        <Label htmlFor="camp-subject">Subject line*</Label>
                        <Input
                          id="camp-subject"
                          value={subject}
                          onChange={(e) => setSubject(e.target.value)}
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="camp-preview">Preview text</Label>
                        <Input
                          id="camp-preview"
                          value={previewText}
                          onChange={(e) => setPreviewText(e.target.value)}
                        />
                      </div>
                    </div>
                  </div>

                  <div className="space-y-4 pt-4 border-t border-border/60">
                    <div>
                      <h3 className="text-lg font-semibold">Internal Campaign Name</h3>
                      <p className="text-xs text-muted-foreground">Name your campaign for internal reference.</p>
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="camp-name">Campaign Name*</Label>
                      <Input
                        id="camp-name"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                      />
                    </div>
                  </div>
                </div>

                <div className="bg-muted/10 border border-border rounded-xl p-4 flex flex-col justify-center">
                  <div className="bg-white dark:bg-gray-900 border border-border shadow-sm rounded-lg overflow-hidden max-w-sm w-full mx-auto">
                    <div className="bg-gray-100 dark:bg-gray-800 px-4 py-2 border-b border-border flex justify-between items-center text-xs text-muted-foreground">
                      <span>9:47</span>
                      <span className="font-semibold">Inbox</span>
                      <span>100%</span>
                    </div>
                    <div className="p-4 flex gap-3 border-b border-border">
                      <div className="size-10 bg-indigo-500 rounded-full flex items-center justify-center text-white font-bold shrink-0">
                        {fromName ? fromName.charAt(0).toUpperCase() : "S"}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex justify-between items-baseline mb-0.5">
                          <span className="font-bold text-sm truncate">{fromName || "Sender"}</span>
                          <span className="text-[10px] text-muted-foreground shrink-0 ml-2">17:45</span>
                        </div>
                        <div className="font-semibold text-sm truncate">{subject || "Message subject..."}</div>
                        <div className="text-sm text-muted-foreground truncate">{previewText || "Your preview text"}</div>
                      </div>
                    </div>

                  </div>
                  <p className="text-[10px] text-center text-muted-foreground mt-4">Actual email preview may vary depending on the email client.</p>
                </div>
              </div>
            )}

            {/* Step 4: Design */}
            {step === 4 && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-lg font-semibold">Design</h3>
                    <p className="text-xs text-muted-foreground">Create and customize your email content.</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {selectedTemplateHtml && (
                      <Button
                        size="sm"
                        onClick={handleOpenEditorForCurrent}
                        className="bg-emerald-600 hover:bg-emerald-700 text-white font-medium shadow-sm"
                      >
                        <Edit className="size-4 mr-1.5" />
                        Edit Design
                      </Button>
                    )}
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setMultiModalMode("combine");
                        setMultiModalOpen(true);
                      }}
                    >
                      <Layers className="size-4 mr-1.5" />
                      Combine Templates
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setPickerOpen(true)}
                    >
                      {selectedTemplateHtml ? (
                        <>
                          <RefreshCw className="size-4 mr-2" />
                          Change Template
                        </>
                      ) : (
                        <>
                          <Plus className="size-4 mr-2" />
                          Choose Template
                        </>
                      )}
                    </Button>
                  </div>
                </div>

                <div className="mt-4">
                  {selectedTemplateId ? (
                    (() => {
                      const t = templates?.find((tpl: any) => tpl.id === selectedTemplateId);
                      if (!t) return null;
                      return (
                        <Card className="p-4 border-emerald-600 bg-emerald-50/10 shadow-sm flex flex-col justify-between">
                          <div className="space-y-1">
                            <div className="font-semibold text-sm line-clamp-1">{t.name}</div>
                            <div className="text-xs text-muted-foreground line-clamp-2">{t.subject || "No subject"}</div>
                          </div>
                          <div className="flex items-center justify-between mt-4">
                            <span className="text-[10px] text-muted-foreground">Updated {format(new Date(t.createdAt), "MMM d")}</span>
                            <div className="flex items-center gap-2">
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={handleOpenEditorForCurrent}
                                className="h-7 text-xs bg-white border-emerald-300 text-emerald-800 hover:bg-emerald-50"
                              >
                                <Edit className="size-3 mr-1" />
                                Edit Content
                              </Button>
                              <span className="size-5 rounded-full bg-emerald-500 flex items-center justify-center text-white">
                                <Check className="size-3" />
                              </span>
                            </div>
                          </div>
                        </Card>
                      );
                    })()
                  ) : selectedTemplateHtml ? (
                    <Card className="p-4 border-emerald-600 bg-emerald-50/10 shadow-sm flex items-center justify-between">
                      <div className="space-y-1">
                        <div className="font-semibold text-sm">Custom Campaign Design</div>
                        <div className="text-xs text-muted-foreground">Custom HTML design attached to campaign</div>
                      </div>
                      <Button
                        size="sm"
                        onClick={handleOpenEditorForCurrent}
                        className="bg-emerald-600 hover:bg-emerald-700 text-white font-medium text-xs h-8"
                      >
                        <Edit className="size-3.5 mr-1.5" />
                        Edit Design
                      </Button>
                    </Card>
                  ) : (
                    <div className="text-center py-8 px-4 border rounded-lg border-dashed">
                      <FileText className="size-8 mx-auto text-muted-foreground mb-3" />
                      <h4 className="font-medium">No template selected</h4>
                      <p className="text-xs text-muted-foreground mt-1 mb-4">You need an email design to send this campaign.</p>
                      <Button onClick={() => setPickerOpen(true)}>Choose a Template</Button>
                    </div>
                  )}
                </div>

                {selectedTemplateHtml && (
                  <div className="border border-border rounded-lg overflow-hidden mt-2 bg-muted/10">
                    <div className="px-3 py-2 bg-muted/30 border-b border-border flex items-center justify-between text-xs font-semibold text-muted-foreground">
                      <div className="flex items-center gap-2">
                        <Eye className="size-3.5 text-emerald-600" />
                        Template Preview
                      </div>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={handleOpenEditorForCurrent}
                        className="h-6 text-xs text-emerald-600 hover:text-emerald-700 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 font-semibold px-2"
                      >
                        <Edit className="size-3 mr-1" />
                        Edit Content
                      </Button>
                    </div>
                    <iframe
                      srcDoc={safePreviewHtml(selectedTemplateHtml)}
                      title="Selected Template HTML Preview"
                      className="w-full h-48 border-none bg-white"
                      sandbox="allow-same-origin"
                    />
                  </div>
                )}
              </div>
            )}

            {/* Step 5: Review & Send */}
            {step === 5 && (
              <div className="space-y-4">
                <div>
                  <h3 className="text-lg font-semibold">Review & Send</h3>
                  <p className="text-xs text-muted-foreground">Double check everything before sending.</p>
                </div>

                {/* Send Test Email Card */}
                <div className="bg-amber-50/70 border border-amber-200/90 dark:bg-amber-950/20 dark:border-amber-800/40 rounded-xl p-4 space-y-3">
                  <div className="flex items-start gap-3">
                    <div className="size-9 rounded-lg bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300 flex items-center justify-center shrink-0">
                      <FlaskConical className="size-5" />
                    </div>
                    <div className="flex-1 space-y-1">
                      <div className="flex items-center justify-between">
                        <h4 className="text-sm font-semibold text-amber-900 dark:text-amber-200">
                          Send a Test Email First
                        </h4>
                        <Badge variant="outline" className="bg-amber-100/80 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300 border-amber-300 dark:border-amber-700 text-[10px] font-semibold uppercase tracking-wide">
                          Recommended
                        </Badge>
                      </div>
                      <p className="text-xs text-amber-700 dark:text-amber-400 leading-relaxed">
                        Send a test email to yourself or a colleague to check design formatting, subject line, reply-to header, and links before sending to your full audience.
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-1">
                    <div className="relative flex-1">
                      <Input
                        type="email"
                        placeholder="Enter recipient test email (e.g. name@company.com)"
                        value={testEmail}
                        onChange={(e) => setTestEmail(e.target.value)}
                        className="bg-white dark:bg-slate-900 border-amber-300/80 dark:border-amber-800/80 text-xs focus-visible:ring-amber-500 pr-8"
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            handleSendTestEmail();
                          }
                        }}
                      />
                      {testEmail && (
                        <button
                          type="button"
                          onClick={() => setTestEmail("")}
                          aria-label="Clear the test email address"
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground text-xs"
                        >
                          <X className="size-3.5" />
                        </button>
                      )}
                    </div>
                    <Button
                      onClick={handleSendTestEmail}
                      disabled={sendTestEmailMutation.isPending || !testEmail.trim()}
                      className="bg-amber-600 hover:bg-amber-700 text-white shadow-sm font-medium text-xs h-9 px-4 shrink-0"
                    >
                      {sendTestEmailMutation.isPending ? (
                        <>
                          <Loader2 className="size-3.5 animate-spin mr-1.5" />
                          Sending Test...
                        </>
                      ) : (
                        <>
                          <Send className="size-3.5 mr-1.5" />
                          Send Test Email
                        </>
                      )}
                    </Button>
                  </div>

                  {lastTestSentTo && (
                    <div className="flex items-center gap-2 text-xs text-emerald-800 dark:text-emerald-300 bg-emerald-100/80 dark:bg-emerald-950/40 border border-emerald-300/70 dark:border-emerald-800/50 rounded-lg px-3 py-1.5">
                      <CheckCircle2 className="size-4 text-emerald-600 shrink-0" />
                      <span>
                        Test email sent to <strong className="font-semibold">{lastTestSentTo.email}</strong> at {lastTestSentTo.time}. Check your inbox!
                      </span>
                    </div>
                  )}

                  <div className="pt-1 flex flex-wrap items-center justify-between gap-2 border-t border-amber-200/70 dark:border-amber-800/40">
                    <span className="text-[11px] text-amber-800 dark:text-amber-300">
                      Need to check 2, 3, or all 12 templates at once (separate emails or combined in 1)?
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-8 text-xs border-amber-300 bg-white dark:bg-slate-900 hover:bg-amber-100/70 text-amber-900 dark:text-amber-200"
                      onClick={() => {
                        setMultiModalMode("test");
                        setMultiModalOpen(true);
                      }}
                    >
                      <FlaskConical className="size-3.5 mr-1.5" />
                      Test Multiple Templates
                    </Button>
                  </div>
                </div>

                <div className="space-y-3 bg-muted/10 border border-border/80 rounded-xl p-4">
                  <div className="grid grid-cols-2 gap-y-3 text-sm">
                    <div>
                      <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider block">Campaign Name</span>
                      <span className="font-medium text-gray-900 dark:text-gray-100">{name}</span>
                    </div>
                    <div>
                      <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider block">Subject Line</span>
                      <span className="font-medium text-gray-900 dark:text-gray-100">{subject}</span>
                    </div>
                    <div>
                      <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider block">From</span>
                      <span className="font-medium text-gray-900 dark:text-gray-100">{fromName} &lt;{fromEmail}&gt;</span>
                    </div>
                    <div>
                      <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider block">Reply-To (Receptionist Inbox)</span>
                      {replyToEmails.length > 0 ? (
                        <div className="flex flex-wrap gap-1 mt-0.5">
                          {replyToEmails.map((email) => (
                            <span
                              key={email}
                              className="inline-flex items-center gap-1 bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300 text-xs font-semibold px-2 py-0.5 rounded-full"
                            >
                              📬 {email}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span className="text-xs text-amber-600 dark:text-amber-400 font-medium">
                          ⚠️ Not set — replies will go to the From address
                        </span>
                      )}
                    </div>
                    <div className="col-span-2">
                      <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider block">Audience</span>
                      <span className="font-medium text-gray-900 dark:text-gray-100">
                        {recipientTab === "individual"
                          ? `${individualEmails.length} individual contact(s): ${individualEmails.join(", ")}`
                          : selectedListIds.length === 0
                            ? "No list selected"
                            : selectedListIds.map((id) => lists.find((l: any) => l.id === id)?.name || `List #${id}`).join(", ")}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Audience count alert */}
                <div className="bg-emerald-50 border border-emerald-200 dark:bg-emerald-950/20 dark:border-emerald-800/40 rounded-xl p-4 flex items-start gap-3">
                  <Users className="size-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p className="text-sm font-semibold text-emerald-800 dark:text-emerald-300">Target Audience Count</p>
                    {isLoadingEstimate ? (
                      <div className="flex items-center gap-2 text-xs text-emerald-600 dark:text-emerald-400">
                        <Loader2 className="size-3 animate-spin" />
                        Counting who it goes to...
                      </div>
                    ) : sendCount === 0 ? (
                      <p className="text-xs text-red-700 dark:text-red-400">
                        {(estimate?.alreadySent ?? 0) > 0
                          ? "Everyone in this audience has already received it."
                          : "Nobody to send to: add subscribed contacts or addresses in Step 2."}
                      </p>
                    ) : (
                      <>
                        <p className="text-xs text-emerald-700 dark:text-emerald-400">
                          {isResend ? "Sends to " : "This campaign will send to "}
                          <span className="font-extrabold text-sm">{sendCount.toLocaleString()}</span>
                          {isResend ? ` contact${sendCount === 1 ? "" : "s"} who haven't had it yet.` : ` subscribed contact${sendCount === 1 ? "" : "s"}.`}
                        </p>
                        {estimate?.timing && (
                          <p className="text-xs text-emerald-700 dark:text-emerald-400 flex items-start gap-1">
                            <Clock className="size-3.5 shrink-0 mt-px" />
                            {timingSentence(estimate.timing, estimateAt)}
                          </p>
                        )}
                      </>
                    )}
                  </div>
                </div>

                {editingStatus === "scheduled" && editingScheduledAt && (
                  <div className="bg-blue-50 border border-blue-200 dark:bg-blue-950/20 dark:border-blue-800/40 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
                    <p className="text-sm text-blue-800 dark:text-blue-300">
                      Scheduled for <strong>{when(new Date(editingScheduledAt))}</strong>. It sends by itself.
                    </p>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={updateCampaignMutation.isPending}
                      onClick={() =>
                        campaignId &&
                        updateCampaignMutation.mutate(
                          { id: campaignId, data: { status: "draft" } },
                          {
                            onSuccess: () => {
                              toast.success("Schedule cancelled. It's a draft now.");
                              setEditingStatus("draft");
                              setEditingScheduledAt(null);
                            },
                          },
                        )
                      }
                    >
                      Cancel schedule
                    </Button>
                  </div>
                )}

                {/* Pre-send AWS cost estimate */}
                {!isLoadingEstimate && sendCount > 0 && (() => {
                  const recipientCount = sendCount;
                  const costUsd = recipientCount * (0.10 / 1000);
                  const lkrRate = campaignExchangeRate?.usd_to_lkr ?? 300;
                  const costLkr = costUsd * lkrRate;
                  return (
                    <div className="bg-blue-50 border border-blue-200 dark:bg-blue-950/20 dark:border-blue-800/40 rounded-xl p-4 flex items-start gap-3">
                      <DollarSign className="size-5 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                      <div className="space-y-1">
                        <p className="text-sm font-semibold text-blue-800 dark:text-blue-300">Estimated AWS SES Cost</p>
                        <p className="text-xs text-blue-700 dark:text-blue-400">
                          Sending to {recipientCount.toLocaleString()} emails will cost approximately{" "}
                          <span className="font-extrabold text-sm">${costUsd.toFixed(4)}</span>
                          {" / "}
                          <span className="font-extrabold text-sm">LKR {costLkr.toFixed(2)}</span>
                        </p>
                        <p className="text-[10px] text-blue-500 dark:text-blue-500 mt-0.5">
                          Billed by AWS SES at $0.10 per 1,000 emails · 1 USD = {lkrRate.toFixed(2)} LKR
                        </p>
                      </div>
                    </div>
                  );
                })()}

              </div>
            )}

          </div>

          {/* Footer Navigation */}
          <div className="p-6 border-t border-border bg-muted/20 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {step > 1 ? (
                <Button variant="outline" onClick={() => setStep(step - 1)} className="shadow-sm">
                  <ArrowLeft className="size-4 mr-2" />
                  Back
                </Button>
              ) : null}

              <Button
                variant="outline"
                onClick={handleSaveDraft}
                disabled={createCampaignMutation.isPending || updateCampaignMutation.isPending}
                className="shadow-sm text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700"
              >
                <FileText className="size-4 mr-2 text-slate-500" />
                {editingStatus === "sent" || editingStatus === "paused" ? "Save Changes" : "Save as Draft"}
              </Button>
            </div>

            {step < 5 ? (
              <Button onClick={handleNext} className="bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm font-semibold">
                {createCampaignMutation.isPending || updateCampaignMutation.isPending ? (
                  <>
                    <Loader2 className="size-4 animate-spin mr-2" />
                    Saving...
                  </>
                ) : (
                  <>
                    Next
                    <ChevronRight className="size-4 ml-2" />
                  </>
                )}
              </Button>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
              {(!editingStatus || editingStatus === "draft" || editingStatus === "scheduled") && (<>
              <Input
                id="schedule-at"
                type="datetime-local"
                aria-label="Send later at"
                value={scheduleAt}
                min={format(new Date(), "yyyy-MM-dd'T'HH:mm")}
                onChange={(e) => setScheduleAt(e.target.value)}
                className="w-52"
              />
              <Button
                variant="outline"
                onClick={() => campaignId && scheduleCampaignMutation.mutate({ id: campaignId, at: scheduleAt })}
                disabled={!scheduleAt || !campaignId || scheduleCampaignMutation.isPending || isLoadingEstimate || sendCount === 0}
              >
                {scheduleCampaignMutation.isPending ? <Loader2 className="size-4 animate-spin mr-2" /> : null}
                Schedule
              </Button>
              </>)}
              <Button
                onClick={() => setSendConfirmOpen(true)}
                disabled={sendCampaignMutation.isPending || resume.isPending || isLoadingEstimate || sendCount === 0}
                className="bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm font-semibold"
              >
                {sendCampaignMutation.isPending ? (
                  <>
                    <Loader2 className="size-4 animate-spin mr-2" />
                    Sending Bulk...
                  </>
                ) : (
                  <>
                    <Send className="size-4 mr-2" />
                    {isResend ? "Send to New Contacts" : "Send Now"}
                  </>
                )}
              </Button>
              </div>
            )}
          </div>
        </SheetContent>
      </Sheet>

      {/* Senders Sheet */}
      <Sheet open={sendersSheetOpen} onOpenChange={setSendersSheetOpen}>
        <SheetContent className="w-full sm:max-w-md overflow-y-auto">
          <SheetHeader className="mb-6">
            <SheetTitle className="text-xl font-bold">Manage Senders</SheetTitle>
          </SheetHeader>
          <div className="space-y-6">
            <div className="space-y-4">
              <h3 className="text-sm font-semibold">Add New Sender</h3>
              <div className="space-y-3">
                <div className="space-y-1">
                  <Label>Sender Name</Label>
                  <Input value={newSenderName} onChange={e => setNewSenderName(e.target.value)} placeholder="e.g. John Doe" />
                </div>
                <div className="space-y-1">
                  <Label>Sender Email</Label>
                  <Input value={newSenderEmail} onChange={e => setNewSenderEmail(e.target.value)} placeholder="e.g. john@example.com" />
                </div>
                <Button 
                  disabled={!newSenderName || !newSenderEmail || createSenderMutation.isPending}
                  onClick={() => createSenderMutation.mutate({ name: newSenderName, email: newSenderEmail })}
                  className="w-full bg-emerald-600 hover:bg-emerald-700 text-white"
                >
                  {createSenderMutation.isPending ? <Loader2 className="size-4 animate-spin mr-2" /> : <Plus className="size-4 mr-2" />}
                  Add Sender
                </Button>
              </div>
            </div>

            <div className="space-y-3 border-t pt-6">
              <h3 className="text-sm font-semibold">Previously Added Senders</h3>
              {senders?.length === 0 ? (
                <p className="text-sm text-muted-foreground">No senders found.</p>
              ) : (
                <div className="space-y-2">
                  {senders?.map((s) => (
                    <div key={s.id} className="flex justify-between items-center p-3 border rounded-md">
                      <div>
                        <div className="font-medium text-sm">{s.name}</div>
                        <div className="text-xs text-muted-foreground">{s.email}</div>
                      </div>
                      <Button variant="ghost" size="icon" className="text-destructive h-8 w-8 hover:bg-destructive/10 hover:text-destructive" onClick={() => api.senders.delete(s.id).then(() => { queryClient.invalidateQueries({ queryKey: ["senders-for-campaign"] }); toast.success("Sender deleted"); }).catch(() => toast.error("Failed to delete sender"))}>
                        <Trash2 className="size-4" />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </SheetContent>
      </Sheet>

      {/* Delete Confirmation Dialog */}
      <PauseDialog target={pauseTarget} onClose={() => setPauseTarget(null)} />

      <AlertDialog open={bulkDeleteOpen} onOpenChange={setBulkDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {selectedCampaigns.length} campaign{selectedCampaigns.length === 1 ? "" : "s"}?</AlertDialogTitle>
            <AlertDialogDescription>
              They and their reports (opens, clicks, bounces) are deleted for good. This can't be undone. A campaign that is
              sending has to be paused first.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={bulkDeleteMutation.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-white hover:bg-destructive/90"
              disabled={bulkDeleteMutation.isPending}
              onClick={(e) => {
                e.preventDefault(); // stay open until the server answers
                bulkDeleteMutation.mutate(selectedCampaigns);
              }}
            >
              {bulkDeleteMutation.isPending ? "Deleting…" : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={sendConfirmOpen} onOpenChange={setSendConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {isResend
                ? `Send to ${sendCount.toLocaleString()} new contact${sendCount === 1 ? "" : "s"}?`
                : `Send to ${sendCount.toLocaleString()} ${sendCount === 1 ? "person" : "people"} now?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {estimate?.timing ? timingSentence(estimate.timing, estimateAt) : "It goes out in the background."} You can pause it at any time.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Not yet</AlertDialogCancel>
            <AlertDialogAction onClick={confirmSend}>Send now</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete this campaign?</DialogTitle>
            <DialogDescription>
              <span className="font-medium text-foreground break-words">{campaigns?.find((c: any) => c.id === deletingId)?.name}</span> and
              its report (opens, clicks, bounces) are deleted for good. This can't be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setDeleteOpen(false)}>Cancel</Button>
            <Button
              variant="destructive"
              onClick={() => deletingId && deleteCampaignMutation.mutate(deletingId)}
              disabled={deleteCampaignMutation.isPending}
            >
              {deleteCampaignMutation.isPending ? (
                <>
                  <Loader2 className="size-4 animate-spin mr-2" />
                  Deleting...
                </>
              ) : (
                "Delete Campaign"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <TemplatePickerModal
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        onSelectOption={handleSelectOption}
        savedTemplates={templates || []}
        onSelectSaved={handleSelectTemplate}
      />

      <MultiTemplateTestModal
        open={multiModalOpen}
        onOpenChange={setMultiModalOpen}
        templates={templates || []}
        actionMode={multiModalMode}
        initialTestEmail={testEmail}
        initialFromEmail={fromEmail}
        initialReplyToEmail={replyToEmails.join(",")}
        onCombineApply={(combined) => {
          setSelectedTemplateId(null);
          setSelectedTemplateHtml(combined.html);
          if (campaignId) {
            updateCampaignMutation.mutate({
              id: campaignId,
              data: { templateHtml: combined.html },
            });
          }
        }}
      />

      {editorMode === "simple" && (
        <SimpleEditor
          initialName={
            selectedTemplateId
              ? templates?.find((tpl: any) => tpl.id === selectedTemplateId)?.name || name || "Campaign Email Content"
              : name || "Campaign Email Content"
          }
          initialHtml={selectedTemplateHtml}
          onSave={handleSimpleEditorSave}
          onCancel={() => {
            setEditorMode("none");
            setWizardOpen(true);
          }}
        />
      )}
    </div>
  );
}
