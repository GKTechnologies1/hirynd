import { useState, useEffect, useMemo, useRef } from "react";
import { useAuth } from "@/hooks/useAuth";
import { candidatesApi, recruitersApi, billingApi, filesApi } from "@/services/api";
import DashboardLayout from "@/components/dashboard/DashboardLayout";
import StatusBadge from "@/components/dashboard/StatusBadge";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { DataTable } from "@/components/ui/DataTable";
import { formatDate, formatDateTime, cn } from "@/lib/utils";
import { useToast } from "@/hooks/use-toast";
import { Users, Clock, FileText, Briefcase, KeyRound, ClipboardList, Plus, Trash2, User, Phone, Shield, AlertTriangle, Sparkles, Loader2, MessageSquare, History, Globe, ExternalLink, Save, ChevronDown, Eye, EyeOff, LayoutDashboard, FileCheck, Calendar as CalendarIcon, Award, UserCheck, X, Pencil, CheckCircle, Upload, Search, Ban, XCircle, MoreHorizontal, Download, SlidersHorizontal, Compass } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { DatePicker } from "@/components/ui/DatePicker";
import { format, subDays } from "date-fns";
import { motion } from "framer-motion";
import RecruiterInterviewsTab from "@/components/recruiter/RecruiterInterviewsTab";
import CandidateDiscoveryJobsSection from "@/components/recruiter/CandidateDiscoveryJobsSection";
import AdminAuditTab from "@/components/admin/AdminAuditTab";
import ChatTab from "@/components/recruiter/ChatTab";
import DocumentPreview from "@/components/dashboard/DocumentPreview";
import CustomCredentialsDialog from "@/components/dashboard/CustomCredentialsDialog";
import SuggestInput from "@/components/ui/SuggestInput";
import {
  RECOMMENDED_COUNTRIES,
  US_STATE_OPTIONS,
  getCitiesForState,
  findStateForCity,
  formatSalaryAmount,
  handleSalaryKeyDown,
} from "@/data/usLocations";
import { formatSalaryDisplay, formatEmploymentType, formatWorkMode, formatVisaDetails } from "@/lib/salaryFormatter";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

const formatToMMDDYYYY = (date: string | Date | null | undefined): string => {
  if (!date) return "—";
  if (typeof date === "string") {
    if (date.toLowerCase() === "present") return "Present";
    const clean = date.trim();
    const slashMatch = clean.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (slashMatch) {
      const m = slashMatch[1].padStart(2, '0');
      const d = slashMatch[2].padStart(2, '0');
      const y = slashMatch[3];
      return `${m}-${d}-${y}`;
    }
    const dashMatch = clean.match(/^(\d{1,2})-(\d{1,2})-(\d{4})$/);
    if (dashMatch) {
      const m = dashMatch[1].padStart(2, '0');
      const d = dashMatch[2].padStart(2, '0');
      const y = dashMatch[3];
      return `${m}-${d}-${y}`;
    }
    const isoDashMatch = clean.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (isoDashMatch) {
      const y = isoDashMatch[1];
      const m = isoDashMatch[2].padStart(2, '0');
      const d = isoDashMatch[3].padStart(2, '0');
      return `${m}-${d}-${y}`;
    }
  }

  const d = new Date(date);
  if (isNaN(d.getTime())) return typeof date === "string" ? date : "—";

  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  const year = d.getUTCFullYear();

  return `${month}-${day}-${year}`;
};

const COUNTRY_CODES = [
  { code: "+1", country: "USA/Canada" },
  { code: "+91", country: "India" },
  { code: "+44", country: "UK" },
  { code: "+61", country: "Australia" },
  { code: "+86", country: "China" },
];

const SENSITIVE_FIELDS = [
  "gmail_password",
  "linkedin_password",
  "indeed_password",
  "dice_password",
  "monster_password",
  "ziprecruiter_password",
  "linkedin_pass",
  "indeed_pass",
  "dice_pass",
  "monster_pass",
  "ziprecruiter_pass"
];

const FormField = ({ id, label, mandatory, children, error, icon: Icon, description }: any) => (
  <div id={id} className="space-y-2 group text-left">
    <div className="flex items-center gap-2 ml-1">
      {Icon && <Icon className="h-4 w-4 text-secondary/80" />}
      <Label className="text-sm font-semibold text-card-foreground/90 flex items-center">
        {label} {mandatory && <span className="text-destructive ml-1 font-bold">*</span>}
      </Label>
    </div>
    {description && <p className="text-[10px] text-muted-foreground font-medium ml-1">{description}</p>}
    <div className="relative">
      {children}
    </div>
    {error && <p className="text-[11px] font-bold text-destructive mt-1 ml-1 animate-in fade-in duration-150">{error}</p>}
  </div>
);

const PasswordField = ({ value, onChange, placeholder, error, mandatory, label, icon: Icon, id }: any) => {
  const [show, setShow] = useState(false);
  return (
    <FormField id={id} label={label} mandatory={mandatory} error={error} icon={Icon}>
      <div className="relative">
        <Input
          type={show ? "text" : "password"}
          value={value}
          onChange={e => onChange(e.target.value)}
          placeholder={placeholder}
          className={cn(
            "h-11 rounded-xl bg-white border-amber-200 pr-10",
            error && "border-destructive ring-1 ring-destructive/20"
          )}
        />
        <button
          type="button"
          onClick={() => setShow(!show)}
          className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground/60 hover:text-secondary transition-colors p-2"
        >
          {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
        </button>
      </div>
    </FormField>
  );
};

const CREDENTIAL_FIELD_LABELS: Record<string, string> = {
  email: "Email Address",
  bachelors_grad_date: "Bachelors Graduation Date",
  first_entry_us: "First Entry into the U.S.",
  masters_grad_date: "Masters Graduation Date",
  opt_start_date: "OPT Start Date",
  opt_offer_submitted: "Is OPT Offer Submitted?",
  offer_letter_url: "OPT Offer Letter",
  offer_letter_file: "OPT Offer Letter",
  full_name: "Full Name",
  personal_email: "Personal Email Address",
  phone_number: "Mobile Phone Number",
  location: "Location (City, State)",
  preferred_roles: "Preferred Job Roles",
  preferred_locations: "Preferred Location(s)",
  linkedin_id: "LinkedIn Login ID",
  linkedin_pass: "LinkedIn Password",
  indeed_id: "Indeed Login ID",
  indeed_pass: "Indeed Password",
  dice_id: "Dice Login ID",
  dice_pass: "Dice Password",
  monster_id: "Monster Login ID",
  monster_pass: "Monster Password",
  ziprecruiter_id: "ZipRecruiter Login ID",
  ziprecruiter_pass: "ZipRecruiter Password",
  other_platforms: "Other Platform accounts",

  // Recruiter/Admin Form Fields
  full_legal_name: "Full Legal Name",
  phone: "Phone Number",
  location_city_state: "Location (City, State)",
  preferred_job_roles: "Preferred Job Roles",
  linkedin_login_id: "LinkedIn Login ID",
  linkedin_password: "LinkedIn Password",
  indeed_login_id: "Indeed Login ID",
  indeed_password: "Indeed Password",
  dice_login_id: "Dice Login ID",
  dice_password: "Dice Password",
  monster_login_id: "Monster Login ID",
  monster_password: "Monster Password",
  ziprecruiter_login_id: "ZipRecruiter Login ID",
  ziprecruiter_password: "ZipRecruiter Password",
  bachelors_graduation_date: "Bachelors Graduation Date",
  masters_graduation_date: "Masters Graduation Date",
  shared_email: "Shared Email Address",
  opt_offer_letter_submitted: "Is OPT Offer Submitted?",
  opt_offer_letter_url: "OPT Offer Letter",
  gmail_password: "Gmail Password",
  current_title: "Current Title",
  years_experience: "Years of Experience",
  visa_details: "Visa Details",
  certifications: "Certifications",
  references_if_needed: "References If Needed",
  work_history_summary: "Work History Summary",
  skills_summary: "Skills Summary",
  tools_and_technologies: "Tools & Technologies",
};

const DUPLICATE_PAIRS: [string, string][] = [
  ["full_legal_name", "full_name"],
  ["phone", "phone_number"],
  ["location_city_state", "location"],
  ["preferred_job_roles", "preferred_roles"],
  ["linkedin_login_id", "linkedin_id"],
  ["linkedin_password", "linkedin_pass"],
  ["indeed_login_id", "indeed_id"],
  ["indeed_password", "indeed_pass"],
  ["dice_login_id", "dice_id"],
  ["dice_password", "dice_pass"],
  ["monster_login_id", "monster_id"],
  ["monster_password", "monster_pass"],
  ["ziprecruiter_login_id", "ziprecruiter_id"],
  ["ziprecruiter_password", "ziprecruiter_pass"],
  ["bachelors_graduation_date", "bachelors_grad_date"],
  ["masters_graduation_date", "masters_grad_date"],
  ["shared_email", "email"],
  ["opt_offer_letter_submitted", "opt_offer_submitted"],
  ["opt_offer_letter_url", "offer_letter_url"],
];

const TIME_OPTIONS = [
  "12:00 AM", "12:30 AM", "01:00 AM", "01:30 AM", "02:00 AM", "02:30 AM",
  "03:00 AM", "03:30 AM", "04:00 AM", "04:30 AM", "05:00 AM", "05:30 AM",
  "06:00 AM", "06:30 AM", "07:00 AM", "07:30 AM", "08:00 AM", "08:30 AM",
  "09:00 AM", "09:30 AM", "10:00 AM", "10:30 AM", "11:00 AM", "11:30 AM",
  "12:00 PM", "12:30 PM", "01:00 PM", "01:30 PM", "02:00 PM", "02:30 PM",
  "03:00 PM", "03:30 PM", "04:00 PM", "04:30 PM", "05:00 PM", "05:30 PM",
  "06:00 PM", "06:30 PM", "07:00 PM", "07:30 PM", "08:00 PM", "08:30 PM",
  "09:00 PM", "09:30 PM", "10:00 PM", "10:30 PM", "11:00 PM", "11:30 PM",
];

const parseTimeString = (timeStr: string): { hours: number; minutes: number } => {
  const match = (timeStr || "").trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i);
  if (!match) return { hours: 0, minutes: 0 };
  let hours = parseInt(match[1], 10);
  const minutes = parseInt(match[2], 10);
  const meridiem = match[3]?.toUpperCase();

  if (meridiem === "PM" && hours < 12) {
    hours += 12;
  } else if (meridiem === "AM" && hours === 12) {
    hours = 0;
  }
  return { hours, minutes };
};

const parseDateParts = (dateStr: string): { year: number; month: number; day: number } | null => {
  if (!dateStr) return null;
  const parts = dateStr.trim().split(/[-\/]/).map(p => parseInt(p, 10));
  if (parts.length !== 3 || parts.some(isNaN)) return null;

  if (parts[0] > 1000) {
    // yyyy-MM-dd
    return { year: parts[0], month: parts[1], day: parts[2] };
  } else {
    // MM-dd-yyyy or MM/dd/yyyy
    return { year: parts[2], month: parts[0], day: parts[1] };
  }
};

const isAppInDateTimeRange = (
  app: any,
  fromDateStr: string,
  toDateStr: string,
  fromTimeStr: string,
  toTimeStr: string
): boolean => {
  const rawDateStr = app.created_at || app.log_date;
  if (!rawDateStr) return false;

  const appDate = new Date(rawDateStr);
  if (isNaN(appDate.getTime())) return false;

  const hasTime = typeof rawDateStr === "string" && (rawDateStr.includes("T") || rawDateStr.includes(":") || rawDateStr.includes(" "));

  const { hours: fH, minutes: fM } = parseTimeString(fromTimeStr || "07:00 PM");
  const { hours: tH, minutes: tM } = parseTimeString(toTimeStr || "03:00 AM");
  const fromMinutes = fH * 60 + fM;
  const toMinutes = tH * 60 + tM;

  const isOvernight = fromMinutes > toMinutes;

  const appHour = appDate.getHours();
  const appMinute = appDate.getMinutes();
  const appTotalMinutes = appHour * 60 + appMinute;

  // Time window verification (when time is present in record)
  if (hasTime) {
    let matchesTime = false;
    if (isOvernight) {
      matchesTime = appTotalMinutes >= fromMinutes || appTotalMinutes <= toMinutes;
    } else {
      matchesTime = appTotalMinutes >= fromMinutes && appTotalMinutes <= toMinutes;
    }
    if (!matchesTime) return false;
  }

  // Effective shift date calculation
  // In overnight shift, early morning logs (<= toMinutes) belong to the previous day's shift
  let shiftDate = new Date(appDate.getFullYear(), appDate.getMonth(), appDate.getDate());
  if (isOvernight && hasTime && appTotalMinutes <= toMinutes) {
    shiftDate.setDate(shiftDate.getDate() - 1);
  }

  if (fromDateStr) {
    const f = parseDateParts(fromDateStr);
    if (f) {
      const fromD = new Date(f.year, f.month - 1, f.day);
      if (shiftDate < fromD) return false;
    }
  }

  if (toDateStr) {
    const t = parseDateParts(toDateStr);
    if (t) {
      const toD = new Date(t.year, t.month - 1, t.day);
      if (shiftDate > toD) return false;
    }
  }

  return true;
};

const JobDescriptionCell = ({
  company,
  role,
  description,
  job,
  onReadMore
}: {
  company: string;
  role: string;
  description?: string;
  job?: any;
  onReadMore: (jobOrCompany: any, role?: string, desc?: string) => void;
}) => {
  if (!description) return <span className="text-muted-foreground">—</span>;

  const isLengthy = description.length > 100;
  if (!isLengthy) {
    return <span className="text-xs whitespace-pre-wrap">{description}</span>;
  }

  const preview = description.slice(0, 100) + "...";
  return (
    <div className="text-xs">
      <span>{preview}</span>
      <button
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onReadMore(job || { company_name: company, role_title: role, job_description: description });
        }}
        className="text-primary hover:underline font-semibold ml-1 cursor-pointer"
      >
        Read More
      </button>
    </div>
  );
};


const navItems = [
  { label: "My Candidates", path: "/recruiter-dashboard", icon: <Users className="h-4 w-4" /> },
  { label: "Assigned To", path: "/recruiter-dashboard/assigned-to", icon: <UserCheck className="h-4 w-4" /> },
  { label: "Daily Log", path: "/recruiter-dashboard/daily-log", icon: <ClipboardList className="h-4 w-4" /> },
  { label: "My Profile", path: "/recruiter-dashboard/profile", icon: <User className="h-4 w-4" /> },
];

interface RecruiterCandidateDetailProps {
  candidateId: string;
}

const JOB_STATUSES = ["Applied", "Screening", "Screening Scheduled", "Interview", "Interview Scheduled", "Offer", "Rejected", "No Response"];

const RecruiterCandidateDetail = ({ candidateId }: RecruiterCandidateDetailProps) => {
  const { user } = useAuth();
  const { toast } = useToast();
  const [candidate, setCandidate] = useState<any>(null);
  const [intake, setIntake] = useState<any>(null);
  const [roles, setRoles] = useState<any[]>([]);
  const [credentials, setCredentials] = useState<any[]>([]);
  const [dailyLogs, setDailyLogs] = useState<any[]>([]);
  const [jobPostings, setJobPostings] = useState<any[]>([]);
  const [subscription, setSubscription] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState(() => {
    return sessionStorage.getItem(`recruiter_candidate_active_tab_${candidateId}`) || "overview";
  });

  useEffect(() => {
    const stored = sessionStorage.getItem(`recruiter_candidate_active_tab_${candidateId}`) || "overview";
    setActiveTab(stored);
  }, [candidateId]);

  const handleTabChange = (val: string) => {
    setActiveTab(val);
    sessionStorage.setItem(`recruiter_candidate_active_tab_${candidateId}`, val);
  };

  const [activeJobDesc, setActiveJobDesc] = useState<{
    company: string;
    role: string;
    description: string;
    employment_type?: string;
    experience_required?: string;
    work_mode?: string;
    location?: string;
    salary?: string;
    visa_eligibility?: string;
  } | null>(null);

  const [appSearchRole, setAppSearchRole] = useState("");
  const [appSearchCompany, setAppSearchCompany] = useState("");
  const [appFromDate, setAppFromDate] = useState("");
  const [appToDate, setAppToDate] = useState("");
  const [appActionFilter, setAppActionFilter] = useState("all");

  const filteredJobPostings = useMemo(() => {
    return jobPostings.filter(j => {
      const matchRole = !appSearchRole || j.role_title?.toLowerCase().includes(appSearchRole.toLowerCase());
      const matchCompany = !appSearchCompany || j.company_name?.toLowerCase().includes(appSearchCompany.toLowerCase());

      let matchDate = true;
      const logDateStr = j.log_date || j.created_at;
      if (logDateStr) {
        // Construct date at local midnight to avoid timezone shift
        const cleanDate = logDateStr.split("T")[0];
        const [y, m, d] = cleanDate.split("-").map((s: string) => parseInt(s, 10));
        const itemDate = new Date(y, m - 1, d);
        itemDate.setHours(0, 0, 0, 0);

        if (appFromDate) {
          const fParts = appFromDate.split(/[-\/]/);
          if (fParts.length === 3) {
            const fd = fParts[0].length === 4
              ? new Date(parseInt(fParts[0], 10), parseInt(fParts[1], 10) - 1, parseInt(fParts[2], 10))
              : new Date(parseInt(fParts[2], 10), parseInt(fParts[0], 10) - 1, parseInt(fParts[1], 10));
            fd.setHours(0, 0, 0, 0);
            if (itemDate < fd) matchDate = false;
          }
        }

        if (appToDate) {
          const tParts = appToDate.split(/[-\/]/);
          if (tParts.length === 3) {
            const td = tParts[0].length === 4
              ? new Date(parseInt(tParts[0], 10), parseInt(tParts[1], 10) - 1, parseInt(tParts[2], 10))
              : new Date(parseInt(tParts[2], 10), parseInt(tParts[0], 10) - 1, parseInt(tParts[1], 10));
            td.setHours(23, 59, 59, 999);
            if (itemDate > td) matchDate = false;
          }
        }
      } else {
        if (appFromDate || appToDate) matchDate = false;
      }

      const currentStatus = j.candidate_response_status || j.status || j.application_status;
      const matchAction = appActionFilter === "all" || currentStatus?.toLowerCase() === appActionFilter.toLowerCase();

      return matchRole && matchCompany && matchDate && matchAction;
    });
  }, [jobPostings, appSearchRole, appSearchCompany, appFromDate, appToDate, appActionFilter]);

  const handleOpenDescription = (jobOrCompany: any, role?: string, description?: string) => {
    if (typeof jobOrCompany === "string") {
      setActiveJobDesc({
        company: jobOrCompany,
        role: role || "",
        description: description || "",
        salary: "Not Disclosed",
      });
    } else {
      const j = jobOrCompany;
      const locationParts = [j.city, j.state, j.country || "United States"].filter(Boolean).join(", ");
      setActiveJobDesc({
        company: j.company_name || "",
        role: j.role_title || "",
        description: j.job_description || "",
        employment_type: j.employment_type || "Full-Time",
        experience_required: j.experience_required || "0–2 Years",
        work_mode: j.work_mode || "Onsite",
        location: locationParts || j.location || "United States",
        salary: formatSalaryDisplay(j.salary),
        visa_eligibility: j.visa_eligibility || "All Work Authorization",
      });
    }
  };

  // Credential form
  const [isEditingCreds, setIsEditingCreds] = useState(false);
  const isEditingCredsRef = useRef(isEditingCreds);
  useEffect(() => {
    isEditingCredsRef.current = isEditingCreds;
  }, [isEditingCreds]);

  const [credForm, setCredForm] = useState<Record<string, any>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [savingCred, setSavingCred] = useState(false);
  const [showCredPasswords, setShowCredPasswords] = useState<Record<string, boolean>>({});

  const toggleCredPw = (k: string) => setShowCredPasswords(p => ({ ...p, [k]: !p[k] }));
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Daily log form
  const [logCount, setLogCount] = useState("");
  const [logNotes, setLogNotes] = useState("");
  const [jobLinks, setJobLinks] = useState<Array<{
    company_name: string;
    role_title: string;
    job_url: string;
    job_description: string;
    resume_used: string;
    status: string;
    employment_type?: string;
    experience_required?: string;
    work_mode?: string;
    city?: string;
    state?: string;
    country?: string;
    salary?: string;
    visa_eligibility?: string;
  }>>([]);
  const [jobLinkErrors, setJobLinkErrors] = useState<Record<number, Record<string, string>>>({});
  const [savingLog, setSavingLog] = useState(false);
  const [fetchingJob, setFetchingJob] = useState<Record<number, boolean>>({});

  // Discovery Jobs Section State & Refs
  const [showDiscoveryJobs, setShowDiscoveryJobs] = useState(false);
  const discoveryJobsRef = useRef<HTMLDivElement>(null);
  const submitJobAppCardRef = useRef<HTMLDivElement>(null);
  const submissionPipelineRef = useRef<HTMLDivElement>(null);

  const handleJobMovedToPipeline = (createdEntries?: any) => {
    if (createdEntries) {
      const list = Array.isArray(createdEntries) ? createdEntries : [createdEntries];
      setJobPostings(prev => {
        const prevIds = new Set(prev.map(p => p.id));
        const fresh = list.filter(item => !prevIds.has(item.id));
        return [...fresh, ...prev];
      });
    }
    fetchAll(false);
    setTimeout(() => {
      submissionPipelineRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 150);
  };

  // Edit & Delete Job Application States
  const [editJobDialogOpen, setEditJobDialogOpen] = useState(false);
  const [editingJob, setEditingJob] = useState<any | null>(null);
  const [deleteJobTarget, setDeleteJobTarget] = useState<any | null>(null);
  const [savingEditJob, setSavingEditJob] = useState(false);
  const [editJobForm, setEditJobForm] = useState({
    role_title: "",
    company_name: "",
    employment_type: "Full-Time",
    experience_required: "2–5 Years",
    work_mode: "Remote",
    city: "",
    state: "",
    country: "United States",
    salary: "$120,000 / yr",
    visa_eligibility: "H1B",
    job_description: "",
    job_url: "",
    resume_used: "",
    status: "applied",
  });

  // Download Applications State
  const [downloadDialogOpen, setDownloadDialogOpen] = useState(false);
  const [downloadFromDate, setDownloadFromDate] = useState(() => format(new Date(), "MM-dd-yyyy"));
  const [downloadToDate, setDownloadToDate] = useState(() => format(new Date(), "MM-dd-yyyy"));
  const [downloadFromTime, setDownloadFromTime] = useState("07:00 PM");
  const [downloadToTime, setDownloadToTime] = useState("03:00 AM");
  const [downloadStatusFilter, setDownloadStatusFilter] = useState("all");
  const [isDownloadingPdf, setIsDownloadingPdf] = useState(false);

  // Job Application "Always Show" Defaults State (Default is blank)
  const [optionsPopoverOpen, setOptionsPopoverOpen] = useState(false);
  const [alwaysShowDefaults, setAlwaysShowDefaults] = useState<{
    company_name: string;
    role_title: string;
    job_description: string;
    job_url: string;
    resume_used: string;
    status: string;
    employment_type: string;
    experience_required: string;
    work_mode: string;
    city: string;
    state: string;
    country: string;
    salary: string;
    visa_eligibility: string;
  }>(() => {
    const blank = {
      company_name: "",
      role_title: "",
      job_description: "",
      job_url: "",
      resume_used: "",
      status: "",
      employment_type: "",
      experience_required: "",
      work_mode: "",
      city: "",
      state: "",
      country: "",
      salary: "",
      visa_eligibility: "",
    };
    try {
      const saved = localStorage.getItem("recruiter_always_show_defaults");
      if (saved) {
        return { ...blank, ...JSON.parse(saved) };
      }
    } catch { }
    return blank;
  });

  const updateAlwaysShowDefault = (field: string, value: string) => {
    setAlwaysShowDefaults(prev => {
      const updated = { ...prev, [field]: value };
      if (field === "work_mode" && value === "Remote") {
        updated.city = "";
        updated.state = "";
      }
      localStorage.setItem("recruiter_always_show_defaults", JSON.stringify(updated));
      return updated;
    });
  };

  const handleClearAlwaysShowDefaults = () => {
    const blank = {
      company_name: "",
      role_title: "",
      job_description: "",
      job_url: "",
      resume_used: "",
      status: "",
      employment_type: "",
      experience_required: "",
      work_mode: "",
      city: "",
      state: "",
      country: "",
      salary: "",
      visa_eligibility: "",
    };
    setAlwaysShowDefaults(blank);
    localStorage.setItem("recruiter_always_show_defaults", JSON.stringify(blank));
    toast({ title: "Always Show fields reset to blank" });
  };

  const hasActiveDefaults = useMemo(() => {
    return Object.values(alwaysShowDefaults).some(val => typeof val === "string" && val.trim() !== "");
  }, [alwaysShowDefaults]);

  const activeDefaultsCount = useMemo(() => {
    return Object.values(alwaysShowDefaults).filter(val => typeof val === "string" && val.trim() !== "").length;
  }, [alwaysShowDefaults]);

  const [recNewRoleTitle, setRecNewRoleTitle] = useState("");
  const [recNewRoleDesc, setRecNewRoleDesc] = useState("");
  const [addingRecRole, setAddingRecRole] = useState(false);
  const [recEditingRole, setRecEditingRole] = useState<any>(null);
  const [recEditRoleTitle, setRecEditRoleTitle] = useState("");
  const [recEditRoleDesc, setRecEditRoleDesc] = useState("");
  const [savingRecEditRole, setSavingRecEditRole] = useState(false);
  const [desiredExpInput, setDesiredExpInput] = useState<string>("");
  const [savingDesiredExp, setSavingDesiredExp] = useState(false);

  const handleRecAddRole = async () => {
    const title = recNewRoleTitle.trim();
    if (!title) return;
    if (roles.some((r: any) => (r.role_title || "").toLowerCase().trim() === title.toLowerCase())) {
      toast({ title: "Duplicate Role", description: "This role already exists for this candidate.", variant: "destructive" });
      return;
    }
    setAddingRecRole(true);
    try {
      await candidatesApi.addRole(candidateId, { role_title: title, description: recNewRoleDesc.trim(), candidate_confirmed: true });
      setRecNewRoleTitle("");
      setRecNewRoleDesc("");
      toast({ title: "Target role added & activated" });
      fetchAll(false);
    } catch (err: any) {
      toast({ title: "Error", description: err.response?.data?.error || err.message, variant: "destructive" });
    } finally {
      setAddingRecRole(false);
    }
  };

  const handleRecSaveEditRole = async () => {
    if (!recEditingRole || !recEditRoleTitle.trim()) return;
    setSavingRecEditRole(true);
    try {
      await candidatesApi.updateRole(candidateId, recEditingRole.id, {
        role_title: recEditRoleTitle.trim(),
        description: recEditRoleDesc.trim(),
      });
      toast({ title: "Role updated" });
      setRecEditingRole(null);
      fetchAll(false);
    } catch (err: any) {
      toast({ title: "Error", description: err.response?.data?.error || err.message, variant: "destructive" });
    } finally {
      setSavingRecEditRole(false);
    }
  };

  const handleRecToggleRoleActive = async (role: any) => {
    try {
      const nextVal = !role.candidate_confirmed;
      await candidatesApi.updateRole(candidateId, role.id, { candidate_confirmed: nextVal });
      toast({ title: nextVal ? "Role activated" : "Role paused" });
      fetchAll(false);
    } catch (err: any) {
      toast({ title: "Error", description: err.response?.data?.error || err.message, variant: "destructive" });
    }
  };

  const handleRecDeleteRole = async (roleId: string) => {
    if (!confirm("Are you sure you want to remove this target role?")) return;
    try {
      await candidatesApi.deleteRole(candidateId, roleId);
      toast({ title: "Target role removed" });
      fetchAll(false);
    } catch (err: any) {
      toast({ title: "Error", description: err.response?.data?.error || err.message, variant: "destructive" });
    }
  };

  const handleRecSaveDesiredExp = async () => {
    setSavingDesiredExp(true);
    try {
      const val = desiredExpInput.trim() === "" ? null : Number(desiredExpInput.trim());
      await candidatesApi.update(candidateId, { desired_years_of_experience: val });
      toast({ title: "Desired years of experience updated" });
      fetchAll(false);
    } catch (err: any) {
      toast({ title: "Error", description: err.response?.data?.error || err.message, variant: "destructive" });
    } finally {
      setSavingDesiredExp(false);
    }
  };

  const fetchAll = async (showLoading = true, isPolling = false) => {
    if (!user) return;
    if (showLoading) setLoading(true);
    const backgroundConfig = isPolling ? { headers: { 'X-Background-Request': 'true' } } : undefined;
    try {
      const { data: cand } = await candidatesApi.detail(candidateId, backgroundConfig);
      setCandidate(cand);
      if (!isPolling && cand) {
        setDesiredExpInput(cand.desired_years_of_experience !== null && cand.desired_years_of_experience !== undefined ? String(cand.desired_years_of_experience) : "");
      }

      if (cand) {
        const [intakeRes, roleRes, credRes, logsRes, jobsRes, subRes] = await Promise.all([
          candidatesApi.getIntake(candidateId, backgroundConfig).catch(() => ({ data: null })),
          candidatesApi.getRoles(candidateId, backgroundConfig).catch(() => ({ data: [] })),
          candidatesApi.getCredentials(candidateId, backgroundConfig).catch(() => ({ data: [] })),
          recruitersApi.getDailyLogs(candidateId, backgroundConfig).catch(() => ({ data: [] })),
          recruitersApi.getJobApplications(candidateId, backgroundConfig).catch(() => ({ data: [] })),
          billingApi.subscription(candidateId, backgroundConfig).catch(() => ({ data: null })),
        ]);
        setIntake(intakeRes.data || null);
        setRoles(roleRes.data || []);
        const creds = credRes.data || [];
        setCredentials(creds);

        if (!isEditingCredsRef.current) {
          if (creds && creds.length > 0 && creds[0].data) {
            const data = creds[0].data;
            let country_code = "+1";
            let phone = data.phone_number || "";
            if (phone.startsWith("+")) {
              const parts = phone.split(" ");
              if (parts.length > 1) {
                country_code = parts[0];
                phone = parts.slice(1).join(" ");
              }
            }
            setCredForm({
              ...data,
              country_code,
              phone_number: phone,
              offer_letter_file: data.offer_letter_url || null,
            });
          } else {
            let country_code = "+1";
            let phone = cand?.profile?.phone || "";
            if (phone.startsWith("+")) {
              const parts = phone.split(" ");
              if (parts.length > 1) {
                country_code = parts[0];
                phone = parts.slice(1).join(" ");
              }
            }
            setCredForm({
              email: cand?.email || cand?.profile?.email || "",
              bachelors_grad_date: cand?.bachelors_graduation_date || "",
              first_entry_us: cand?.first_entry_us || "",
              masters_grad_date: cand?.masters_graduation_date || "",
              opt_start_date: cand?.opt_start_date || "",
              opt_offer_submitted: "no",
              offer_letter_file: null,
              preferred_roles: cand?.preferred_roles || "",
              preferred_locations: cand?.preferred_locations || "",
              full_name: cand?.full_name || cand?.profile?.full_name || "",
              personal_email: cand?.personal_email || "",
              country_code: country_code,
              phone_number: phone,
              location: cand?.current_location || "",
              linkedin_id: cand?.linkedin_url || cand?.profile?.linkedin_profile || "",
              linkedin_pass: "",
              indeed_id: "",
              indeed_pass: "",
              dice_id: "",
              dice_pass: "",
              monster_id: "",
              monster_pass: "",
              ziprecruiter_id: "",
              ziprecruiter_pass: "",
              other_platforms: "",
              custom_platforms: [],
            });
          }
        }

        const logs = logsRes.data || [];
        setDailyLogs(logs);
        setJobPostings(jobsRes.data || []);
        setSubscription(subRes?.data?.id ? subRes.data : null);
      }
    } catch { }
    if (showLoading) setLoading(false);
  };

  const resumes = useMemo(() => {
    if (!credentials.length || !credentials[0].data) return [];
    const data = credentials[0].data;
    const list = [];
    if (data.primary_resume) list.push({ label: "Primary Resume", url: data.primary_resume });
    if (data.alternate_resume_versions && Array.isArray(data.alternate_resume_versions)) {
      data.alternate_resume_versions.forEach((url: string, i: number) => {
        list.push({ label: `Resume Version ${i + 1}`, url });
      });
    }
    return list;
  }, [credentials]);

  const primaryResumeUrl = useMemo(() => {
    if (resumes && resumes.length > 0 && resumes[0].url) {
      return resumes[0].url;
    }
    if (credentials?.[0]?.data?.primary_resume) {
      return credentials[0].data.primary_resume;
    }
    if (candidate?.profile?.resume_url) {
      return candidate.profile.resume_url;
    }
    if (candidate?.resume_url) {
      return candidate.resume_url;
    }
    return "";
  }, [resumes, credentials, candidate]);

  const candLocation = useMemo(() => {
    const loc = (
      credForm?.location ||
      candidate?.current_location ||
      candidate?.location ||
      candidate?.profile?.location ||
      candidate?.preferred_locations ||
      ""
    ).trim();

    if (!loc) return null;

    const parts = loc.split(",").map((s: string) => s.trim());
    if (parts.length >= 2) {
      return {
        city: parts[0],
        state: parts[1],
        raw: loc,
      };
    }
    return {
      city: loc,
      state: "",
      raw: loc,
    };
  }, [credForm?.location, candidate]);

  useEffect(() => {
    setCandidate(null);
    fetchAll(true, false);

    // 45s background interval
    const interval = setInterval(() => {
      fetchAll(false, true);
    }, 45000);

    const onFocus = () => {
      fetchAll(false, true);
    };
    window.addEventListener('focus', onFocus);

    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', onFocus);
    };
  }, [candidateId, user]);

  const handleCredChange = (field: string, value: any) => {
    setCredForm(prev => ({ ...prev, [field]: value }));
  };

  const handleSaveCredential = async () => {
    // Validation
    const required = [
      "email", "bachelors_grad_date", "first_entry_us", "masters_grad_date",
      "opt_start_date", "opt_offer_submitted", "preferred_roles",
      "preferred_locations", "full_name", "personal_email", "phone_number",
      "location", "linkedin_id", "linkedin_pass"
    ];
    for (const f of required) {
      if (!credForm[f] && f !== "offer_letter_file") {
        toast({
          title: "Validation Error",
          description: `${f.replace(/_/g, " ").replace(/\b\w/g, l => l.toUpperCase())} is required.`,
          variant: "destructive"
        });
        return;
      }
    }

    if (credForm.opt_offer_submitted === "yes" && !credForm.offer_letter_file) {
      toast({
        title: "Validation Error",
        description: "Offer letter is required.",
        variant: "destructive"
      });
      return;
    }

    // Email validation
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (credForm.email && !emailRegex.test(credForm.email)) {
      toast({ title: "Validation Error", description: "Invalid email address format.", variant: "destructive" });
      return;
    }
    if (credForm.personal_email && !emailRegex.test(credForm.personal_email)) {
      toast({ title: "Validation Error", description: "Invalid personal email address format.", variant: "destructive" });
      return;
    }

    // Password validation (min 8)
    const passFields = ["linkedin_pass", "indeed_pass", "dice_pass", "monster_pass", "ziprecruiter_pass"];
    for (const field of passFields) {
      if (credForm[field] && credForm[field].toString().length < 8) {
        toast({ title: "Validation Error", description: `${field.replace(/_/g, " ").replace(/\b\w/g, l => l.toUpperCase())} must be at least 8 characters.`, variant: "destructive" });
        return;
      }
    }

    // Phone validation
    if (credForm.phone_number && !/^\d+$/.test(credForm.phone_number)) {
      toast({ title: "Validation Error", description: "Phone number must be numeric.", variant: "destructive" });
      return;
    }

    setSavingCred(true);
    try {
      // Step 1: Upload file if selected
      let offerLetterUrl = typeof credForm.offer_letter_file === "string" ? credForm.offer_letter_file : "";
      if (credForm.opt_offer_submitted === "yes" && credForm.offer_letter_file instanceof File) {
        const res = await filesApi.upload(credForm.offer_letter_file, "offer_letter");
        offerLetterUrl = res.data.url;
      }

      // Step 2: Build payload
      const payload = {
        email: credForm.email,
        bachelors_grad_date: credForm.bachelors_grad_date,
        first_entry_us: credForm.first_entry_us,
        masters_grad_date: credForm.masters_grad_date,
        opt_start_date: credForm.opt_start_date,
        opt_offer_submitted: credForm.opt_offer_submitted,
        offer_letter_url: credForm.opt_offer_submitted === "yes" ? (offerLetterUrl || undefined) : undefined,
        full_name: credForm.full_name,
        personal_email: credForm.personal_email,
        phone_number: `${credForm.country_code} ${credForm.phone_number}`.trim(),
        location: credForm.location,
        preferred_roles: credForm.preferred_roles,
        preferred_locations: credForm.preferred_locations,
        linkedin_id: credForm.linkedin_id,
        linkedin_pass: credForm.linkedin_pass,
        indeed_id: credForm.indeed_id,
        indeed_pass: credForm.indeed_pass,
        dice_id: credForm.dice_id,
        dice_pass: credForm.dice_pass,
        monster_id: credForm.monster_id,
        monster_pass: credForm.monster_pass,
        ziprecruiter_id: credForm.ziprecruiter_id,
        ziprecruiter_pass: credForm.ziprecruiter_pass,
        other_platforms: credForm.other_platforms,
        custom_platforms: credForm.custom_platforms || [],
        submitted_timestamp: new Date().toLocaleString(),
      };

      await candidatesApi.upsertCredential(candidateId, payload);
      toast({ title: "Credentials saved by Recruiter" });
      isEditingCredsRef.current = false;
      setIsEditingCreds(false);
      fetchAll();
    } catch (err: any) {
      toast({ title: "Error", description: err.response?.data?.error || err.message, variant: "destructive" });
    }
    setSavingCred(false);
  };

  const handleUpdateJobStatus = async (jobId: string, status: string) => {
    try {
      const normalizedStatus = status.toLowerCase().replace(/ /g, "_");
      await recruitersApi.updateJobStatus(jobId, normalizedStatus);
      toast({ title: "Application status updated" });
      fetchAll();
    } catch (err: any) {
      toast({ title: "Update failed", variant: "destructive" });
    }
  };

  const handleUpdateJobField = async (jobId: string, field: string, value: any) => {
    try {
      setJobPostings(prev => prev.map(j => j.id === jobId ? { ...j, [field]: value } : j));
      await recruitersApi.updateJobField(jobId, { [field]: value });
      toast({ title: "Job detail updated" });
    } catch (err: any) {
      toast({ title: "Update failed", variant: "destructive" });
      fetchAll(false);
    }
  };

  const handleOpenEditJob = (job: any) => {
    setEditingJob(job);
    setEditJobForm({
      role_title: job.role_title || job.title || "",
      company_name: job.company_name || job.company || "",
      employment_type: job.employment_type || "Full-Time",
      experience_required: job.experience_required || "2–5 Years",
      work_mode: job.work_mode || "Remote",
      city: job.city || "",
      state: job.state || "",
      country: job.country || "United States",
      salary: job.salary || "Not Disclosed",
      visa_eligibility: job.visa_eligibility || "H1B",
      job_description: job.job_description || job.description || "",
      job_url: job.job_url || "",
      resume_used: job.resume_used || "",
      status: (job.application_status || job.status || "applied").toLowerCase().replace(/ /g, "_"),
    });
    setEditJobDialogOpen(true);
  };

  const handleSaveEditJob = async () => {
    if (!editJobForm.role_title || !editJobForm.company_name) {
      toast({ title: "Role Title and Company Name are required", variant: "destructive" });
      return;
    }
    const sal = (editJobForm.salary || "").trim();
    if (sal && sal.toLowerCase() !== "not disclosed" && sal !== "$") {
      if (!/\d/.test(sal)) {
        toast({ title: "Invalid Salary", description: "Please enter a valid salary amount (e.g. $100,000).", variant: "destructive" });
        return;
      }
    }
    if (!editingJob?.id) return;
    const jobId = editingJob.id;
    const finalSalary = (!sal || sal === "$" || sal.toLowerCase() === "not disclosed") ? "Not Disclosed" : sal;
    const updatedPayload = {
      ...editJobForm,
      salary: finalSalary,
      status: editJobForm.status,
      application_status: editJobForm.status,
      candidate_response_status: editJobForm.status,
    };

    // Optimistic UI update
    setJobPostings(prev => prev.map(j => j.id === jobId ? { ...j, ...updatedPayload } : j));
    setEditJobDialogOpen(false);
    setSavingEditJob(true);

    try {
      await recruitersApi.updateJobField(jobId, updatedPayload);
      toast({ title: "Application updated successfully" });
      fetchAll(false, true);
    } catch (e: any) {
      toast({ title: "Save failed", description: e.response?.data?.error || e.message, variant: "destructive" });
      fetchAll(false);
    } finally {
      setSavingEditJob(false);
    }
  };

  const handleMarkExpired = async (job: any) => {
    if (!job?.id) return;
    const jobId = job.id;
    // Optimistic UI update
    setJobPostings(prev => prev.map(j => j.id === jobId ? { ...j, status: "expired", application_status: "expired" } : j));
    toast({
      title: "Application Marked Expired",
      description: `Marked "${job.role_title || job.title || "Job"}" as expired.`,
    });

    try {
      await recruitersApi.updateJobStatus(jobId, "expired");
      fetchAll(false, true);
    } catch (e: any) {
      toast({ title: "Expiration failed", description: e.response?.data?.error || e.message, variant: "destructive" });
      fetchAll(false);
    }
  };

  const handleRejectJob = async (job: any) => {
    if (!job?.id) return;
    const jobId = job.id;
    // Optimistic UI update
    setJobPostings(prev => prev.map(j => j.id === jobId ? { ...j, status: "rejected", application_status: "rejected" } : j));
    toast({
      title: "Application Rejected",
      description: `Marked "${job.role_title || job.title || "Job"}" as rejected.`,
    });

    try {
      await recruitersApi.updateJobStatus(jobId, "rejected");
      fetchAll(false, true);
    } catch (e: any) {
      toast({ title: "Rejection failed", description: e.response?.data?.error || e.message, variant: "destructive" });
      fetchAll(false);
    }
  };

  const handleConfirmDeleteJob = async () => {
    if (!deleteJobTarget?.id) return;
    const targetId = deleteJobTarget.id;
    const targetTitle = deleteJobTarget.role_title || deleteJobTarget.title || "Job";

    // Optimistic UI update
    setJobPostings(prev => prev.filter(j => j.id !== targetId));
    setDeleteJobTarget(null);
    toast({ title: "Application Deleted", description: `Deleted "${targetTitle}".` });

    try {
      await recruitersApi.deleteJobAlert(targetId);
      fetchAll(false, true);
    } catch (e: any) {
      toast({ title: "Delete failed", description: e.response?.data?.error || e.message, variant: "destructive" });
      fetchAll(false);
    }
  };

  const applicationsToDownload = useMemo(() => {
    return jobPostings.filter(j => {
      // Status filter
      if (downloadStatusFilter !== "all") {
        const currentStatus = (j.candidate_response_status || j.status || j.application_status || "").toLowerCase().replace(/ /g, "_");
        if (currentStatus !== downloadStatusFilter.toLowerCase().replace(/ /g, "_")) {
          return false;
        }
      }

      // Date and Time filter
      return isAppInDateTimeRange(
        j,
        downloadFromDate,
        downloadToDate,
        downloadFromTime,
        downloadToTime
      );
    });
  }, [jobPostings, downloadFromDate, downloadToDate, downloadFromTime, downloadToTime, downloadStatusFilter]);

  const handleDownloadPdf = async () => {
    if (applicationsToDownload.length === 0) {
      toast({
        title: "No applications found",
        description: "There are no applications matching the selected date and time range.",
        variant: "destructive",
      });
      return;
    }

    setIsDownloadingPdf(true);
    try {
      // 1. Ensure jsPDF is loaded via CDN if not already on window
      if (!(window as any).jspdf?.jsPDF) {
        await new Promise<void>((resolve, reject) => {
          const script = document.createElement("script");
          script.src = "https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js";
          script.onload = () => resolve();
          script.onerror = () => reject(new Error("Failed to load PDF library"));
          document.head.appendChild(script);
        });
      }

      const { jsPDF } = (window as any).jspdf;
      const doc = new jsPDF({
        orientation: "portrait",
        unit: "pt",
        format: "a4", // 595 x 842 pt
      });

      const candidateName = candidate?.full_name || candidate?.profile?.full_name || "Candidate";
      const displayId = candidate?.display_id || (candidateId ? `HYRCDT${candidateId.slice(-6).toUpperCase()}` : "");
      const visaStatus = candidate?.profile?.visa_status || candidate?.visa_status || "N/A";
      const email = candidate?.email || candidate?.profile?.email || "—";
      const phone = candidate?.profile?.phone || candidate?.phone || "—";

      let y = 40;

      // Top Banner Header
      doc.setFillColor(30, 58, 138); // Deep Navy
      doc.rect(40, y, 515, 34, "F");
      doc.setFont("helvetica", "bold");
      doc.setFontSize(12);
      doc.setTextColor(255, 255, 255);
      doc.text("HYRIND — CANDIDATE APPLICATIONS REPORT", 52, y + 21);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8);
      doc.setTextColor(219, 234, 254);
      doc.text(`Generated: ${new Date().toLocaleString()}`, 545, y + 21, { align: "right" });
      y += 44;

      // Candidate Information & Parameters Box
      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(226, 232, 240);
      doc.roundedRect(40, y, 515, 68, 4, 4, "FD");

      // Row 1: Candidate Name (Col 1) & Candidate ID (Col 2)
      doc.setFont("helvetica", "bold");
      doc.setFontSize(8.5);
      doc.setTextColor(15, 23, 42);
      doc.text(`Candidate: ${candidateName}`, 52, y + 16);
      doc.text(`Candidate ID: ${displayId}`, 320, y + 16);

      // Row 2: Visa Status (Col 1) & Total Applications (Col 2)
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8);
      doc.setTextColor(71, 85, 105);
      doc.text(`Visa Status: ${visaStatus}`, 52, y + 31);
      doc.setFont("helvetica", "bold");
      doc.setTextColor(15, 23, 42);
      doc.text(`Total Applications: ${applicationsToDownload.length}`, 320, y + 31);

      // Row 3: Date Range (Col 1) & Shift Hours (Col 2)
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8);
      doc.setTextColor(71, 85, 105);
      const dateRangeLabel = downloadFromDate ? `${downloadFromDate} to ${downloadToDate}` : "All Recorded Dates";
      doc.text(`Date Range: ${dateRangeLabel}`, 52, y + 46);
      doc.text(`Shift Hours: ${downloadFromTime} – ${downloadToTime}`, 320, y + 46);

      // Row 4: Contact details
      doc.text(`Contact: ${email}  •  ${phone}`, 52, y + 60);
      y += 80;

      // Sequential Applications (Strict Non-Tabular Format):
      // 1) {{ job title }} - {{ company Name }}
      //
      // Job Description:-
      // {{ job Description Matter }}
      applicationsToDownload.forEach((j, idx) => {
        const desc = (j.job_description || "").trim() || "No job description provided.";

        // Page break check for item start
        if (y > 700) {
          doc.addPage();
          y = 45;
        }

        // Title format requested: 1) {{ job title }} - {{ company Name }}
        const titleText = `${idx + 1}) ${j.role_title || "Untitled Role"} - ${j.company_name || "Unknown Company"}`;
        doc.setFont("helvetica", "bold");
        doc.setFontSize(11);
        doc.setTextColor(15, 23, 42);

        const splitTitle = doc.splitTextToSize(titleText, 515);
        for (const titleLine of splitTitle) {
          if (y > 780) {
            doc.addPage();
            y = 45;
          }
          doc.text(titleLine, 40, y);
          y += 15;
        }

        y += 8;

        // Job Description:-
        if (y > 760) {
          doc.addPage();
          y = 45;
        }
        doc.setFont("helvetica", "bold");
        doc.setFontSize(9.5);
        doc.setTextColor(30, 58, 138); // Navy
        doc.text("Job Description:-", 40, y);
        y += 14;

        // Job Description Matter (Multi-line text wrapping)
        doc.setFont("helvetica", "normal");
        doc.setFontSize(8.5);
        doc.setTextColor(51, 65, 85);
        const descLines = doc.splitTextToSize(desc, 515);
        for (const line of descLines) {
          if (y > 785) {
            doc.addPage();
            y = 45;
          }
          doc.text(line, 40, y);
          y += 12;
        }

        y += 14;

        // Divider Line between applications
        if (idx < applicationsToDownload.length - 1) {
          if (y > 785) {
            doc.addPage();
            y = 45;
          }
          doc.setDrawColor(226, 232, 240);
          doc.setLineWidth(0.6);
          doc.line(40, y, 555, y);
          y += 20;
        }
      });

      // Page numbers at bottom of each page
      const totalPages = doc.internal.getNumberOfPages();
      for (let i = 1; i <= totalPages; i++) {
        doc.setPage(i);
        doc.setFont("helvetica", "normal");
        doc.setFontSize(7.5);
        doc.setTextColor(148, 163, 184);
        doc.text(
          `Page ${i} of ${totalPages} — Confidential • Hyrind Candidate Applications Report`,
          297,
          822,
          { align: "center" }
        );
      }

      const safeName = candidateName.replace(/[^a-zA-Z0-9_-]/g, "_");
      const dateRangeStr = downloadFromDate ? `${downloadFromDate}_to_${downloadToDate}` : "all_dates";
      const timeRangeStr = `${downloadFromTime.replace(/[:\s]/g, "")}_to_${downloadToTime.replace(/[:\s]/g, "")}`;
      const fileName = `${safeName}_Applications_${dateRangeStr}_${timeRangeStr}.pdf`;

      doc.save(fileName);

      toast({
        title: "PDF Downloaded",
        description: `Successfully exported ${applicationsToDownload.length} candidate applications in non-tabular document format.`,
      });
      setDownloadDialogOpen(false);
    } catch (err: any) {
      console.error("PDF generation failed, opening printable fallback:", err);
      openPrintablePdfFallback();
    } finally {
      setIsDownloadingPdf(false);
    }
  };

  const openPrintablePdfFallback = () => {
    const candidateName = candidate?.full_name || candidate?.profile?.full_name || "Candidate";
    const displayId = candidate?.display_id || (candidateId ? `HYRCDT${candidateId.slice(-6).toUpperCase()}` : "");
    const dateRangeLabel = downloadFromDate ? `${downloadFromDate} to ${downloadToDate}` : "All Dates";

    const itemsHtml = applicationsToDownload.map((j, idx) => {
      const desc = (j.job_description || "").trim() || "No job description provided.";

      return `
        <div class="job-item">
          <div class="job-title">${idx + 1}) ${j.role_title || "Role Title"} - ${j.company_name || "Company Name"}</div>
          <div class="job-desc-heading">Job Description:-</div>
          <div class="job-desc-matter">${desc}</div>
        </div>
      `;
    }).join("");

    const printHtml = `
      <!DOCTYPE html>
      <html>
        <head>
          <title>${candidateName}_Candidate_Applications_Report</title>
          <style>
            @page { size: portrait; margin: 12mm; }
            body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; font-size: 11px; color: #1e293b; margin: 0; padding: 20px; line-height: 1.5; }
            .header { display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #1e3a8a; padding-bottom: 12px; margin-bottom: 16px; }
            .title { font-size: 18px; font-weight: bold; color: #1e3a8a; }
            .meta { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px 16px; margin-bottom: 20px; display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; font-size: 11px; }
            .meta-item { display: flex; flex-direction: column; }
            .meta-label { font-size: 9px; text-transform: uppercase; color: #64748b; font-weight: bold; }
            .meta-val { font-weight: 600; color: #0f172a; }
            .job-item { background: #ffffff; border-bottom: 1px solid #e2e8f0; padding-bottom: 20px; margin-bottom: 24px; page-break-inside: avoid; }
            .job-title { font-size: 14px; font-weight: bold; color: #0f172a; margin-bottom: 10px; }
            .job-desc-heading { font-size: 12px; font-weight: bold; color: #1e3a8a; margin-top: 10px; margin-bottom: 6px; }
            .job-desc-matter { font-size: 11px; color: #334155; white-space: pre-wrap; line-height: 1.6; }
            .footer { margin-top: 24px; text-align: center; color: #94a3b8; font-size: 10px; }
          </style>
        </head>
        <body>
          <div class="header">
            <div>
              <div class="title">Hyrind — Candidate Applications Report</div>
              <div style="color:#64748b; font-size:11px;">Official Candidate Submission Pipeline Record</div>
            </div>
            <div style="text-align:right; font-size:10px; color:#64748b;">
              Generated: ${new Date().toLocaleString()}
            </div>
          </div>

          <div class="meta">
            <div class="meta-item"><span class="meta-label">Candidate</span><span class="meta-val">${candidateName}</span></div>
            <div class="meta-item"><span class="meta-label">Candidate ID</span><span class="meta-val">${displayId}</span></div>
            <div class="meta-item"><span class="meta-label">Date Range</span><span class="meta-val">${dateRangeLabel}</span></div>
            <div class="meta-item"><span class="meta-label">Shift Hours</span><span class="meta-val">${downloadFromTime} – ${downloadToTime}</span></div>
            <div class="meta-item"><span class="meta-label">Total Applications</span><span class="meta-val">${applicationsToDownload.length}</span></div>
          </div>

          ${itemsHtml}

          <div class="footer">
            Hyrind Candidate Applications • Confidential Document • ${applicationsToDownload.length} application(s)
          </div>

          <script>
            window.onload = function() {
              window.print();
            };
          </script>
        </body>
      </html>
    `;

    const printWin = window.open("", "_blank");
    if (printWin) {
      printWin.document.write(printHtml);
      printWin.document.close();
      toast({
        title: "Print to PDF Opened",
        description: "Your document is ready in the print window. Select 'Save as PDF' to download.",
      });
      setDownloadDialogOpen(false);
    }
  };

  const handleDownloadCsv = () => {
    if (applicationsToDownload.length === 0) {
      toast({
        title: "No applications found",
        description: "There are no applications matching the selected date and time range.",
        variant: "destructive",
      });
      return;
    }

    const candidateName = candidate?.full_name || candidate?.profile?.full_name || "Candidate";
    const displayId = candidate?.display_id || (candidateId ? `HYRCDT${candidateId.slice(-6).toUpperCase()}` : "");

    const headers = [
      "Application ID",
      "Candidate ID",
      "Candidate Name",
      "Company Name",
      "Role Title",
      "Employment Type",
      "Work Mode",
      "Experience Required",
      "City",
      "State",
      "Country",
      "Salary",
      "Visa Details",
      "Application Status",
      "Job URL",
      "Resume Used",
      "Logged Date & Time",
      "Job Description",
    ];

    const escapeCsv = (val: any) => {
      if (val === null || val === undefined) return '""';
      const str = String(val).replace(/"/g, '""');
      return `"${str}"`;
    };

    const rows = applicationsToDownload.map(j => {
      const appId = `HYRSUB${j.id ? j.id.toString().slice(-6).toUpperCase() : ""}`;
      const status = j.candidate_response_status || j.application_status || j.status || "Applied";
      const loggedAt = formatDateTime(j.created_at || j.log_date);

      return [
        escapeCsv(appId),
        escapeCsv(displayId),
        escapeCsv(candidateName),
        escapeCsv(j.company_name || ""),
        escapeCsv(j.role_title || ""),
        escapeCsv(formatEmploymentType(j.employment_type)),
        escapeCsv(formatWorkMode(j.work_mode)),
        escapeCsv(j.experience_required || "Not Specified"),
        escapeCsv(j.city || ""),
        escapeCsv(j.state || ""),
        escapeCsv(j.country || "United States"),
        escapeCsv(formatSalaryDisplay(j)),
        escapeCsv(formatVisaDetails(j.visa_eligibility)),
        escapeCsv(status),
        escapeCsv(j.job_url || ""),
        escapeCsv(j.resume_used || ""),
        escapeCsv(loggedAt),
        escapeCsv(j.job_description || ""),
      ].join(",");
    });

    const csvContent = "\uFEFF" + [headers.join(","), ...rows].join("\r\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    const safeName = candidateName.replace(/[^a-zA-Z0-9_-]/g, "_");
    const dateRangeStr = downloadFromDate ? `${downloadFromDate}_to_${downloadToDate}` : "all_dates";
    const timeRangeStr = `${downloadFromTime.replace(/[:\s]/g, "")}_to_${downloadToTime.replace(/[:\s]/g, "")}`;
    a.download = `${safeName}_Applications_${dateRangeStr}_${timeRangeStr}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    toast({
      title: "Download Started",
      description: `Successfully exported ${applicationsToDownload.length} candidate applications in CSV format.`,
    });
    setDownloadDialogOpen(false);
  };

  const addJobLink = () => {
    setJobLinks([...jobLinks, {
      company_name: alwaysShowDefaults.company_name || "",
      role_title: alwaysShowDefaults.role_title || "",
      job_url: alwaysShowDefaults.job_url || "",
      job_description: alwaysShowDefaults.job_description || "",
      resume_used: alwaysShowDefaults.resume_used || "",
      status: alwaysShowDefaults.status || "Applied",
      employment_type: alwaysShowDefaults.employment_type || "",
      experience_required: alwaysShowDefaults.experience_required || "",
      work_mode: alwaysShowDefaults.work_mode || "",
      city: alwaysShowDefaults.work_mode === "Remote" ? "" : (alwaysShowDefaults.city || ""),
      state: alwaysShowDefaults.work_mode === "Remote" ? "" : (alwaysShowDefaults.state || ""),
      country: alwaysShowDefaults.country || "United States",
      salary: alwaysShowDefaults.salary || "",
      visa_eligibility: alwaysShowDefaults.visa_eligibility || "",
    }]);
  };

  const updateJobLink = (idx: number, field: string, value: string) => {
    const updated = [...jobLinks];
    (updated[idx] as any)[field] = value;
    setJobLinks(updated);

    // Clear inline error on change
    setJobLinkErrors(prev => {
      const copy = { ...prev };
      if (copy[idx]) {
        const fieldErrors = { ...copy[idx] };
        delete fieldErrors[field];
        if (field === "work_mode" && value === "Remote") {
          delete fieldErrors.city;
          delete fieldErrors.state;
        }
        if (Object.keys(fieldErrors).length === 0) {
          delete copy[idx];
        } else {
          copy[idx] = fieldErrors;
        }
      }
      return copy;
    });
  };

  const removeJobLink = (idx: number) => {
    setJobLinks(jobLinks.filter((_, i) => i !== idx));
    setJobLinkErrors(prev => {
      const next: Record<number, Record<string, string>> = {};
      Object.keys(prev).forEach(k => {
        const i = parseInt(k, 10);
        if (i < idx) next[i] = prev[i];
        else if (i > idx) next[i - 1] = prev[i];
      });
      return next;
    });
  };

  const validateJobLinks = () => {
    const newErrors: Record<number, Record<string, string>> = {};
    let hasError = false;

    jobLinks.forEach((j, idx) => {
      const errs: Record<string, string> = {};
      if (!j.company_name?.trim()) {
        errs.company_name = "Company Name is required";
        hasError = true;
      }
      if (!j.role_title?.trim()) {
        errs.role_title = "Role Title is required";
        hasError = true;
      }
      if (!j.job_description?.trim()) {
        errs.job_description = "Job Description is required";
        hasError = true;
      }
      if (!j.job_url?.trim()) {
        errs.job_url = "Job Application Link is required";
        hasError = true;
      } else if (!/^(https?:\/\/|[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/i.test(j.job_url.trim())) {
        errs.job_url = "Valid URL is required";
        hasError = true;
      }
      if (!j.resume_used?.trim()) {
        errs.resume_used = "Resume link is required";
        hasError = true;
      }
      if (!j.employment_type?.trim()) {
        errs.employment_type = "Employment Type is required";
        hasError = true;
      }
      if (!j.experience_required?.trim()) {
        errs.experience_required = "Experience is required";
        hasError = true;
      }
      if (!j.work_mode?.trim()) {
        errs.work_mode = "Work Mode is required";
        hasError = true;
      }
      if (j.work_mode !== "Remote") {
        if (!j.city?.trim()) {
          errs.city = "City is required";
          hasError = true;
        }
        if (!j.state?.trim()) {
          errs.state = "State is required";
          hasError = true;
        }
      }
      if (!j.country?.trim()) {
        errs.country = "Country is required";
        hasError = true;
      }
      const sal = (j.salary || "").trim();
      if (!sal || sal === "$") {
        errs.salary = "Salary amount is required (e.g. $100,000)";
        hasError = true;
      } else if (!/\d/.test(sal)) {
        errs.salary = "Please enter a valid salary amount (numbers only, e.g. $100,000)";
        hasError = true;
      }
      if (!j.visa_eligibility?.trim()) {
        errs.visa_eligibility = "Visa Eligibility is required";
        hasError = true;
      }

      if (Object.keys(errs).length > 0) {
        newErrors[idx] = errs;
      }
    });

    setJobLinkErrors(newErrors);
    return !hasError;
  };

  const handleFetchJobDetails = async (idx: number) => {
    const url = jobLinks[idx].job_url;
    if (!url || !url.startsWith("http")) {
      toast({ title: "Valid URL required", variant: "destructive" }); return;
    }
    setFetchingJob(prev => ({ ...prev, [idx]: true }));
    try {
      const { data } = await recruitersApi.fetchJobDetails(url);
      if (data.role_title || data.company_name || data.job_description) {
        const updated = [...jobLinks];
        if (data.role_title) updated[idx].role_title = data.role_title;
        if (data.company_name) updated[idx].company_name = data.company_name;
        if (data.job_description) updated[idx].job_description = data.job_description;
        setJobLinks(updated);
        toast({ title: "Job details fetched!" });
      } else {
        toast({ title: "Could not extract details", description: "Please enter manually." });
      }
    } catch {
      toast({ title: "Fetch failed" });
    }
    setFetchingJob(prev => ({ ...prev, [idx]: false }));
  };

  const handleSubmitDailyLog = async () => {
    if (!logCount || Number(logCount) < 0) {
      toast({ title: "Enter application count", variant: "destructive" }); return;
    }
    setSavingLog(true);
    try {
      await recruitersApi.submitDailyLog(candidateId, {
        applications_count: Number(logCount) || 0,
        notes: logNotes,
      });
      toast({ title: "Daily log submitted" });
      setLogCount(""); setLogNotes("");
      fetchAll();
    } catch (err: any) {
      toast({ title: "Error", description: err.response?.data?.error || err.message, variant: "destructive" });
    }
    setSavingLog(false);
  };

  const handleSubmitJobApplication = async () => {
    if (jobLinks.length === 0) {
      toast({ title: "Add at least one job link", variant: "destructive" }); return;
    }

    if (!validateJobLinks()) {
      toast({
        title: "Validation Error",
        description: "Please fill in all required fields marked in red.",
        variant: "destructive",
      });
      return;
    }

    setSavingLog(true);
    try {
      await recruitersApi.submitJobApplications(candidateId, {
        job_links: jobLinks.map(j => {
          let url = (j.job_url || "").trim();
          if (url && !/^https?:\/\//i.test(url)) {
            url = "https://" + url;
          }
          let resume = (j.resume_used || "").trim();
          if (resume && !/^https?:\/\//i.test(resume) && (resume.includes(".") || resume.includes("google.com"))) {
            resume = "https://" + resume;
          }
          const rawStatus = (j.status || "applied").toString().trim();
          const formattedStatus = rawStatus.toLowerCase().replace(/ /g, "_");

          return {
            company_name: (j.company_name || "").trim(),
            role_title: (j.role_title || "").trim(),
            job_url: url,
            job_description: (j.job_description || "").trim(),
            resume_used: resume,
            status: formattedStatus || "applied",
            employment_type: j.employment_type || undefined,
            experience_required: j.experience_required || undefined,
            work_mode: j.work_mode || undefined,
            city: j.work_mode === "Remote" ? undefined : (j.city?.trim() || undefined),
            state: j.work_mode === "Remote" ? undefined : (j.state?.trim() || undefined),
            country: j.country?.trim() || undefined,
            salary: j.salary?.trim() ? j.salary.trim() : "Not Disclosed",
            visa_eligibility: j.visa_eligibility || undefined,
          };
        }),
      });
      toast({ title: "Job applications submitted" });
      setJobLinks([]);
      setJobLinkErrors({});
      fetchAll();
    } catch (err: any) {
      toast({ title: "Error", description: err.response?.data?.error || err.message, variant: "destructive" });
    }
    setSavingLog(false);
  };

  if (loading && !candidate) return <div className="p-8 text-center text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin mx-auto mr-2 inline" /> Loading candidate file...</div>;
  if (!candidate) return <div className="p-8 text-center text-muted-foreground">Candidate not found.</div>;

  const intakeData = intake?.data as Record<string, any> | null;

  const nameParts = (candidate?.profile?.full_name || candidate?.full_name || "").trim().split(/\s+/);
  const firstName = nameParts[0] || "—";
  const lastName = nameParts.slice(1).join(" ") || "—";

  return (
    <div className="space-y-6">
      <div className="mb-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <StatusBadge status={candidate.status} />
          <h2 className="text-xl font-bold">{candidate?.profile?.full_name || candidate?.full_name || "Unknown"}</h2>
          <span className="text-xs text-muted-foreground bg-muted px-2 py-1 rounded-full">{candidate?.email || candidate?.profile?.email || ""}</span>
        </div>
        <Button variant="outline" size="sm" onClick={() => window.history.back()} className="rounded-xl px-4">
          ← Back to Dashboard
        </Button>
      </div>

      {/* Banners */}
      {candidate.status === "placed" && (
        <Card className="mb-6 border-secondary/50 bg-secondary/10 shadow-sm overflow-hidden">
          <CardContent className="p-4 flex items-center gap-3">
            <Award className="h-6 w-6 text-secondary" />
            <p className="font-semibold text-secondary-foreground text-sm">Success! Candidate Placed. Submission logs are now archived.</p>
          </CardContent>
        </Card>
      )}
      {subscription && ["past_due", "canceled", "unpaid", "grace_period", "paused"].includes(subscription.status) && (
        <Card className="mb-6 border-destructive/30 bg-destructive/10">
          <CardContent className="p-4 flex items-center gap-3">
            <AlertTriangle className="h-6 w-6 text-destructive" />
            <div>
              <p className="font-bold text-destructive text-sm italic">Billing Restriction Active — Marketing Suspended</p>
              <p className="text-xs text-destructive/80 mt-0.5">Marketing activities are disabled until the candidate resolves their subscription issue.</p>
            </div>
          </CardContent>
        </Card>
      )}

      <Tabs value={activeTab} onValueChange={handleTabChange} className="space-y-6">
        <TabsList className="bg-muted/50 p-1 h-auto flex-wrap justify-start border border-border/50 rounded-2xl shadow-sm">
          {[
            { value: "overview", label: "Overview", icon: <User className="h-3.5 w-3.5" /> },
            { value: "intake", label: "Intake", icon: <FileText className="h-3.5 w-3.5" /> },
            { value: "roles", label: "Roles", icon: <Briefcase className="h-3.5 w-3.5" /> },
            { value: "credentials", label: "Credentials", icon: <KeyRound className="h-3.5 w-3.5" /> },
            { value: "daily-log", label: "Daily Log", icon: <ClipboardList className="h-3.5 w-3.5" /> },
            { value: "applications", label: "Applications", icon: <Globe className="h-3.5 w-3.5" /> },
            { value: "interviews", label: "Interviews", icon: <Phone className="h-3.5 w-3.5" /> },
            { value: "messages", label: "Messages", icon: <MessageSquare className="h-3.5 w-3.5" /> },
            { value: "audit", label: "Audit", icon: <Shield className="h-3.5 w-3.5" /> },
          ].map(t => (
            <TabsTrigger key={t.value} value={t.value} className="rounded-xl px-4 py-2 data-[state=active]:bg-white data-[state=active]:shadow-sm text-xs font-semibold gap-2">
              {t.icon} {t.label}
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value="overview" className="space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            <Card className="border-none shadow-sm bg-card/60">
              <CardContent className="p-6">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground opacity-70">Total Applications</p>
                    <h3 className="text-2xl font-bold mt-1">{candidate?.total_applications || 0}</h3>
                  </div>
                  <div className="h-10 w-10 rounded-xl bg-primary/10 flex items-center justify-center">
                    <Briefcase className="h-5 w-5 text-primary" />
                  </div>
                </div>
              </CardContent>
            </Card>
            <Card className="border-none shadow-sm bg-card/60">
              <CardContent className="p-6">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground opacity-70">Total Interviews</p>
                    <h3 className="text-2xl font-bold mt-1">{candidate?.total_interviews || 0}</h3>
                  </div>
                  <div className="h-10 w-10 rounded-xl bg-secondary/10 flex items-center justify-center">
                    <Phone className="h-5 w-5 text-secondary" />
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>

          <Card className="border-none shadow-sm bg-card/60">
            <CardHeader><CardTitle className="text-base font-bold">Registration Data</CardTitle></CardHeader>
            <CardContent className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3 text-sm">
              <div className="space-y-1">
                <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground opacity-70">First Name *</p>
                <p className="font-medium">{firstName}</p>
              </div>
              <div className="space-y-1">
                <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground opacity-70">Last Name *</p>
                <p className="font-medium">{lastName}</p>
              </div>
              <div className="space-y-1">
                <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground opacity-70">Email *</p>
                <p className="font-medium">{candidate?.profile?.email || candidate?.email || "—"}</p>
              </div>
              <div className="space-y-1">
                <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground opacity-70">Phone Number *</p>
                <p className="font-medium">{candidate?.profile?.phone || "—"}</p>
              </div>
              <div className="space-y-1">
                <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground opacity-70">University / College *</p>
                <p className="font-medium">{candidate?.university || "—"}</p>
              </div>
              <div className="space-y-1">
                <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground opacity-70">Degree & Major *</p>
                <p className="font-medium">
                  {candidate?.degree && candidate?.major
                    ? `${candidate.degree} / ${candidate.major}`
                    : (candidate?.degree || candidate?.major || "—")}
                </p>
              </div>
              <div className="space-y-1">
                <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground opacity-70">Graduation Date *</p>
                <p className="font-medium">{formatToMMDDYYYY(candidate?.graduation_date)}</p>
              </div>
              <div className="space-y-1">
                <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground opacity-70">How did you hear about us? *</p>
                <p className="font-medium">{candidate?.referral_source || "—"}</p>
              </div>

              {candidate?.referral_source === "Friend" && (
                <div className="space-y-1">
                  <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground opacity-70">Friend's Name *</p>
                  <p className="font-medium">{candidate?.referral_friend_name || "—"}</p>
                </div>
              )}

              {candidate?.referral_source === "Other" && (
                <div className="space-y-1">
                  <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground opacity-70">Please Specify Other *</p>
                  <p className="font-medium">{candidate?.referral_friend_name || "—"}</p>
                </div>
              )}

              <div className="space-y-1">
                <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground opacity-70">LinkedIn URL</p>
                <p className="font-medium">
                  {candidate?.linkedin_url ? (
                    <a href={candidate.linkedin_url.startsWith('http') ? candidate.linkedin_url : `https://${candidate.linkedin_url}`} target="_blank" rel="noreferrer" className="text-blue-600 font-medium hover:underline flex items-center gap-1">
                      View Profile <ExternalLink className="h-3 w-3" />
                    </a>
                  ) : "—"}
                </p>
              </div>

              <div className="space-y-1">
                <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground opacity-70">GitHub URL</p>
                <p className="font-medium">
                  {candidate?.github_url ? (
                    <a href={candidate.github_url.startsWith('http') ? candidate.github_url : `https://${candidate.github_url}`} target="_blank" rel="noreferrer" className="text-blue-600 font-medium hover:underline flex items-center gap-1">
                      View Codebase <ExternalLink className="h-3 w-3" />
                    </a>
                  ) : "—"}
                </p>
              </div>

              <div className="space-y-1">
                <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground opacity-70">Portfolio / Website</p>
                <p className="font-medium">
                  {candidate?.portfolio_url ? (
                    <a href={candidate.portfolio_url.startsWith('http') ? candidate.portfolio_url : `https://${candidate.portfolio_url}`} target="_blank" rel="noreferrer" className="text-blue-600 font-medium hover:underline flex items-center gap-1">
                      Open Website <ExternalLink className="h-3 w-3" />
                    </a>
                  ) : "—"}
                </p>
              </div>

              <div className="space-y-1">
                <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground opacity-70">Visa Status *</p>
                <p className="font-medium bg-secondary/10 text-secondary w-fit px-2 py-0.5 rounded text-xs">
                  {candidate?.visa_status || "—"}
                </p>
              </div>

              {candidate?.visa_status === "OPT" && (
                <div className="space-y-1">
                  <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground opacity-70">OPT End Date</p>
                  <p className="font-medium">{formatToMMDDYYYY(candidate?.opt_end_date)}</p>
                </div>
              )}

              <div className="space-y-1">
                <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground opacity-70">Current Location *</p>
                <p className="font-medium">{candidate?.current_location || "—"}</p>
              </div>

              <div className="space-y-1">
                <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground opacity-70">Preferred Location(s)</p>
                <p className="font-medium">{candidate?.preferred_locations || "—"}</p>
              </div>

              <div className="space-y-1">
                <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground opacity-70">Resume File (PDF/DOCX) *</p>
                <div className="font-medium mt-1">
                  {candidate?.resume_file || candidate?.resume_url ? (
                    <DocumentPreview
                      url={candidate.resume_file || candidate.resume_url}
                      label="View Resume"
                      variant="button"
                      className="h-8 text-xs font-semibold bg-white border border-neutral-200 text-neutral-700 hover:bg-neutral-50 px-3 py-1 rounded-lg"
                    />
                  ) : (
                    "—"
                  )}
                </div>
              </div>

              <div className="space-y-1 sm:col-span-2 lg:col-span-3">
                <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground opacity-70">Additional Notes</p>
                <p className="font-medium text-foreground whitespace-pre-wrap">{candidate?.notes || "—"}</p>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="intake" className="space-y-6">
          <Card className="border-none shadow-sm bg-card/60">
            <CardHeader className="border-b border-border/10 pb-4">
              <div className="flex items-center gap-3">
                <div className="h-10 w-10 rounded-xl bg-blue-500/10 flex items-center justify-center">
                  <FileText className="h-5 w-5 text-blue-600" />
                </div>
                <div>
                  <CardTitle className="text-lg font-bold">Client Intake Sheet</CardTitle>
                  <CardDescription className="text-xs">Comprehensive details provided by the candidate at onboarding.</CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent className="pt-6 space-y-8">
              {intakeData ? (
                <div className="space-y-8 animate-in fade-in duration-350">
                  {!intake.is_locked && (
                    <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-amber-800 text-xs flex items-center gap-2">
                      <Clock className="h-4 w-4" /> This is a draft version. The candidate has not yet submitted and locked this form.
                    </div>
                  )}

                  {/* Personal & Contact Details */}
                  <div className="space-y-4">
                    <h4 className="text-xs font-bold uppercase tracking-widest text-primary flex items-center gap-2">
                      <Users className="h-4 w-4" /> Personal & Contact Details
                    </h4>
                    <div className="grid gap-6 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 bg-neutral-50/50 p-4 rounded-xl border text-xs">
                      <div>
                        <p className="text-muted-foreground font-semibold mb-0.5">First Name</p>
                        <p className="font-bold text-neutral-900">{intakeData.first_name || "—"}</p>
                      </div>
                      <div>
                        <p className="text-muted-foreground font-semibold mb-0.5">Last Name</p>
                        <p className="font-bold text-neutral-900">{intakeData.last_name || "—"}</p>
                      </div>
                      <div>
                        <p className="text-muted-foreground font-semibold mb-0.5">Date of Birth</p>
                        <p className="font-bold text-neutral-900">{formatToMMDDYYYY(intakeData.date_of_birth || intakeData.dob)}</p>
                      </div>
                      <div>
                        <p className="text-muted-foreground font-semibold mb-0.5">Phone Number</p>
                        <p className="font-bold text-neutral-900">{intakeData.phone_number || "—"}</p>
                      </div>
                      <div>
                        <p className="text-muted-foreground font-semibold mb-0.5">Email Address</p>
                        <p className="font-bold text-neutral-900 break-all">{intakeData.email || "—"}</p>
                      </div>
                      <div>
                        <p className="text-muted-foreground font-semibold mb-0.5">Marketing Email</p>
                        <p className="font-bold text-neutral-900 break-all">{intakeData.marketing_email || "—"}</p>
                      </div>
                      <div>
                        <p className="text-muted-foreground font-semibold mb-0.5">Marketing Phone</p>
                        <p className="font-bold text-neutral-900">{intakeData.marketing_phone || "—"}</p>
                      </div>
                      <div className="sm:col-span-2">
                        <p className="text-muted-foreground font-semibold mb-0.5">Current Address</p>
                        <p className="font-bold text-neutral-900 leading-relaxed">{intakeData.current_address || "—"}</p>
                      </div>
                      <div className="sm:col-span-2">
                        <p className="text-muted-foreground font-semibold mb-0.5">Mailing Address</p>
                        <p className="font-bold text-neutral-900 leading-relaxed">{intakeData.mailing_address || "—"}</p>
                      </div>
                    </div>
                  </div>

                  <div className="h-[1px] bg-border/40 w-full" />

                  {/* Education Background */}
                  <div className="space-y-4">
                    <h4 className="text-xs font-bold uppercase tracking-widest text-primary flex items-center gap-2">
                      <Award className="h-4 w-4" /> Educational Background
                    </h4>

                    <div className="grid gap-6 md:grid-cols-2">
                      {/* Highest / Master's */}
                      <div className="bg-neutral-50/50 p-4 rounded-xl border space-y-3 text-xs">
                        <p className="font-bold text-primary/80 uppercase tracking-wider text-[10px]">Highest Degree Details</p>
                        <div className="grid grid-cols-2 gap-3">
                          <div className="col-span-2">
                            <p className="text-muted-foreground font-semibold mb-0.5">University / College</p>
                            <p className="font-bold text-neutral-900">{intakeData.masters_uni || intakeData.highest_university || "—"}</p>
                          </div>
                          <div>
                            <p className="text-muted-foreground font-semibold mb-0.5">Degree Type</p>
                            <p className="font-bold text-neutral-900">{intakeData.highest_degree || "—"}</p>
                          </div>
                          <div>
                            <p className="text-muted-foreground font-semibold mb-0.5">Major / Field</p>
                            <p className="font-bold text-neutral-900">{intakeData.masters_field || intakeData.highest_field_of_study || "—"}</p>
                          </div>
                          <div>
                            <p className="text-muted-foreground font-semibold mb-0.5">Country</p>
                            <p className="font-bold text-neutral-900">{intakeData.masters_country || intakeData.highest_country || "—"}</p>
                          </div>
                          <div>
                            <p className="text-muted-foreground font-semibold mb-0.5">Graduation Date</p>
                            <p className="font-bold text-neutral-900">{formatToMMDDYYYY(intakeData.highest_graduation_date || intakeData.masters_grad_date)}</p>
                          </div>
                        </div>
                      </div>

                      {/* Bachelor's */}
                      <div className="bg-neutral-50/50 p-4 rounded-xl border space-y-3 text-xs">
                        <p className="font-bold text-primary/80 uppercase tracking-wider text-[10px]">Bachelor's Degree Details</p>
                        <div className="grid grid-cols-2 gap-3">
                          <div className="col-span-2">
                            <p className="text-muted-foreground font-semibold mb-0.5">University / College</p>
                            <p className="font-bold text-neutral-900">{intakeData.bachelors_uni || intakeData.bachelors_university || "—"}</p>
                          </div>
                          <div>
                            <p className="text-muted-foreground font-semibold mb-0.5">Degree Type</p>
                            <p className="font-bold text-neutral-900">{intakeData.bachelors_degree || "—"}</p>
                          </div>
                          <div>
                            <p className="text-muted-foreground font-semibold mb-0.5">Major / Field</p>
                            <p className="font-bold text-neutral-900">{intakeData.bachelors_field || intakeData.bachelors_field_of_study || "—"}</p>
                          </div>
                          <div>
                            <p className="text-muted-foreground font-semibold mb-0.5">Country</p>
                            <p className="font-bold text-neutral-900">{intakeData.bachelors_country || "—"}</p>
                          </div>
                          <div>
                            <p className="text-muted-foreground font-semibold mb-0.5">Graduation Date</p>
                            <p className="font-bold text-neutral-900">{formatToMMDDYYYY(intakeData.bachelors_graduation_date || intakeData.bachelors_grad_date)}</p>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="h-[1px] bg-border/40 w-full" />

                  {/* Immigration & U.S. Status */}
                  <div className="space-y-4">
                    <h4 className="text-xs font-bold uppercase tracking-widest text-primary flex items-center gap-2">
                      <Shield className="h-4 w-4" /> Immigration & Eligibility
                    </h4>
                    <div className="grid gap-6 sm:grid-cols-3 bg-neutral-50/50 p-4 rounded-xl border text-xs">
                      <div>
                        <p className="text-muted-foreground font-semibold mb-0.5">Current Visa Status</p>
                        <p className="font-bold text-neutral-900">{intakeData.visa_status || intakeData.visa_type || "—"}</p>
                      </div>
                      <div>
                        <p className="text-muted-foreground font-semibold mb-0.5">First Entry into the U.S.</p>
                        <p className="font-bold text-neutral-900">{formatToMMDDYYYY(intakeData.first_entry_us)}</p>
                      </div>
                      <div>
                        <p className="text-muted-foreground font-semibold mb-0.5">Total Years in the U.S.</p>
                        <p className="font-bold text-neutral-900">{intakeData.total_years_us || "—"}</p>
                      </div>
                    </div>
                  </div>

                  <div className="h-[1px] bg-border/40 w-full" />

                  {/* Skills Summary */}
                  <div className="space-y-4">
                    <h4 className="text-xs font-bold uppercase tracking-widest text-primary flex items-center gap-2">
                      <Sparkles className="h-4 w-4 text-green-500" /> Technical & Non-Technical Skills
                    </h4>
                    <div className="space-y-3 bg-neutral-50/50 p-4 rounded-xl border text-xs">
                      <div>
                        <p className="text-muted-foreground font-bold uppercase tracking-wide text-[9px] mb-1">Strongly Skilled In</p>
                        <p className="font-medium text-neutral-900 bg-white p-2.5 rounded border leading-relaxed whitespace-pre-wrap">{intakeData.skilled_in || intakeData.primary_skills || "—"}</p>
                      </div>
                      <div>
                        <p className="text-muted-foreground font-bold uppercase tracking-wide text-[9px] mb-1">Recently Learned</p>
                        <p className="font-medium text-neutral-900 bg-white p-2.5 rounded border leading-relaxed whitespace-pre-wrap">{intakeData.recently_learned || intakeData.currently_learning || "—"}</p>
                      </div>
                      <div>
                        <p className="text-muted-foreground font-bold uppercase tracking-wide text-[9px] mb-1">Experience / Familiarity With</p>
                        <p className="font-medium text-neutral-900 bg-white p-2.5 rounded border leading-relaxed whitespace-pre-wrap">{intakeData.experienced_with || intakeData.experienced_tools || "—"}</p>
                      </div>
                      <div>
                        <p className="text-muted-foreground font-bold uppercase tracking-wide text-[9px] mb-1">Learning Now</p>
                        <p className="font-medium text-neutral-900 bg-white p-2.5 rounded border leading-relaxed whitespace-pre-wrap">{intakeData.learning_now || intakeData.learning_tools || "—"}</p>
                      </div>
                      <div>
                        <p className="text-muted-foreground font-bold uppercase tracking-wide text-[9px] mb-1">Other Non-Technical Skills</p>
                        <p className="font-medium text-neutral-900 bg-white p-2.5 rounded border leading-relaxed whitespace-pre-wrap">{intakeData.other_non_tech || intakeData.non_technical_skills || "—"}</p>
                      </div>
                    </div>
                  </div>

                  <div className="h-[1px] bg-border/40 w-full" />

                  {/* Job Preferences */}
                  <div className="space-y-4">
                    <h4 className="text-xs font-bold uppercase tracking-widest text-primary flex items-center gap-2">
                      <LayoutDashboard className="h-4 w-4" /> Job Preferences
                    </h4>
                    <div className="grid gap-6 sm:grid-cols-2 bg-neutral-50/50 p-4 rounded-xl border text-xs">
                      <div>
                        <p className="text-muted-foreground font-semibold mb-0.5">Desired Role</p>
                        <p className="font-bold text-neutral-900 text-sm">{intakeData.desired_role || intakeData.target_roles || "—"}</p>
                      </div>
                      <div>
                        <p className="text-muted-foreground font-semibold mb-0.5">Desired Years of Experience</p>
                        <p className="font-bold text-neutral-900 text-sm">{intakeData.desired_exp_years || intakeData.desired_years_of_experience || "—"}</p>
                      </div>
                    </div>
                  </div>

                  <div className="h-[1px] bg-border/40 w-full" />

                  {/* Uploaded Documents */}
                  <div className="space-y-4">
                    <h4 className="text-xs font-bold uppercase tracking-widest text-primary flex items-center gap-2">
                      <FileCheck className="h-4 w-4" /> Uploaded Verification Documents
                    </h4>
                    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                      {[
                        { label: "Resume / CV", url: intakeData.resume_url, required: true },
                        { label: "Passport (First & Last Page)", url: intakeData.passport_url, required: true },
                        { label: "Government Issued ID", url: intakeData.gov_id_url, required: true },
                        { label: "VISA", url: intakeData.visa_url, required: true },
                        { label: "Work Authorization Document", url: intakeData.work_auth_url, required: true },
                        { label: "Other Verification Document", url: intakeData.doc_url, required: false },
                      ].map((doc, idx) => (
                        <div key={idx} className="bg-neutral-50 p-4 rounded-xl border flex flex-col justify-between gap-3 text-xs">
                          <div>
                            <p className="font-semibold text-neutral-800">{doc.label}</p>
                            <p className="text-[10px] text-muted-foreground mt-0.5">{doc.required ? "Mandatory Field" : "Optional Field"}</p>
                          </div>
                          {doc.url ? (
                            <DocumentPreview
                              url={doc.url}
                              label={`View ${doc.label}`}
                              variant="button"
                              className="w-full text-xs font-bold h-9 bg-white border border-neutral-200 text-neutral-700 hover:bg-neutral-50"
                            />
                          ) : (
                            <span className="text-[10px] text-amber-600 font-semibold bg-amber-50 p-2 rounded text-center border border-amber-100">Not Uploaded</span>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Work Experience dynamic mapping */}
                  {intakeData.experiences && Array.isArray(intakeData.experiences) && intakeData.experiences.length > 0 && (
                    <>
                      <div className="h-[1px] bg-border/40 w-full" />
                      <div className="space-y-4">
                        <h4 className="text-xs font-bold uppercase tracking-widest text-primary flex items-center gap-2">
                          <Briefcase className="h-4 w-4" /> Professional Work History
                        </h4>
                        <div className="grid gap-6 sm:grid-cols-2">
                          {intakeData.experiences.map((exp: any, idx: number) => (
                            <div key={idx} className="p-4 rounded-xl bg-neutral-50 border space-y-3 text-xs">
                              <div>
                                <Label className="text-[10px] uppercase text-muted-foreground font-bold tracking-widest block mb-0.5">Job Title</Label>
                                <p className="font-bold text-neutral-900 text-sm">{exp.job_title || "—"}</p>
                              </div>
                              <div className="grid grid-cols-2 gap-3">
                                <div>
                                  <Label className="text-[10px] uppercase text-muted-foreground font-bold tracking-widest block mb-0.5">Company Name</Label>
                                  <p className="font-semibold text-neutral-800">{exp.company_name || "—"}</p>
                                </div>
                                <div>
                                  <Label className="text-[10px] uppercase text-muted-foreground font-bold tracking-widest block mb-0.5">Job Type</Label>
                                  <span className="px-2 py-0.5 rounded-full bg-primary/10 text-primary text-[10px] uppercase font-bold inline-block mt-0.5">{exp.job_type || "—"}</span>
                                </div>
                              </div>
                              <div className="grid grid-cols-2 gap-3">
                                <div>
                                  <Label className="text-[10px] uppercase text-muted-foreground font-bold tracking-widest block mb-0.5">Start Date (MM/DD/YYYY)</Label>
                                  <p className="font-medium text-neutral-700">{formatToMMDDYYYY(exp.start_date)}</p>
                                </div>
                                <div>
                                  <Label className="text-[10px] uppercase text-muted-foreground font-bold tracking-widest block mb-0.5">End Date (MM/DD/YYYY)</Label>
                                  <p className="font-medium text-neutral-700">{formatToMMDDYYYY(exp.end_date)}</p>
                                </div>
                              </div>
                              <div>
                                <Label className="text-[10px] uppercase text-muted-foreground font-bold tracking-widest block mb-0.5">Company Address</Label>
                                <p className="text-neutral-700">{exp.company_address || "—"}</p>
                              </div>
                              {exp.responsibilities && (
                                <div className="pt-2 border-t mt-1">
                                  <Label className="text-[10px] uppercase text-muted-foreground font-bold tracking-widest block mb-1">Key Responsibilities / Projects</Label>
                                  <p className="text-[11px] text-neutral-700 leading-relaxed bg-white p-2.5 rounded border italic whitespace-pre-wrap">{exp.responsibilities}</p>
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    </>
                  )}

                  {/* Certifications dynamic mapping */}
                  {intakeData.certifications && Array.isArray(intakeData.certifications) && intakeData.certifications.length > 0 && (
                    <>
                      <div className="h-[1px] bg-border/40 w-full" />
                      <div className="space-y-4">
                        <h4 className="text-xs font-bold uppercase tracking-widest text-primary flex items-center gap-2">
                          <Award className="h-4 w-4" /> Professional Certifications
                        </h4>
                        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                          {intakeData.certifications.map((cert: any, idx: number) => (
                            <div key={idx} className="p-4 rounded-xl bg-neutral-50 border space-y-3 text-xs flex flex-col justify-between">
                              <div className="space-y-2">
                                <div>
                                  <Label className="text-[10px] uppercase text-muted-foreground font-bold tracking-widest block mb-0.5">Certification Name</Label>
                                  <p className="font-bold text-neutral-900 text-sm leading-tight">{cert.name || "—"}</p>
                                </div>
                                <div>
                                  <Label className="text-[10px] uppercase text-muted-foreground font-bold tracking-widest block mb-0.5">Issuing Organization</Label>
                                  <p className="font-semibold text-neutral-800">{cert.organization || "—"}</p>
                                </div>
                                <div>
                                  <Label className="text-[10px] uppercase text-muted-foreground font-bold tracking-widest block mb-0.5">Certification ID</Label>
                                  <p className="text-neutral-700 font-medium">{cert.credential_id || cert.credentialId || "—"}</p>
                                </div>
                                <div className="grid grid-cols-2 gap-2">
                                  <div>
                                    <Label className="text-[10px] uppercase text-muted-foreground font-bold tracking-widest block mb-0.5">Issued Date</Label>
                                    <p className="text-neutral-700 font-medium">{formatToMMDDYYYY(cert.issued_date || cert.issuedDate)}</p>
                                  </div>
                                  <div>
                                    <Label className="text-[10px] uppercase text-muted-foreground font-bold tracking-widest block mb-0.5">Expiry Date</Label>
                                    <p className="text-neutral-700 font-medium">{formatToMMDDYYYY(cert.expires_date || cert.expiresDate)}</p>
                                  </div>
                                </div>
                              </div>
                              {(cert.credential_url || cert.file) && (
                                <div className="pt-2 border-t mt-2">
                                  <Label className="text-[10px] uppercase text-muted-foreground font-bold tracking-widest block mb-1">Certification Preview</Label>
                                  <DocumentPreview
                                    url={cert.credential_url || cert.file}
                                    label="Preview Certification"
                                    variant="button"
                                    className="w-full text-xs font-bold h-9 bg-white border border-neutral-200 text-neutral-700 hover:bg-neutral-50"
                                  />
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    </>
                  )}
                </div>
              ) : (
                <div className="p-12 text-center text-muted-foreground bg-muted/10 rounded-3xl border border-dashed border-border/50 italic flex flex-col items-center gap-3">
                  <AlertTriangle className="h-8 w-8 opacity-20" />
                  Intake sheet not yet submitted by candidate.
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="roles" className="space-y-4">
          {candidate?.status !== "placed_closed" && (
            <Card className="border-none shadow-sm bg-card/60">
              <CardContent className="pt-4 pb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-bold text-foreground">Desired Years of Experience</p>
                  <p className="text-xs text-muted-foreground">Job Discovery automatically hides senior/lead jobs above this experience threshold.</p>
                </div>
                <div className="flex items-center gap-2">
                  <Input
                    type="number"
                    min={0}
                    max={40}
                    value={desiredExpInput}
                    onChange={(e) => setDesiredExpInput(e.target.value)}
                    placeholder="e.g. 3"
                    className="w-24 h-8 text-xs bg-white"
                  />
                  <span className="text-xs text-muted-foreground">yrs</span>
                  <Button size="sm" className="h-8 text-xs" onClick={handleRecSaveDesiredExp} disabled={savingDesiredExp}>
                    {savingDesiredExp ? "Saving..." : "Save Exp"}
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}
          <Card className="border-none shadow-sm bg-card/60">
            <CardHeader><CardTitle className="text-base font-bold flex items-center gap-2"><Briefcase className="h-5 w-5 text-secondary" /> Preferred Target Roles ({roles.length})</CardTitle></CardHeader>
            <CardContent>
              {roles.length === 0 ? <p className="text-muted-foreground text-center py-8">No specific roles confirmed yet.</p> : (
                <div className="grid gap-3 sm:grid-cols-2">
                  {roles.map((r: any) => (
                    <div key={r.id} className="flex flex-col gap-2 rounded-2xl border border-border/50 p-4 bg-muted/10">
                      <div className="flex items-start justify-between gap-2">
                        <p className="font-bold text-sm tracking-tight">{r.role_title}</p>
                        <StatusBadge status={r.candidate_confirmed ? "active" : r.candidate_confirmed === false ? "rejected" : "pending"} />
                      </div>
                      {r.description && <p className="text-xs text-muted-foreground leading-relaxed line-clamp-3">{r.description}</p>}
                      {candidate?.status !== "placed_closed" && (
                        <div className="flex items-center justify-end gap-1.5 pt-2 border-t border-border/30">
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-7 px-2 text-[11px]"
                            onClick={() => handleRecToggleRoleActive(r)}
                          >
                            {r.candidate_confirmed ? "Pause" : "Activate"}
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 w-7 p-0"
                            onClick={() => {
                              setRecEditingRole(r);
                              setRecEditRoleTitle(r.role_title);
                              setRecEditRoleDesc(r.description || "");
                            }}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 w-7 p-0 text-destructive hover:text-destructive hover:bg-destructive/10"
                            onClick={() => handleRecDeleteRole(r.id)}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
              {roles.length > 4 && (
                <div className="py-2 flex justify-center border-t border-border/10 bg-muted/5 group mt-4">
                  <ChevronDown className="h-4 w-4 text-muted-foreground/30 animate-bounce group-hover:text-secondary group-hover:opacity-100 transition-all" />
                </div>
              )}
            </CardContent>
          </Card>

          {candidate?.status !== "placed_closed" && (
            <Card className="border-none shadow-sm bg-card/60">
              <CardHeader>
                <CardTitle className="text-base font-bold flex items-center gap-2"><Plus className="h-4 w-4 text-secondary" /> Add Target Role</CardTitle>
                <CardDescription className="text-xs">Newly added roles become immediately active in Job Discovery &amp; Job Scraper.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <div>
                  <Label className="text-xs">Role Title *</Label>
                  <Input
                    value={recNewRoleTitle}
                    onChange={(e) => setRecNewRoleTitle(e.target.value)}
                    placeholder="e.g. Workday Integration Consultant"
                    className="mt-1 bg-white"
                  />
                </div>
                <div>
                  <Label className="text-xs">Notes / Rationale (Optional)</Label>
                  <Textarea
                    value={recNewRoleDesc}
                    onChange={(e) => setRecNewRoleDesc(e.target.value)}
                    placeholder="Context or priority notes..."
                    className="mt-1 bg-white"
                  />
                </div>
                <Button onClick={handleRecAddRole} disabled={addingRecRole || !recNewRoleTitle.trim()} size="sm">
                  {addingRecRole ? "Adding..." : "Add Target Role"}
                </Button>
              </CardContent>
            </Card>
          )}
        </TabsContent>

        <TabsContent value="credentials" className="space-y-4">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="flex items-center gap-2"><FileText className="h-5 w-5" /> Credential Intake History</CardTitle>
                  <CardDescription>{credentials.length} version(s)</CardDescription>
                </div>
                {!isEditingCreds && (
                  <div className="flex items-center gap-2">
                    <CustomCredentialsDialog candidateId={candidateId} onRefresh={fetchAll} />
                    <Button variant="outline" size="sm" onClick={() => setIsEditingCreds(true)} className="gap-2">
                      <Pencil className="h-3.5 w-3.5" /> Edit Current Credentials
                    </Button>
                  </div>
                )}
              </div>
            </CardHeader>
            <CardContent>
              {isEditingCreds ? (
                <div className="space-y-8 animate-in fade-in slide-in-from-top-2 duration-300">
                  {/* Section 1: Timeline & Education */}
                  <div className="space-y-6">
                    <div className="flex items-center gap-3 border-b border-neutral-200 pb-4">
                      <div className="h-8 w-8 rounded-lg bg-blue-500/10 flex items-center justify-center">
                        <CalendarIcon className="h-4 w-4 text-blue-600" />
                      </div>
                      <h3 className="text-sm font-bold uppercase tracking-widest text-blue-600">Timeline & Education</h3>
                    </div>

                    <div className="grid gap-4 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <Label className="text-[10px] font-bold uppercase tracking-widest opacity-70">Email Address *</Label>
                        <Input className="bg-muted/30 text-sm h-10" value={credForm.email || ""} onChange={e => setCredForm(prev => ({ ...prev, email: e.target.value }))} />
                      </div>

                      <div className="space-y-1.5">
                        <Label className="text-[10px] font-bold uppercase tracking-widest opacity-70">Bachelor's Graduation Date *</Label>
                        <DatePicker id="rec-cred-bach" value={credForm.bachelors_grad_date} onChange={val => setCredForm(p => ({ ...p, bachelors_grad_date: val }))} />
                      </div>

                      <div className="space-y-1.5">
                        <Label className="text-[10px] font-bold uppercase tracking-widest opacity-70">First Entry US *</Label>
                        <DatePicker id="rec-cred-entry" value={credForm.first_entry_us} onChange={val => setCredForm(p => ({ ...p, first_entry_us: val }))} />
                      </div>

                      <div className="space-y-1.5">
                        <Label className="text-[10px] font-bold uppercase tracking-widest opacity-70">Master's Graduation Date *</Label>
                        <DatePicker id="rec-cred-mast" value={credForm.masters_grad_date} onChange={val => setCredForm(p => ({ ...p, masters_grad_date: val }))} />
                      </div>

                      <div className="space-y-1.5">
                        <Label className="text-[10px] font-bold uppercase tracking-widest opacity-70">OPT Start Date *</Label>
                        <DatePicker id="rec-cred-opt" value={credForm.opt_start_date} onChange={val => setCredForm(p => ({ ...p, opt_start_date: val }))} />
                      </div>

                      <div className="space-y-1.5">
                        <Label className="text-[10px] font-bold uppercase tracking-widest opacity-70">Is OPT Offer Submitted? *</Label>
                        <Select value={credForm.opt_offer_submitted || "no"} onValueChange={val => setCredForm(p => ({ ...p, opt_offer_submitted: val, offer_letter_file: val === "yes" ? p.offer_letter_file : null }))}>
                          <SelectTrigger className="h-10 rounded-lg bg-neutral-50">
                            <SelectValue placeholder="Select Response" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="yes">Yes</SelectItem>
                            <SelectItem value="no">No</SelectItem>
                            <SelectItem value="waiting">Waiting for One</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>

                      {credForm.opt_offer_submitted === "yes" && (
                        <div className="sm:col-span-2 p-5 border-2 border-dashed rounded-lg bg-neutral-50 border-neutral-300 hover:border-primary/40 transition-all text-center">
                          <input
                            type="file"
                            ref={fileInputRef}
                            className="hidden"
                            onChange={e => setCredForm(p => ({ ...p, offer_letter_file: e.target.files?.[0] || null }))}
                            accept=".pdf,.doc,.docx"
                          />
                          <div className="space-y-2 group text-left">
                            <div className="flex items-center gap-2 ml-1">
                              <Label className="text-sm font-semibold text-card-foreground/90 flex items-center">
                                Upload OPT Offer Letter <span className="text-destructive ml-1 font-bold">*</span>
                              </Label>
                            </div>
                            <div className="flex flex-col items-center gap-2 mt-2">
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => fileInputRef.current?.click()}
                                className="bg-white border-neutral-300"
                              >
                                <Upload className="h-4 w-4 mr-2" /> Choose Document File
                              </Button>
                              {credForm.offer_letter_file ? (
                                <div className="flex items-center gap-1.5 mt-2">
                                  <CheckCircle className="h-4 w-4 text-green-600" />
                                  <span className="text-xs font-bold text-green-700">
                                    {typeof credForm.offer_letter_file === "string"
                                      ? "Previously uploaded offer letter"
                                      : (credForm.offer_letter_file as File).name}
                                  </span>
                                  {typeof credForm.offer_letter_file === "string" && (
                                    <DocumentPreview
                                      url={credForm.offer_letter_file}
                                      label="Preview"
                                      className="text-xs font-semibold text-green-700 hover:underline ml-1"
                                    />
                                  )}
                                </div>
                              ) : (
                                <p className="text-[10px] text-muted-foreground mt-1">PDF, DOC, DOCX up to 5MB</p>
                              )}
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Section 2: Personal Information */}
                  <div className="space-y-6">
                    <div className="flex items-center gap-3 border-b border-neutral-200 pb-4">
                      <div className="h-8 w-8 rounded-lg bg-green-500/10 flex items-center justify-center">
                        <User className="h-4 w-4 text-green-600" />
                      </div>
                      <h3 className="text-sm font-bold uppercase tracking-widest text-green-600">Personal Information</h3>
                    </div>

                    <div className="grid gap-4 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <Label className="text-[10px] font-bold uppercase tracking-widest opacity-70">Full Name *</Label>
                        <Input className="bg-muted/30 text-sm h-10" value={credForm.full_name || ""} onChange={e => setCredForm(prev => ({ ...prev, full_name: e.target.value }))} />
                      </div>

                      <div className="space-y-1.5">
                        <Label className="text-[10px] font-bold uppercase tracking-widest opacity-70">Personal Email Address *</Label>
                        <Input className="bg-muted/30 text-sm h-10" value={credForm.personal_email || ""} onChange={e => setCredForm(prev => ({ ...prev, personal_email: e.target.value }))} />
                      </div>

                      <div className="space-y-1.5">
                        <Label className="text-[10px] font-bold uppercase tracking-widest opacity-70">Mobile Phone Number *</Label>
                        <div className="flex gap-2">
                          <Select value={credForm.country_code || "+1"} onValueChange={v => setCredForm(p => ({ ...p, country_code: v }))}>
                            <SelectTrigger className="w-[100px] h-10 bg-neutral-50">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {COUNTRY_CODES.map(c => (
                                <SelectItem key={c.code} value={c.code}>{c.code}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          <Input
                            value={credForm.phone_number || ""}
                            onChange={e => setCredForm(p => ({ ...p, phone_number: e.target.value }))}
                            placeholder="1234567890"
                            className="flex-1 h-10 bg-muted/30 text-sm"
                          />
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <Label className="text-[10px] font-bold uppercase tracking-widest opacity-70">Location (City, State) *</Label>
                        <Input className="bg-muted/30 text-sm h-10" value={credForm.location || ""} onChange={e => setCredForm(prev => ({ ...prev, location: e.target.value }))} />
                      </div>

                      <div className="sm:col-span-2 space-y-1.5">
                        <Label className="text-[10px] font-bold uppercase tracking-widest opacity-70">Preferred Job Roles *</Label>
                        <Input className="bg-muted/30 text-sm h-10" value={credForm.preferred_roles || ""} onChange={e => setCredForm(prev => ({ ...prev, preferred_roles: e.target.value }))} />
                      </div>

                      <div className="sm:col-span-2 space-y-1.5">
                        <Label className="text-[10px] font-bold uppercase tracking-widest opacity-70">Preferred Location(s) *</Label>
                        <Input className="bg-muted/30 text-sm h-10" value={credForm.preferred_locations || ""} onChange={e => setCredForm(prev => ({ ...prev, preferred_locations: e.target.value }))} />
                      </div>
                    </div>
                  </div>

                  {/* Section 3: Account Credentials */}
                  <div className="rounded-2xl border border-amber-200 bg-amber-50/50 p-6 space-y-6 overflow-hidden">
                    <div className="flex items-center justify-between flex-wrap gap-2 border-b border-amber-200 pb-3">
                      <div className="flex items-center gap-3">
                        <div className="h-8 w-8 rounded-lg bg-amber-200 flex items-center justify-center">
                          <KeyRound className="h-4 w-4 text-amber-900" />
                        </div>
                        <h3 className="font-bold text-xs uppercase tracking-widest text-amber-900">Account Credentials</h3>
                      </div>
                    </div>

                    <div className="grid gap-6 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <Label className="text-[10px] font-bold uppercase tracking-widest text-amber-900">LinkedIn Login ID *</Label>
                        <Input value={credForm.linkedin_id || ""} onChange={e => setCredForm(p => ({ ...p, linkedin_id: e.target.value }))} placeholder="LinkedIn username or email" className="h-11 bg-white border-amber-200" />
                      </div>
                      <PasswordField id="linkedin_pass" label="LinkedIn Password" mandatory value={credForm.linkedin_pass || ""} onChange={(v: string) => setCredForm(p => ({ ...p, linkedin_pass: v }))} placeholder="Password" />

                      <div className="space-y-1.5">
                        <Label className="text-[10px] font-bold uppercase tracking-widest text-amber-900">Indeed Login ID (Optional)</Label>
                        <Input value={credForm.indeed_id || ""} onChange={e => setCredForm(p => ({ ...p, indeed_id: e.target.value }))} placeholder="Indeed Email ID" className="h-11 bg-white border-amber-200" />
                      </div>
                      <PasswordField id="indeed_pass" label="Indeed Password" value={credForm.indeed_pass || ""} onChange={(v: string) => setCredForm(p => ({ ...p, indeed_pass: v }))} placeholder="Password" />

                      <div className="space-y-1.5">
                        <Label className="text-[10px] font-bold uppercase tracking-widest text-amber-900">Dice Login ID (Optional)</Label>
                        <Input value={credForm.dice_id || ""} onChange={e => setCredForm(p => ({ ...p, dice_id: e.target.value }))} placeholder="Dice username/email" className="h-11 bg-white border-amber-200" />
                      </div>
                      <PasswordField id="dice_pass" label="Dice Password" value={credForm.dice_pass || ""} onChange={(v: string) => setCredForm(p => ({ ...p, dice_pass: v }))} placeholder="Password" />

                      <div className="space-y-1.5">
                        <Label className="text-[10px] font-bold uppercase tracking-widest text-amber-900">Monster Login ID (Optional)</Label>
                        <Input value={credForm.monster_id || ""} onChange={e => setCredForm(p => ({ ...p, monster_id: e.target.value }))} placeholder="Monster email" className="h-11 bg-white border-amber-200" />
                      </div>
                      <PasswordField id="monster_pass" label="Monster Password" value={credForm.monster_pass || ""} onChange={(v: string) => setCredForm(p => ({ ...p, monster_pass: v }))} placeholder="Password" />

                      <div className="space-y-1.5">
                        <Label className="text-[10px] font-bold uppercase tracking-widest text-amber-900">ZipRecruiter Login ID (Optional)</Label>
                        <Input value={credForm.ziprecruiter_id || ""} onChange={e => setCredForm(p => ({ ...p, ziprecruiter_id: e.target.value }))} placeholder="ZipRecruiter email" className="h-11 bg-white border-amber-200" />
                      </div>
                      <PasswordField id="ziprecruiter_pass" label="ZipRecruiter Password" value={credForm.ziprecruiter_pass || ""} onChange={(v: string) => setCredForm(p => ({ ...p, ziprecruiter_pass: v }))} placeholder="Password" />

                      <div className="sm:col-span-2 space-y-1.5">
                        <Label className="text-[10px] font-bold uppercase tracking-widest text-amber-900">Mention other Platform accounts (Optional)</Label>
                        <Textarea
                          value={credForm.other_platforms || ""}
                          onChange={e => setCredForm(p => ({ ...p, other_platforms: e.target.value }))}
                          placeholder="Mention N/A if none."
                          className="bg-white border-amber-200 min-h-[100px]"
                        />
                      </div>
                    </div>

                    {/* Custom Job Platforms */}
                    <div className="border-t border-amber-200/60 pt-4 mt-2 space-y-3">
                      <div className="flex items-center justify-between">
                        <Label className="text-[10px] font-bold uppercase tracking-widest text-amber-800">Custom Job Platforms</Label>
                        <Button variant="outline" size="sm" className="h-7 text-xs bg-white text-amber-900 border-amber-200" onClick={() => {
                          setCredForm(p => ({
                            ...p,
                            custom_platforms: [...(p.custom_platforms || []), { platform_name: "", username_email: "", password: "" }]
                          }));
                        }}>
                          <Plus className="h-3 w-3 mr-1" /> Add Platform
                        </Button>
                      </div>
                      {credForm.custom_platforms?.map((cp: any, idx: number) => (
                        <div key={idx} className="p-3 bg-white/60 rounded-xl border border-amber-100 relative group">
                          <Button variant="ghost" size="icon" className="absolute -top-2 -right-2 h-6 w-6 rounded-full bg-destructive/10 text-destructive hover:bg-destructive hover:text-white transition-colors" title="Remove platform" onClick={() => {
                            const n = [...credForm.custom_platforms]; n.splice(idx, 1);
                            setCredForm({ ...credForm, custom_platforms: n });
                          }}>
                            <Trash2 className="h-3 w-3" />
                          </Button>
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            <div className="space-y-1">
                              <Label className="text-[9px] font-bold uppercase text-amber-700">Platform Name</Label>
                              <Input className="h-8 text-xs bg-white" placeholder="e.g. Monster, ZipRecruiter" value={cp.platform_name} onChange={e => {
                                const n = [...credForm.custom_platforms]; n[idx].platform_name = e.target.value;
                                setCredForm({ ...credForm, custom_platforms: n });
                              }} />
                            </div>
                            <div className="space-y-1">
                              <Label className="text-[9px] font-bold uppercase text-amber-700">Username / Email</Label>
                              <Input className="h-8 text-xs bg-white" placeholder="Username or email" value={cp.username_email || ""} onChange={e => {
                                const n = [...credForm.custom_platforms]; n[idx].username_email = e.target.value;
                                setCredForm({ ...credForm, custom_platforms: n });
                              }} />
                            </div>
                            <div className="space-y-1">
                              <Label className="text-[9px] font-bold uppercase text-amber-700">Password</Label>
                              <div className="relative">
                                <Input className="h-8 text-xs bg-white pr-8" type={showCredPasswords[`cp_${idx}`] ? "text" : "password"} value={cp.password} onChange={e => {
                                  const n = [...credForm.custom_platforms]; n[idx].password = e.target.value;
                                  setCredForm({ ...credForm, custom_platforms: n });
                                }} />
                                <Button variant="ghost" size="icon" className="absolute right-0 top-1/2 -translate-y-1/2 h-7 w-7 text-muted-foreground hover:bg-transparent" onClick={() => toggleCredPw(`cp_${idx}`)}>
                                  {showCredPasswords[`cp_${idx}`] ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                                </Button>
                              </div>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    <Button
                      variant="hero"
                      className={`flex-1 h-11 font-bold transition-all ${credForm.full_name?.trim() ? 'bg-blue-600 hover:bg-blue-700 text-white shadow-lg shadow-blue-500/20' : 'bg-neutral-300 text-neutral-500 hover:bg-neutral-300 shadow-none pointer-events-none'}`}
                      onClick={handleSaveCredential}
                      disabled={savingCred}
                    >
                      {savingCred ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Save className="h-4 w-4 mr-2" />}
                      Update Candidate Credentials
                    </Button>
                    <Button variant="outline" className="h-11" onClick={() => {
                      isEditingCredsRef.current = false;
                      setIsEditingCreds(false);
                      fetchAll();
                    }} disabled={savingCred}>Cancel</Button>
                  </div>
                </div>
              ) : credentials.length === 0 ? (
                <p className="text-muted-foreground py-8 text-center">No credential intake submitted yet.</p>
              ) : (
                <Accordion type="single" collapsible defaultValue={credentials[0]?.id}>
                  {credentials.map((v: any) => {
                    const cData = v.data as Record<string, any>;
                    const optOfferVal = cData.opt_offer_submitted || cData.opt_offer_letter_submitted || cData.optOfferLetterSubmitted || "";
                    const optOfferDisplay = optOfferVal === "yes" ? "Yes" : optOfferVal === "no" ? "No" : optOfferVal === "waiting" ? "Waiting for One" : optOfferVal || "—";
                    return (
                      <AccordionItem key={v.id} value={v.id} className="border-none shadow-sm mb-4 bg-muted/20 rounded-xl overflow-hidden px-4">
                        <AccordionTrigger className="hover:no-underline">
                          <div className="flex items-center gap-3 text-left">
                            <Badge variant="secondary" className="h-6">v{v.version}</Badge>
                            <div>
                              <span className="font-semibold block">{v.editor_name || "Candidate Submission"}</span>
                              <span className="text-[10px] uppercase text-muted-foreground font-bold">{formatDate(v.created_at)}</span>
                            </div>
                          </div>
                        </AccordionTrigger>
                        <AccordionContent className="pb-6">
                          <div className="space-y-8 pt-4">
                            {/* Top Identity Grid */}
                            <div className="grid grid-cols-2 md:grid-cols-3 gap-4 text-xs">
                              <div><p className="text-muted-foreground mb-1 uppercase text-[9px] font-bold">Full Name</p><p className="font-medium">{cData.full_name || cData.full_legal_name || "—"}</p></div>
                              <div><p className="text-muted-foreground mb-1 uppercase text-[9px] font-bold">Personal Email</p><p className="font-medium">{cData.personal_email || cData.personalEmail || "—"}</p></div>
                              <div><p className="text-muted-foreground mb-1 uppercase text-[9px] font-bold">Phone</p><p className="font-medium">{cData.phone_number || cData.phone || cData.phoneNumber || "—"}</p></div>
                              <div className="col-span-2 md:col-span-3"><p className="text-muted-foreground mb-1 uppercase text-[9px] font-bold">Location</p><p className="font-medium">{cData.location || cData.location_city_state || "—"}</p></div>
                            </div>

                            {/* OPT & Entry */}
                            <div className="grid grid-cols-2 md:grid-cols-3 gap-4 text-xs bg-white p-4 rounded-lg shadow-sm border border-muted">
                              <div><p className="text-muted-foreground mb-1 uppercase text-[9px] font-bold italic text-blue-600">Bachelor's Graduation Date</p><p className="font-semibold">{formatToMMDDYYYY(cData.bachelors_grad_date || cData.bachelors_graduation_date)}</p></div>
                              <div><p className="text-muted-foreground mb-1 uppercase text-[9px] font-bold italic text-blue-600">Master's Graduation Date</p><p className="font-semibold">{formatToMMDDYYYY(cData.masters_grad_date || cData.masters_graduation_date)}</p></div>
                              <div><p className="text-muted-foreground mb-1 uppercase text-[9px] font-bold italic text-blue-600">First Entry US</p><p className="font-semibold">{formatToMMDDYYYY(cData.first_entry_us || cData.firstEntryUS)}</p></div>
                              <div><p className="text-muted-foreground mb-1 uppercase text-[9px] font-bold italic text-blue-600">OPT Start Date</p><p className="font-semibold">{formatToMMDDYYYY(cData.opt_start_date || cData.optStartDate)}</p></div>
                              <div><p className="text-muted-foreground mb-1 uppercase text-[9px] font-bold italic text-blue-600">Offer Submitted</p><Badge variant="outline" className="mt-1">{optOfferDisplay}</Badge></div>
                              {(optOfferVal === "yes" && (cData.offer_letter_url || cData.opt_offer_letter_url)) && (
                                <div>
                                  <p className="text-muted-foreground mb-1 uppercase text-[9px] font-bold italic text-blue-600">Offer Letter</p>
                                  <DocumentPreview
                                    url={cData.offer_letter_url || cData.opt_offer_letter_url}
                                    label="View attached letter"
                                    className="text-blue-600 underline font-semibold cursor-pointer mt-1 block"
                                  />
                                </div>
                              )}
                            </div>

                            {/* Job Portals - CRITICAL DATA */}
                            <div className="space-y-3">
                              <h4 className="text-[10px] font-bold uppercase tracking-widest text-destructive flex items-center gap-2">
                                <Shield className="h-3 w-3" /> Job Portal Credentials
                              </h4>
                              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                                {[
                                  { label: 'LinkedIn', id: 'linkedin_id', altId: 'linkedin_login_id', pw: 'linkedin_pass', altPw: 'linkedin_password' },
                                  { label: 'Indeed', id: 'indeed_id', altId: 'indeed_login_id', pw: 'indeed_pass', altPw: 'indeed_password' },
                                  { label: 'Dice', id: 'dice_id', altId: 'dice_login_id', pw: 'dice_pass', altPw: 'dice_password' },
                                  { label: 'Monster', id: 'monster_id', altId: 'monster_login_id', pw: 'monster_pass', altPw: 'monster_password' },
                                  { label: 'ZipRecruiter', id: 'ziprecruiter_id', altId: 'ziprecruiter_login_id', pw: 'ziprecruiter_pass', altPw: 'ziprecruiter_password' }
                                ].map(portal => {
                                  const username = cData[portal.id] || cData[portal.altId];
                                  const password = cData[portal.pw] || cData[portal.altPw];
                                  if (!username && !password) return null;
                                  return (
                                    <div key={portal.label} className="bg-white border rounded-lg p-3 flex flex-col justify-between min-h-[90px]">
                                      <div>
                                        <p className="font-bold text-[10px] text-muted-foreground mb-1.5">{portal.label}</p>
                                        <p className="text-[11px] truncate mb-1">Email/ID: <span className="font-medium">{username || "N/A"}</span></p>
                                      </div>
                                      <div className="flex items-center justify-between gap-1.5 pt-1.5 border-t border-neutral-100 mt-1.5">
                                        <p className="text-[11px] truncate flex-1">
                                          PW: <span className="font-mono bg-muted px-1.5 py-0.5 rounded font-medium">{password ? (showCredPasswords[`${v.id}_${portal.pw}`] ? password : "••••••••") : "N/A"}</span>
                                        </p>
                                        {password && (
                                          <Button
                                            variant="ghost"
                                            size="icon"
                                            type="button"
                                            className="h-6 w-6 hover:bg-neutral-100 text-muted-foreground/60 hover:text-secondary rounded-md"
                                            onClick={() => toggleCredPw(`${v.id}_${portal.pw}`)}
                                            title={showCredPasswords[`${v.id}_${portal.pw}`] ? "Hide password" : "Show password"}
                                          >
                                            {showCredPasswords[`${v.id}_${portal.pw}`] ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                                          </Button>
                                        )}
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>

                              {cData.other_platforms && (
                                <div className="mt-4 bg-white border rounded-lg p-3 text-xs">
                                  <p className="font-bold text-[10px] text-muted-foreground mb-2">Other Platform Accounts</p>
                                  <p className="whitespace-pre-wrap leading-relaxed">{cData.other_platforms}</p>
                                </div>
                              )}

                              {cData.custom_platforms && Array.isArray(cData.custom_platforms) && cData.custom_platforms.length > 0 && (
                                <div className="mt-4">
                                  <h4 className="text-[10px] font-bold uppercase tracking-widest text-amber-600 flex items-center gap-2 mb-3">
                                    <Shield className="h-3 w-3" /> Custom Platforms
                                  </h4>
                                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                                    {cData.custom_platforms.map((cp: any, idx: number) => (
                                      <div key={idx} className="bg-white border border-amber-200/50 rounded-lg p-3 flex flex-col justify-between min-h-[90px]">
                                        <div>
                                          <p className="font-bold text-[10px] text-amber-700 mb-1.5">{cp.platform_name || "Platform"}</p>
                                          <p className="text-[11px] truncate mb-1">Email/ID: <span className="font-medium">{cp.username_email || "N/A"}</span></p>
                                        </div>
                                        <div className="flex items-center justify-between gap-1.5 pt-1.5 border-t border-amber-100 mt-1.5">
                                          <p className="text-[11px] truncate flex-1">
                                            PW: <span className="font-mono bg-muted px-1.5 py-0.5 rounded font-medium">{cp.password ? (showCredPasswords[`${v.id}_cp_${idx}`] ? cp.password : "••••••••") : "N/A"}</span>
                                          </p>
                                          {cp.password && (
                                            <Button
                                              variant="ghost"
                                              size="icon"
                                              type="button"
                                              className="h-6 w-6 hover:bg-amber-50 text-amber-800/60 hover:text-amber-900 rounded-md"
                                              onClick={() => toggleCredPw(`${v.id}_cp_${idx}`)}
                                              title={showCredPasswords[`${v.id}_cp_${idx}`] ? "Hide password" : "Show password"}
                                            >
                                              {showCredPasswords[`${v.id}_cp_${idx}`] ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                                            </Button>
                                          )}
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              )}

                            </div>

                            {/* Preferences */}
                            <div className="grid gap-4 md:grid-cols-2">
                              <div className="bg-primary/5 p-3 rounded-lg">
                                <p className="text-[9px] font-bold uppercase text-primary mb-1">Preferred Roles</p>
                                <p className="text-xs font-medium">{cData.preferred_roles || cData.preferred_job_roles || cData.preferredRoles || "—"}</p>
                              </div>
                              <div className="bg-primary/5 p-3 rounded-lg">
                                <p className="text-[9px] font-bold uppercase text-primary mb-1">Preferred Locations</p>
                                <p className="text-xs font-medium">{cData.preferred_locations || cData.preferredLocations || "—"}</p>
                              </div>
                            </div>
                          </div>
                        </AccordionContent>
                      </AccordionItem>
                    )
                  })}
                </Accordion>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="daily-log" className="space-y-6">
          <Card className="border-none shadow-sm bg-card/60 overflow-hidden">
            <div className="h-1 bg-secondary w-full" />
            <CardHeader>
              <CardTitle className="text-base font-bold flex items-center gap-2"><ClipboardList className="h-5 w-5 text-secondary" /> Daily Submission Journal</CardTitle>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="grid gap-6 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label className="text-xs font-bold uppercase tracking-widest opacity-60">Total Applications Submitted Today *</Label>
                  <Input type="number" min="0" value={logCount} onChange={e => setLogCount(e.target.value)} placeholder="Enter count..." className="h-11 bg-background/50 border-border/50" />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs font-bold uppercase tracking-widest opacity-60">General Internal Notes</Label>
                  <Input value={logNotes} onChange={e => setLogNotes(e.target.value)} placeholder="Recruiter notes for today..." className="h-11 bg-background/50 border-border/50" />
                </div>
              </div>

              <Button
                variant="hero"
                className={`w-full h-12 text-sm font-bold tracking-tight rounded-2xl transition-all ${logCount ? 'bg-blue-600 hover:bg-blue-700 text-white shadow-xl shadow-blue-500/10' : 'bg-neutral-300 text-neutral-500 hover:bg-neutral-300 shadow-none pointer-events-none'}`}
                onClick={handleSubmitDailyLog}
                disabled={savingLog || !logCount}
              >
                {savingLog ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4 text-white" />}
                Submit Daily Record
              </Button>

              {/* Daily Log History */}
              {dailyLogs.length > 0 && (
                <div className="mt-8 pt-6 border-t border-border/50">
                  <h4 className="text-sm font-bold flex items-center gap-2 mb-4">
                    <History className="h-4 w-4 text-secondary" /> Journal History
                  </h4>
                  <div className="space-y-3">
                    {dailyLogs.map((log: any, idx: number) => (
                      <div key={idx} className="bg-muted/10 p-4 rounded-xl border border-border/40">
                        <div className="flex items-center justify-between mb-3">
                          <span className="text-[10px] uppercase font-bold text-muted-foreground">{formatDateTime(log.created_at || log.log_date)}</span>
                          <Badge variant="secondary" className="text-[9px] font-bold py-0.5 px-2">Total Applications Submitted Today: {log.total_applications_submitted_today}</Badge>
                        </div>
                        <div className="space-y-1">
                          <p className="text-[9px] font-bold uppercase tracking-widest opacity-40">Notes</p>
                          <p className="text-xs text-foreground font-medium">{log.notes || <span className="italic text-muted-foreground opacity-60">No notes provided.</span>}</p>
                        </div>
                      </div>
                    ))}
                    {dailyLogs.length > 5 && (
                      <div className="py-2 flex justify-center border-t border-border/10 bg-muted/5 group">
                        <ChevronDown className="h-4 w-4 text-muted-foreground/30 animate-bounce group-hover:text-secondary group-hover:opacity-100 transition-all" />
                      </div>
                    )}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="applications" className="space-y-4">
          <Card ref={submitJobAppCardRef} className="border-none shadow-sm bg-card/60">
            <CardHeader><CardTitle className="text-base font-bold">Submit Job Application</CardTitle></CardHeader>
            <CardContent className="space-y-6">
              <div className="space-y-4">
                <div className="flex items-center justify-between border-b pb-2 mb-2">
                  <h4 className="text-sm font-bold flex items-center gap-2">Jobs & URLs <span className="text-[11px] font-medium text-muted-foreground font-mono bg-muted px-2 py-0.5 rounded-full">{jobLinks.length}</span></h4>
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        const next = !showDiscoveryJobs;
                        setShowDiscoveryJobs(next);
                        if (next) {
                          setTimeout(() => {
                            discoveryJobsRef.current?.scrollIntoView({ behavior: "smooth" });
                          }, 100);
                        }
                      }}
                      className={cn(
                        "h-8 text-[11px] font-bold uppercase tracking-widest rounded-lg border transition-all flex items-center gap-1.5",
                        showDiscoveryJobs
                          ? "bg-secondary text-secondary-foreground border-secondary shadow-xs font-extrabold"
                          : "text-secondary hover:bg-secondary/5 border-secondary/20"
                      )}
                    >
                      <Compass className="mr-1 h-3.5 w-3.5" />
                      {showDiscoveryJobs ? "Hide Discovery Jobs" : "Discovery Jobs"}
                    </Button>
                    <Button variant="ghost" size="sm" onClick={addJobLink} className="h-8 text-[11px] font-bold uppercase tracking-widest text-secondary hover:bg-secondary/5 rounded-lg border border-secondary/20">
                      <Plus className="mr-1 h-3 w-3" /> Add Job Application Link
                    </Button>

                    <Popover open={optionsPopoverOpen} onOpenChange={setOptionsPopoverOpen}>
                      <PopoverTrigger asChild>
                        <Button
                          type="button"
                          variant="outline"
                          size="icon"
                          className={cn(
                            "h-8 w-8 rounded-lg border-secondary/20 text-muted-foreground hover:text-foreground transition-colors relative",
                            optionsPopoverOpen && "bg-secondary/10 text-secondary border-secondary/40",
                            hasActiveDefaults && "border-secondary text-secondary font-bold"
                          )}
                          title="Always Show Defaults"
                          aria-label="Always Show Defaults"
                        >
                          <SlidersHorizontal className="h-3.5 w-3.5" />
                          {hasActiveDefaults && (
                            <span className="absolute -top-1 -right-1 h-2 w-2 rounded-full bg-secondary ring-2 ring-background" />
                          )}
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent
                        align="end"
                        sideOffset={6}
                        className="w-[460px] max-w-[95vw] max-h-[85vh] overflow-y-auto p-4 space-y-3.5 bg-card/95 backdrop-blur-md shadow-2xl border-border/80 custom-scrollbar"
                        onInteractOutside={(e) => {
                          const target = e.target as HTMLElement;
                          if (target?.closest?.('[role="listbox"]') || target?.closest?.('[data-radix-popper-content-wrapper]')) {
                            e.preventDefault();
                          }
                        }}
                      >
                        {/* Header */}
                        <div className="flex items-center justify-between pb-2 border-b border-border/50">
                          <div>
                            <div className="flex items-center gap-2">
                              <h5 className="text-xs font-bold text-foreground">Always Show Fields</h5>
                              {hasActiveDefaults && (
                                <Badge variant="secondary" className="text-[9px] px-1.5 py-0 font-mono font-medium">
                                  {activeDefaultsCount} set
                                </Badge>
                              )}
                            </div>
                            <p className="text-[10px] text-muted-foreground">
                              Values entered here will automatically be pre-filled every time you click "+ Add Job Application Link". Default is blank.
                            </p>
                          </div>
                          {hasActiveDefaults && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={handleClearAlwaysShowDefaults}
                              className="h-7 text-[10px] text-destructive hover:bg-destructive/10 px-2 shrink-0 font-medium"
                            >
                              Reset to Blank
                            </Button>
                          )}
                        </div>

                        {/* All Application Link Fields (Default Blank) */}
                        <div className="space-y-3 pt-1">
                          {/* Company Name & Role Title */}
                          <div className="grid grid-cols-2 gap-2">
                            <div className="space-y-1">
                              <Label className="text-[10px] font-bold text-muted-foreground">Default Company Name</Label>
                              <Input
                                placeholder="Leave blank or enter..."
                                className="h-8 text-xs bg-background/50"
                                value={alwaysShowDefaults.company_name}
                                onChange={e => updateAlwaysShowDefault("company_name", e.target.value)}
                              />
                            </div>
                            <div className="space-y-1">
                              <Label className="text-[10px] font-bold text-muted-foreground">Default Role Title</Label>
                              <Input
                                placeholder="Leave blank or enter..."
                                className="h-8 text-xs bg-background/50"
                                value={alwaysShowDefaults.role_title}
                                onChange={e => updateAlwaysShowDefault("role_title", e.target.value)}
                              />
                            </div>
                          </div>

                          {/* Job Description */}
                          <div className="space-y-1">
                            <Label className="text-[10px] font-bold text-muted-foreground">Default Job Description</Label>
                            <Textarea
                              placeholder="Leave blank or enter default description matter..."
                              className="text-xs bg-background/50 min-h-[60px] max-h-24 resize-y"
                              value={alwaysShowDefaults.job_description}
                              onChange={e => updateAlwaysShowDefault("job_description", e.target.value)}
                            />
                          </div>

                          {/* Job Application Link */}
                          <div className="space-y-1">
                            <Label className="text-[10px] font-bold text-muted-foreground">Default Job Application Link</Label>
                            <Input
                              placeholder="https://... (leave blank or enter)"
                              className="h-8 text-xs bg-background/50"
                              value={alwaysShowDefaults.job_url}
                              onChange={e => updateAlwaysShowDefault("job_url", e.target.value)}
                            />
                          </div>

                          {/* Resume Link & Status */}
                          <div className="grid grid-cols-3 gap-2">
                            <div className="col-span-2 space-y-1">
                              <div className="flex items-center justify-between">
                                <Label className="text-[10px] font-bold text-muted-foreground">Default Resume Drive Link</Label>
                                {resumes.length > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => updateAlwaysShowDefault("resume_used", resumes[0].url)}
                                    className="text-[9px] text-secondary hover:underline"
                                  >
                                    Use Primary
                                  </button>
                                )}
                              </div>
                              <Input
                                placeholder="Google drive link of resume..."
                                className="h-8 text-[10px] font-bold bg-background/50"
                                value={alwaysShowDefaults.resume_used}
                                onChange={e => updateAlwaysShowDefault("resume_used", e.target.value)}
                              />
                            </div>
                            <div className="space-y-1">
                              <Label className="text-[10px] font-bold text-muted-foreground">Default Status</Label>
                              <Select
                                value={alwaysShowDefaults.status || "__BLANK__"}
                                onValueChange={v => updateAlwaysShowDefault("status", v === "__BLANK__" ? "" : v)}
                              >
                                <SelectTrigger className="h-8 text-[10px] font-bold bg-background/50">
                                  <SelectValue placeholder="Blank" />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="__BLANK__" className="text-xs text-muted-foreground">-- None (Blank) --</SelectItem>
                                  {JOB_STATUSES.map(s => <SelectItem key={s} value={s} className="text-xs">{s}</SelectItem>)}
                                </SelectContent>
                              </Select>
                            </div>
                          </div>

                          {/* Job Details: Employment Type, Experience Required, Work Mode */}
                          <div className="pt-2 border-t border-border/30 space-y-2">
                            <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                              Job Details
                            </p>
                            <div className="grid grid-cols-3 gap-2">
                              <div className="space-y-1">
                                <Select
                                  value={alwaysShowDefaults.employment_type || "__BLANK__"}
                                  onValueChange={v => updateAlwaysShowDefault("employment_type", v === "__BLANK__" ? "" : v)}
                                >
                                  <SelectTrigger className="h-8 text-[10px] bg-background/50">
                                    <SelectValue placeholder="Employment Type" />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="__BLANK__" className="text-xs text-muted-foreground">-- None (Blank) --</SelectItem>
                                    <SelectItem value="Full-Time" className="text-xs">Full-Time</SelectItem>
                                    <SelectItem value="Part-Time" className="text-xs">Part-Time</SelectItem>
                                    <SelectItem value="Contract" className="text-xs">Contract</SelectItem>
                                    <SelectItem value="Contract-to-Hire" className="text-xs">Contract-to-Hire</SelectItem>
                                    <SelectItem value="Internship" className="text-xs">Internship</SelectItem>
                                    <SelectItem value="W2" className="text-xs">W2</SelectItem>
                                    <SelectItem value="C2C" className="text-xs">C2C</SelectItem>
                                  </SelectContent>
                                </Select>
                              </div>
                              <div className="space-y-1">
                                <Select
                                  value={alwaysShowDefaults.experience_required || "__BLANK__"}
                                  onValueChange={v => updateAlwaysShowDefault("experience_required", v === "__BLANK__" ? "" : v)}
                                >
                                  <SelectTrigger className="h-8 text-[10px] bg-background/50">
                                    <SelectValue placeholder="Experience Required" />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="__BLANK__" className="text-xs text-muted-foreground">-- None (Blank) --</SelectItem>
                                    <SelectItem value="0–2 Years" className="text-xs">0–2 Years</SelectItem>
                                    <SelectItem value="2–5 Years" className="text-xs">2–5 Years</SelectItem>
                                    <SelectItem value="5+ Years" className="text-xs">5+ Years</SelectItem>
                                    <SelectItem value="Senior Level" className="text-xs">Senior Level</SelectItem>
                                  </SelectContent>
                                </Select>
                              </div>
                              <div className="space-y-1">
                                <Select
                                  value={alwaysShowDefaults.work_mode || "__BLANK__"}
                                  onValueChange={v => updateAlwaysShowDefault("work_mode", v === "__BLANK__" ? "" : v)}
                                >
                                  <SelectTrigger className="h-8 text-[10px] bg-background/50">
                                    <SelectValue placeholder="Work Mode" />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="__BLANK__" className="text-xs text-muted-foreground">-- None (Blank) --</SelectItem>
                                    <SelectItem value="Remote" className="text-xs">Remote</SelectItem>
                                    <SelectItem value="Hybrid" className="text-xs">Hybrid</SelectItem>
                                    <SelectItem value="Onsite" className="text-xs">Onsite</SelectItem>
                                  </SelectContent>
                                </Select>
                              </div>
                            </div>

                            {/* Location: City, State, Country (City and State hidden if Work Mode is Remote) */}
                            <div className={cn("grid gap-2", alwaysShowDefaults.work_mode === "Remote" ? "grid-cols-1" : "grid-cols-3")}>
                              {alwaysShowDefaults.work_mode !== "Remote" && (
                                <>
                                  <div className="space-y-1">
                                    <SuggestInput
                                      placeholder="Default City"
                                      className="h-8 text-[10px] bg-background/50"
                                      value={alwaysShowDefaults.city || ""}
                                      onChange={v => {
                                        updateAlwaysShowDefault("city", v);
                                        const matched = findStateForCity(v);
                                        if (matched && !alwaysShowDefaults.state) {
                                          updateAlwaysShowDefault("state", matched.code);
                                        }
                                        if (!alwaysShowDefaults.country) {
                                          updateAlwaysShowDefault("country", "United States");
                                        }
                                      }}
                                      suggestions={getCitiesForState(alwaysShowDefaults.state)}
                                    />
                                  </div>
                                  <div className="space-y-1">
                                    <SuggestInput
                                      placeholder="Default State"
                                      className="h-8 text-[10px] bg-background/50"
                                      value={alwaysShowDefaults.state || ""}
                                      onChange={v => {
                                        updateAlwaysShowDefault("state", v);
                                        if (!alwaysShowDefaults.country) {
                                          updateAlwaysShowDefault("country", "United States");
                                        }
                                      }}
                                      suggestions={US_STATE_OPTIONS}
                                    />
                                  </div>
                                </>
                              )}
                              <div className="space-y-1">
                                <SuggestInput
                                  placeholder="Default Country"
                                  className="h-8 text-[10px] bg-background/50"
                                  value={alwaysShowDefaults.country || ""}
                                  onChange={v => updateAlwaysShowDefault("country", v)}
                                  suggestions={RECOMMENDED_COUNTRIES}
                                  recommendedBadge="United States"
                                />
                              </div>
                            </div>

                            {/* Salary & Visa Eligibility */}
                            <div className="grid grid-cols-2 gap-2">
                              <div className="space-y-1">
                                <Input
                                  placeholder="Default Salary (e.g. $100,000)"
                                  inputMode="decimal"
                                  className="h-8 text-[10px] bg-background/50"
                                  value={alwaysShowDefaults.salary || ""}
                                  onKeyDown={handleSalaryKeyDown}
                                  onChange={e => updateAlwaysShowDefault("salary", formatSalaryAmount(e.target.value))}
                                />
                              </div>
                              <div className="space-y-1">
                                <Select
                                  value={alwaysShowDefaults.visa_eligibility || "__BLANK__"}
                                  onValueChange={v => updateAlwaysShowDefault("visa_eligibility", v === "__BLANK__" ? "" : v)}
                                >
                                  <SelectTrigger className="h-8 text-[10px] bg-background/50">
                                    <SelectValue placeholder="Visa Details" />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="__BLANK__" className="text-xs text-muted-foreground">-- None (Blank) --</SelectItem>
                                    <SelectItem value="H1B" className="text-xs">H1B</SelectItem>
                                    <SelectItem value="No filings history" className="text-xs">No filings history</SelectItem>
                                    <SelectItem value="OPT" className="text-xs">OPT</SelectItem>
                                    <SelectItem value="STEM OPT" className="text-xs">STEM OPT</SelectItem>
                                    <SelectItem value="H1B Transfer" className="text-xs">H1B Transfer</SelectItem>
                                    <SelectItem value="USC" className="text-xs">USC</SelectItem>
                                    <SelectItem value="Green Card" className="text-xs">Green Card</SelectItem>
                                    <SelectItem value="All Work Authorization" className="text-xs">All Work Authorization</SelectItem>
                                  </SelectContent>
                                </Select>
                              </div>
                            </div>
                          </div>
                        </div>

                        {/* Footer */}
                        <div className="flex items-center justify-between pt-2 border-t border-border/50 text-[10px]">
                          <span className="text-muted-foreground italic">
                            ✓ Auto-saved
                          </span>
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => setOptionsPopoverOpen(false)}
                            className="h-7 text-xs px-3"
                          >
                            Done
                          </Button>
                        </div>
                      </PopoverContent>
                    </Popover>
                  </div>
                </div>

                {jobLinks.length === 0 && (
                  <div className="p-8 text-center bg-muted/10 rounded-2xl border border-dashed border-border/50 text-xs text-muted-foreground italic">
                    Add specific job links that were submitted for more granular tracking.
                  </div>
                )}

                <div className="grid gap-4 lg:grid-cols-2">
                  {jobLinks.map((job, idx) => (
                    <motion.div initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} key={idx} className="rounded-2xl border border-border/50 p-4 bg-muted/5 space-y-3 relative group">
                      <Button variant="ghost" size="icon" className="absolute -top-2 -right-2 h-7 w-7 rounded-full bg-destructive/10 text-destructive hover:bg-destructive hover:text-white transition-colors shadow-xs" title="Remove application card" onClick={() => removeJobLink(idx)}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                      <div className="grid gap-3 grid-cols-2">
                        <div className="space-y-1">
                          <Input
                            placeholder="Company Name *"
                            className={cn("h-9 text-xs bg-background/50", jobLinkErrors[idx]?.company_name && "border-destructive focus-visible:ring-destructive")}
                            value={job.company_name}
                            onChange={e => updateJobLink(idx, "company_name", e.target.value)}
                          />
                          {jobLinkErrors[idx]?.company_name && (
                            <p className="text-[10px] text-destructive font-medium ml-1 animate-in fade-in slide-in-from-top-1">
                              {jobLinkErrors[idx].company_name}
                            </p>
                          )}
                        </div>
                        <div className="space-y-1">
                          <Input
                            placeholder="Role Title *"
                            className={cn("h-9 text-xs bg-background/50", jobLinkErrors[idx]?.role_title && "border-destructive focus-visible:ring-destructive")}
                            value={job.role_title}
                            onChange={e => updateJobLink(idx, "role_title", e.target.value)}
                          />
                          {jobLinkErrors[idx]?.role_title && (
                            <p className="text-[10px] text-destructive font-medium ml-1 animate-in fade-in slide-in-from-top-1">
                              {jobLinkErrors[idx].role_title}
                            </p>
                          )}
                        </div>
                      </div>
                      <div className="space-y-1">
                        <Textarea
                          placeholder="Job Description *"
                          className={cn("text-xs bg-background/50 min-h-[80px]", jobLinkErrors[idx]?.job_description && "border-destructive focus-visible:ring-destructive")}
                          value={job.job_description}
                          onChange={e => updateJobLink(idx, "job_description", e.target.value)}
                        />
                        {jobLinkErrors[idx]?.job_description && (
                          <p className="text-[10px] text-destructive font-medium ml-1 animate-in fade-in slide-in-from-top-1">
                            {jobLinkErrors[idx].job_description}
                          </p>
                        )}
                      </div>
                      <div className="space-y-1">
                        <div className="relative">
                          <Input
                            placeholder="Job Application Link *"
                            className={cn("h-9 text-xs bg-background/50 pr-8", jobLinkErrors[idx]?.job_url && "border-destructive focus-visible:ring-destructive")}
                            value={job.job_url}
                            onChange={e => updateJobLink(idx, "job_url", e.target.value)}
                          />
                          <Button variant="ghost" size="icon" className="absolute right-1 top-1/2 -translate-y-1/2 h-6 w-6 text-secondary" onClick={() => handleFetchJobDetails(idx)} disabled={fetchingJob[idx]}>
                            {fetchingJob[idx] ? <Loader2 className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                          </Button>
                        </div>
                        {jobLinkErrors[idx]?.job_url && (
                          <p className="text-[10px] text-destructive font-medium ml-1 animate-in fade-in slide-in-from-top-1">
                            {jobLinkErrors[idx].job_url}
                          </p>
                        )}
                      </div>
                      <div className="space-y-1">
                        <div className="flex items-start gap-3">
                          <div className="space-y-1 flex-1">
                            <Input
                              placeholder="Add google drive link of resume *"
                              className={cn("h-9 text-[10px] font-bold bg-background/50", jobLinkErrors[idx]?.resume_used && "border-destructive focus-visible:ring-destructive")}
                              value={job.resume_used}
                              onChange={e => updateJobLink(idx, "resume_used", e.target.value)}
                            />
                            {jobLinkErrors[idx]?.resume_used && (
                              <p className="text-[10px] text-destructive font-medium ml-1 animate-in fade-in slide-in-from-top-1">
                                {jobLinkErrors[idx].resume_used}
                              </p>
                            )}
                          </div>
                          <Select value={job.status} onValueChange={v => updateJobLink(idx, "status", v)}>
                            <SelectTrigger className="w-36 h-9 text-[10px] font-bold bg-background/50"><SelectValue /></SelectTrigger>
                            <SelectContent>
                              {JOB_STATUSES.map(s => <SelectItem key={s} value={s} className="text-xs">{s}</SelectItem>)}
                            </SelectContent>
                          </Select>
                        </div>
                      </div>

                      {/* Job Details (Mandatory) */}
                      <div className="pt-2 border-t border-border/30 space-y-2.5">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-foreground flex items-center gap-1">
                          Job Details
                        </p>
                        <div className="grid grid-cols-3 gap-2">
                          <div className="space-y-1">
                            <Select value={job.employment_type || ""} onValueChange={v => updateJobLink(idx, "employment_type", v)}>
                              <SelectTrigger className={cn("h-8 text-[10px] bg-background/50", jobLinkErrors[idx]?.employment_type && "border-destructive text-destructive")}>
                                <SelectValue placeholder="Employment Type *" />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="Full-Time" className="text-xs">Full-Time</SelectItem>
                                <SelectItem value="Part-Time" className="text-xs">Part-Time</SelectItem>
                                <SelectItem value="Contract" className="text-xs">Contract</SelectItem>
                                <SelectItem value="Contract-to-Hire" className="text-xs">Contract-to-Hire</SelectItem>
                                <SelectItem value="Internship" className="text-xs">Internship</SelectItem>
                                <SelectItem value="W2" className="text-xs">W2</SelectItem>
                                <SelectItem value="C2C" className="text-xs">C2C</SelectItem>
                              </SelectContent>
                            </Select>
                            {jobLinkErrors[idx]?.employment_type && (
                              <p className="text-[9px] text-destructive font-medium ml-1">{jobLinkErrors[idx].employment_type}</p>
                            )}
                          </div>
                          <div className="space-y-1">
                            <Select value={job.experience_required || ""} onValueChange={v => updateJobLink(idx, "experience_required", v)}>
                              <SelectTrigger className={cn("h-8 text-[10px] bg-background/50", jobLinkErrors[idx]?.experience_required && "border-destructive text-destructive")}>
                                <SelectValue placeholder="Experience Required *" />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="0–2 Years" className="text-xs">0–2 Years</SelectItem>
                                <SelectItem value="2–5 Years" className="text-xs">2–5 Years</SelectItem>
                                <SelectItem value="5+ Years" className="text-xs">5+ Years</SelectItem>
                                <SelectItem value="Senior Level" className="text-xs">Senior Level</SelectItem>
                              </SelectContent>
                            </Select>
                            {jobLinkErrors[idx]?.experience_required && (
                              <p className="text-[9px] text-destructive font-medium ml-1">{jobLinkErrors[idx].experience_required}</p>
                            )}
                          </div>
                          <div className="space-y-1">
                            <Select value={job.work_mode || ""} onValueChange={v => updateJobLink(idx, "work_mode", v)}>
                              <SelectTrigger className={cn("h-8 text-[10px] bg-background/50", jobLinkErrors[idx]?.work_mode && "border-destructive text-destructive")}>
                                <SelectValue placeholder="Work Mode *" />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="Remote" className="text-xs">Remote</SelectItem>
                                <SelectItem value="Hybrid" className="text-xs">Hybrid</SelectItem>
                                <SelectItem value="Onsite" className="text-xs">Onsite</SelectItem>
                              </SelectContent>
                            </Select>
                            {jobLinkErrors[idx]?.work_mode && (
                              <p className="text-[9px] text-destructive font-medium ml-1">{jobLinkErrors[idx].work_mode}</p>
                            )}
                          </div>
                        </div>
                        <div className={cn("grid gap-2", job.work_mode === "Remote" ? "grid-cols-1" : "grid-cols-3")}>
                          {job.work_mode !== "Remote" && (
                            <>
                              <div className="space-y-1">
                                <SuggestInput
                                  placeholder="City *"
                                  className="h-8 text-[10px] bg-background/50"
                                  value={job.city || ""}
                                  onChange={v => {
                                    updateJobLink(idx, "city", v);
                                    const matched = findStateForCity(v);
                                    if (matched && !job.state) {
                                      updateJobLink(idx, "state", matched.code);
                                    }
                                    if (!job.country) {
                                      updateJobLink(idx, "country", "United States");
                                    }
                                  }}
                                  onSelectOption={v => {
                                    const matched = findStateForCity(v);
                                    if (matched && !job.state) {
                                      updateJobLink(idx, "state", matched.code);
                                    }
                                    if (!job.country) {
                                      updateJobLink(idx, "country", "United States");
                                    }
                                  }}
                                  suggestions={getCitiesForState(job.state)}
                                  hasError={!!jobLinkErrors[idx]?.city}
                                />
                                {jobLinkErrors[idx]?.city && (
                                  <p className="text-[9px] text-destructive font-medium ml-1">{jobLinkErrors[idx].city}</p>
                                )}
                              </div>
                              <div className="space-y-1">
                                <SuggestInput
                                  placeholder="State *"
                                  className="h-8 text-[10px] bg-background/50"
                                  value={job.state || ""}
                                  onChange={v => {
                                    updateJobLink(idx, "state", v);
                                    if (!job.country) {
                                      updateJobLink(idx, "country", "United States");
                                    }
                                  }}
                                  suggestions={US_STATE_OPTIONS}
                                  hasError={!!jobLinkErrors[idx]?.state}
                                />
                                {jobLinkErrors[idx]?.state && (
                                  <p className="text-[9px] text-destructive font-medium ml-1">{jobLinkErrors[idx].state}</p>
                                )}
                              </div>
                            </>
                          )}
                          <div className="space-y-1">
                            <SuggestInput
                              placeholder="Country *"
                              className="h-8 text-[10px] bg-background/50"
                              value={job.country || ""}
                              onChange={v => updateJobLink(idx, "country", v)}
                              suggestions={RECOMMENDED_COUNTRIES}
                              recommendedBadge="United States"
                              hasError={!!jobLinkErrors[idx]?.country}
                            />
                            {jobLinkErrors[idx]?.country && (
                              <p className="text-[9px] text-destructive font-medium ml-1">{jobLinkErrors[idx].country}</p>
                            )}
                          </div>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <div className="space-y-1">
                            <Input
                              placeholder="Salary Amount (e.g. $100,000) *"
                              inputMode="decimal"
                              className={cn("h-8 text-[10px] bg-background/50", jobLinkErrors[idx]?.salary && "border-destructive focus-visible:ring-destructive")}
                              value={job.salary || ""}
                              onKeyDown={handleSalaryKeyDown}
                              onChange={e => updateJobLink(idx, "salary", formatSalaryAmount(e.target.value))}
                            />
                            {jobLinkErrors[idx]?.salary && (
                              <p className="text-[9px] text-destructive font-medium ml-1">{jobLinkErrors[idx].salary}</p>
                            )}
                          </div>
                          <div className="space-y-1">
                            <Select value={job.visa_eligibility || ""} onValueChange={v => updateJobLink(idx, "visa_eligibility", v)}>
                              <SelectTrigger className={cn("h-8 text-[10px] bg-background/50", jobLinkErrors[idx]?.visa_eligibility && "border-destructive text-destructive")}>
                                <SelectValue placeholder="Visa Details *" />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="H1B" className="text-xs">H1B</SelectItem>
                                <SelectItem value="No filings history" className="text-xs">No filings history</SelectItem>
                                <SelectItem value="OPT" className="text-xs">OPT</SelectItem>
                                <SelectItem value="STEM OPT" className="text-xs">STEM OPT</SelectItem>
                                <SelectItem value="USC" className="text-xs">USC</SelectItem>
                                <SelectItem value="Green Card" className="text-xs">Green Card</SelectItem>
                              </SelectContent>
                            </Select>
                            {jobLinkErrors[idx]?.visa_eligibility && (
                              <p className="text-[9px] text-destructive font-medium ml-1">{jobLinkErrors[idx].visa_eligibility}</p>
                            )}
                          </div>
                        </div>
                      </div>
                      {jobLinks.length > 3 && (
                        <div className="py-2 flex justify-center border-t border-border/10 bg-muted/5 group">
                          <ChevronDown className="h-4 w-4 text-muted-foreground/30 animate-bounce group-hover:text-secondary group-hover:opacity-100 transition-all" />
                        </div>
                      )}
                    </motion.div>
                  ))}
                </div>
              </div>

              <Button
                variant="hero"
                className={`w-full h-12 text-sm font-bold tracking-tight rounded-2xl transition-all ${jobLinks.length > 0 ? 'bg-blue-600 hover:bg-blue-700 text-white shadow-xl shadow-blue-500/10' : 'bg-neutral-300 text-neutral-500 hover:bg-neutral-300 shadow-none pointer-events-none'}`}
                onClick={handleSubmitJobApplication}
                disabled={savingLog || jobLinks.length === 0}
              >
                {savingLog ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4 text-white" />}
                Submit Job Application
              </Button>
            </CardContent>
          </Card>

          {/* Discovered Jobs Section for this Candidate (Before Submission Pipeline) */}
          {showDiscoveryJobs && (
            <div ref={discoveryJobsRef} className="mt-6">
              <CandidateDiscoveryJobsSection
                candidateId={candidateId}
                candidate={candidate}
                roles={roles}
                jobPostings={jobPostings}
                resumes={resumes}
                alwaysShowDefaults={alwaysShowDefaults}
                onUpdateJobStatus={handleUpdateJobStatus}
                onRefreshApplications={fetchAll}
                onMovedToPipeline={handleJobMovedToPipeline}
                onClose={() => setShowDiscoveryJobs(false)}
              />
            </div>
          )}

          <Card ref={submissionPipelineRef} id="submission-pipeline-card" className="border-none shadow-sm bg-card/60 mt-6">
            <CardHeader className="pb-3 px-6 pt-5 border-b border-border/40">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div>
                  <CardTitle className="text-base font-bold flex items-center gap-2">
                    <Briefcase className="h-4 w-4 text-primary" />
                    Submission Pipeline
                  </CardTitle>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Track and export submitted applications for this candidate
                  </p>
                </div>
                <Button
                  type="button"
                  variant="default"
                  size="sm"
                  onClick={() => {
                    if (appFromDate) setDownloadFromDate(appFromDate);
                    if (appToDate) setDownloadToDate(appToDate);
                    setDownloadDialogOpen(true);
                  }}
                  className="h-9 px-4 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl shadow-sm flex items-center gap-2 transition-all cursor-pointer w-fit"
                >
                  <Download className="h-4 w-4" />
                  Download Applications
                </Button>
              </div>
            </CardHeader>
            <CardContent className="p-0">
              <div className="px-6 pt-4 pb-2">
                <div className="grid gap-3 grid-cols-1 sm:grid-cols-2 md:grid-cols-5 mb-4 items-end">
                  <div className="space-y-1">
                    <Label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Search by Role</Label>
                    <div className="relative">
                      <Briefcase className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground/60 pointer-events-none" />
                      <Input
                        placeholder="e.g. Frontend"
                        value={appSearchRole}
                        onChange={(e) => setAppSearchRole(e.target.value)}
                        className="pl-8 pr-8 h-8 text-[11px] bg-muted/30 border-border/60 focus:bg-background transition-colors w-full"
                      />
                      {appSearchRole && (
                        <button
                          onClick={() => setAppSearchRole("")}
                          className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground/50 hover:text-muted-foreground transition-colors"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="space-y-1">
                    <Label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Search by Company</Label>
                    <div className="relative">
                      <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground/60 pointer-events-none" />
                      <Input
                        placeholder="e.g. Google"
                        value={appSearchCompany}
                        onChange={(e) => setAppSearchCompany(e.target.value)}
                        className="pl-8 pr-8 h-8 text-[11px] bg-muted/30 border-border/60 focus:bg-background transition-colors w-full"
                      />
                      {appSearchCompany && (
                        <button
                          onClick={() => setAppSearchCompany("")}
                          className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground/50 hover:text-muted-foreground transition-colors"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="space-y-1">
                    <Label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">From Date</Label>
                    <DatePicker
                      value={appFromDate}
                      onChange={appFromDate => setAppFromDate(appFromDate)}
                      placeholder="MM-DD-YYYY"
                      formatStr="MM-dd-yyyy"
                      className="h-8 text-[11px] bg-muted/30 border-border/60 focus:bg-background transition-colors font-semibold w-full"
                    />
                  </div>

                  <div className="space-y-1">
                    <Label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">To Date</Label>
                    <DatePicker
                      value={appToDate}
                      onChange={appToDate => setAppToDate(appToDate)}
                      placeholder="MM-DD-YYYY"
                      formatStr="MM-dd-yyyy"
                      className="h-8 text-[11px] bg-muted/30 border-border/60 focus:bg-background transition-colors font-semibold w-full"
                    />
                  </div>

                  <div className="space-y-1">
                    <Label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Actions</Label>
                    <Select value={appActionFilter} onValueChange={setAppActionFilter}>
                      <SelectTrigger className="h-8 text-[11px] bg-muted/30 border-border/60 focus:bg-background transition-colors w-full">
                        <SelectValue placeholder="All Actions" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all" className="text-xs">All Actions</SelectItem>
                        <SelectItem value="applied" className="text-xs">Applied</SelectItem>
                        <SelectItem value="screening" className="text-xs">Screening</SelectItem>
                        <SelectItem value="screening_scheduled" className="text-xs">Screening Scheduled</SelectItem>
                        <SelectItem value="interview" className="text-xs">Interview</SelectItem>
                        <SelectItem value="interview_scheduled" className="text-xs">Interview Scheduled</SelectItem>
                        <SelectItem value="offer" className="text-xs">Offer</SelectItem>
                        <SelectItem value="rejected" className="text-xs">Rejected</SelectItem>
                        <SelectItem value="no_response" className="text-xs">No Response</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                {(appSearchRole || appSearchCompany || appFromDate || appToDate || (appActionFilter && appActionFilter !== "all")) && (
                  <div className="flex items-center justify-between pb-2 text-xs text-muted-foreground border-b border-border/30 mb-2">
                    <span className="text-[11px]">
                      Filtered <strong>{filteredJobPostings.length}</strong> of <strong>{jobPostings.length}</strong> applications
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setAppSearchRole("");
                        setAppSearchCompany("");
                        setAppFromDate("");
                        setAppToDate("");
                        setAppActionFilter("all");
                      }}
                      className="h-6 px-2 text-[11px] font-semibold text-rose-600 hover:text-rose-700 hover:bg-rose-50 cursor-pointer"
                    >
                      <X className="h-3 w-3 mr-1" />
                      Reset Filters
                    </Button>
                  </div>
                )}
              </div>
              <DataTable
                data={filteredJobPostings}
                isLoading={loading}
                emptyMessage="No applications recorded in the system."
                columns={[
                  {
                    header: "ID",
                    className: "pl-6 py-4",
                    render: (j: any) => (
                      <span className="text-[10px] font-bold bg-muted px-1.5 py-0.5 rounded text-muted-foreground uppercase whitespace-nowrap">
                        {`HYRSUB${j.id.toString().slice(-6).toUpperCase()}`}
                      </span>
                    )
                  },
                  {
                    header: "Company Name",
                    className: "px-6 py-4",
                    render: (j: any) => (
                      <span className="font-bold text-sm tracking-tight">{j.company_name || "—"}</span>
                    )
                  },
                  {
                    header: "Role Title",
                    className: "px-6 py-4",
                    render: (j: any) => (
                      <span className="text-sm font-medium">{j.role_title || "—"}</span>
                    )
                  },
                  {
                    header: "Employment Type",
                    className: "px-2 py-3 whitespace-nowrap",
                    render: (j: any) => {
                      const val = formatEmploymentType(j.employment_type);
                      return (
                        <span className="bg-blue-50 text-blue-700 px-2.5 py-1 rounded-md border border-blue-200/60 font-semibold text-xs">
                          {val}
                        </span>
                      );
                    }
                  },
                  {
                    header: "Experience Required",
                    className: "px-2 py-3 whitespace-nowrap",
                    render: (j: any) => {
                      const val = j.experience_required;
                      const isNotSpecified = !val || val.toLowerCase() === "not specified" || val.toLowerCase() === "none";
                      return (
                        <span className={cn(
                          "px-2.5 py-1 rounded-md border font-semibold text-xs whitespace-nowrap",
                          isNotSpecified
                            ? "bg-slate-50 text-slate-500 border-slate-200"
                            : "bg-purple-50 text-purple-700 border-purple-200/60"
                        )}>
                          {isNotSpecified ? "Not Specified" : val}
                        </span>
                      );
                    }
                  },
                  {
                    header: "Work Mode",
                    className: "px-2 py-3 whitespace-nowrap",
                    render: (j: any) => {
                      const val = formatWorkMode(j.work_mode);
                      const isRemote = val === "Remote";
                      const isHybrid = val === "Hybrid";
                      return (
                        <span className={cn(
                          "px-2.5 py-1 rounded-md border font-semibold text-xs whitespace-nowrap",
                          isRemote
                            ? "bg-blue-50 text-blue-700 border-blue-200/60"
                            : isHybrid
                            ? "bg-amber-50 text-amber-700 border-amber-200/60"
                            : "bg-emerald-50 text-emerald-700 border-emerald-200/60"
                        )}>
                          {val}
                        </span>
                      );
                    }
                  },
                  {
                    header: "City",
                    className: "px-2 py-3 whitespace-nowrap text-xs font-medium text-foreground",
                    render: (j: any) => j.city || <span className="text-muted-foreground">—</span>
                  },
                  {
                    header: "State",
                    className: "px-2 py-3 whitespace-nowrap text-xs font-medium text-foreground",
                    render: (j: any) => j.state || <span className="text-muted-foreground">—</span>
                  },
                  {
                    header: "Country",
                    className: "px-2 py-3 whitespace-nowrap text-xs font-medium text-foreground",
                    render: (j: any) => j.country || "United States"
                  },
                  {
                    header: "Salary",
                    className: "px-2 py-3 whitespace-nowrap text-xs font-bold text-foreground",
                    render: (j: any) => formatSalaryDisplay(j)
                  },
                  {
                    header: "Visa Details",
                    className: "px-2 py-3 whitespace-nowrap",
                    render: (j: any) => {
                      const val = formatVisaDetails(j.visa_eligibility);
                      const isH1B = val === "H1B";
                      return (
                        <span className={cn(
                          "px-2.5 py-1 rounded-md border font-semibold text-xs",
                          isH1B ? "bg-amber-50 text-amber-800 border-amber-200/60" : "bg-slate-50 text-slate-600 border-slate-200"
                        )}>
                          {val}
                        </span>
                      );
                    }
                  },
                  {
                    header: "Job Description",
                    className: "px-6 py-4",
                    render: (j: any) => (
                      <JobDescriptionCell
                        company={j.company_name}
                        role={j.role_title}
                        description={j.job_description}
                        job={j}
                        onReadMore={handleOpenDescription}
                      />
                    )
                  },
                  {
                    header: "Job Link",
                    className: "px-6 py-4",
                    render: (j: any) => (
                      j.job_url ? (
                        <DocumentPreview
                          url={j.job_url}
                          label="View Job"
                          className="inline-flex items-center gap-1 text-xs text-secondary hover:underline cursor-pointer font-semibold"
                        />
                      ) : "—"
                    )
                  },
                  {
                    header: "Application Status",
                    className: "px-6 py-4",
                    render: (j: any) => (
                      <Select value={(j.application_status || j.status || "").toLowerCase().replace(/ /g, "_")} onValueChange={(v) => handleUpdateJobStatus(j.id, v)}>
                        <SelectTrigger className="w-40 h-8 text-[11px] font-bold border-none bg-muted/50 focus-visible:ring-0">
                          <SelectValue placeholder="Update status" />
                        </SelectTrigger>
                        <SelectContent>
                          {JOB_STATUSES.map(s => <SelectItem key={s} value={s.toLowerCase().replace(/ /g, "_")} className="text-xs">{s}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    )
                  },
                  {
                    header: "Resume Used",
                    className: "px-6 py-4",
                    render: (j: any) => {
                      const isUrl = j.resume_used?.startsWith('http');
                      const resumeName = isUrl ? (resumes.find(r => r.url === j.resume_used)?.label || "View Resume") : (j.resume_used || "Standard");
                      return isUrl ? (
                        <DocumentPreview url={j.resume_used} label={resumeName} className="text-[11px] font-bold" />
                      ) : (
                        <span className="text-xs font-mono opacity-80">{resumeName}</span>
                      );
                    }
                  },
                  {
                    header: "Logged Date & Time",
                    className: "px-6 py-4 text-right pr-6 whitespace-nowrap",
                    render: (j: any) => <span className="text-[11px] text-muted-foreground font-medium">{formatDateTime(j.created_at || j.log_date)}</span>
                  },
                  {
                    header: "Actions",
                    className: "px-4 py-3 text-center whitespace-nowrap sticky right-0 bg-background shadow-xs",
                    render: (j: any) => {
                      const status = (j.application_status || j.status || "").toLowerCase();
                      const isExpired = status === "expired";
                      const isRejected = status === "rejected";
                      return (
                        <div className="flex items-center justify-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                          {/* Quick Edit Button */}
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              e.preventDefault();
                              handleOpenEditJob(j);
                            }}
                            className="h-7 px-2.5 text-xs font-semibold text-blue-700 border-blue-200 bg-blue-50/80 hover:bg-blue-100 flex items-center gap-1 cursor-pointer"
                            title="Edit application details"
                          >
                            <Pencil className="h-3 w-3" />
                            Edit
                          </Button>

                          {/* Dropdown Menu for Expire, Reject, Delete */}
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={(e) => e.stopPropagation()}
                                className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground border-border/60 bg-muted/20 hover:bg-muted/60 cursor-pointer"
                                title="More actions"
                              >
                                <MoreHorizontal className="h-3.5 w-3.5" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="bg-popover rounded-xl shadow-lg border border-border p-1 min-w-[160px] z-50">
                              <DropdownMenuItem
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleOpenEditJob(j);
                                }}
                                className="text-xs font-medium text-slate-700 hover:bg-blue-50 hover:text-blue-900 rounded-lg cursor-pointer px-2.5 py-1.5 flex items-center gap-2"
                              >
                                <Pencil className="h-3.5 w-3.5 text-blue-600" />
                                Edit Details
                              </DropdownMenuItem>

                              {!isExpired && (
                                <DropdownMenuItem
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleMarkExpired(j);
                                  }}
                                  className="text-xs font-medium text-rose-700 hover:bg-rose-50 rounded-lg cursor-pointer px-2.5 py-1.5 flex items-center gap-2"
                                >
                                  <Ban className="h-3.5 w-3.5 text-rose-600" />
                                  Mark Expired
                                </DropdownMenuItem>
                              )}

                              {!isRejected && (
                                <DropdownMenuItem
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleRejectJob(j);
                                  }}
                                  className="text-xs font-medium text-amber-700 hover:bg-amber-50 rounded-lg cursor-pointer px-2.5 py-1.5 flex items-center gap-2"
                                >
                                  <XCircle className="h-3.5 w-3.5 text-amber-600" />
                                  Reject Application
                                </DropdownMenuItem>
                              )}

                              <DropdownMenuItem
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setDeleteJobTarget(j);
                                }}
                                className="text-xs font-semibold text-destructive hover:bg-destructive/10 rounded-lg cursor-pointer px-2.5 py-1.5 flex items-center gap-2"
                              >
                                <Trash2 className="h-3.5 w-3.5 text-destructive" />
                                Delete Application
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </div>
                      );
                    }
                  }
                ]}
              />
              {filteredJobPostings.length > 5 && (
                <div className="py-2 flex justify-center border-t border-border/10 bg-muted/5 group">
                  <ChevronDown className="h-4 w-4 text-muted-foreground/30 animate-bounce group-hover:text-secondary group-hover:opacity-100 transition-all" />
                </div>
              )}
            </CardContent>

          </Card>
        </TabsContent>

        <TabsContent value="interviews">
          <RecruiterInterviewsTab
            candidateId={candidateId}
            candidateUserId={candidate.user_id}
            candidate={candidate}
            onRefresh={() => fetchAll(false)}
          />
        </TabsContent>

        <TabsContent value="messages">
          <ChatTab candidateId={candidateId} />
        </TabsContent>

        <TabsContent value="audit">
          <AdminAuditTab targetId={candidateId} />
        </TabsContent>
      </Tabs>

      <Dialog open={!!activeJobDesc} onOpenChange={(open) => !open && setActiveJobDesc(null)}>
        <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto bg-card rounded-2xl p-6 shadow-2xl border border-border/50">
          <DialogHeader className="border-b border-border/10 pb-4">
            <DialogTitle className="text-lg font-bold flex flex-col gap-1 text-left">
              <span className="text-muted-foreground text-xs uppercase tracking-wider">Job Details</span>
              <span className="text-card-foreground">{activeJobDesc?.role}</span>
              <span className="text-primary text-sm font-medium">{activeJobDesc?.company}</span>
            </DialogTitle>
          </DialogHeader>

          {/* Job Details Meta Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 py-3 border-b border-border/10 text-xs">
            <div>
              <p className="text-[10px] uppercase font-bold text-muted-foreground">Employment Type</p>
              <p className="font-semibold text-foreground">{activeJobDesc?.employment_type || "Full-Time"}</p>
            </div>
            <div>
              <p className="text-[10px] uppercase font-bold text-muted-foreground">Experience Required</p>
              <p className="font-semibold text-foreground">{activeJobDesc?.experience_required || "0–2 Years"}</p>
            </div>
            <div>
              <p className="text-[10px] uppercase font-bold text-muted-foreground">Work Mode</p>
              <p className="font-semibold text-foreground">{activeJobDesc?.work_mode || "Onsite"}</p>
            </div>
            <div>
              <p className="text-[10px] uppercase font-bold text-muted-foreground">Location</p>
              <p className="font-semibold text-foreground">{activeJobDesc?.location || "United States"}</p>
            </div>
            <div>
              <p className="text-[10px] uppercase font-bold text-muted-foreground">Salary</p>
              <p className="font-semibold text-foreground">{formatSalaryDisplay(activeJobDesc?.salary)}</p>
            </div>
            <div>
              <p className="text-[10px] uppercase font-bold text-muted-foreground">Visa Details</p>
              <p className="font-semibold text-foreground">{formatVisaDetails(activeJobDesc?.visa_eligibility)}</p>
            </div>
          </div>

          <div className="mt-4 space-y-1">
            <p className="text-[10px] uppercase font-bold text-muted-foreground">Job Description</p>
            <div className="text-sm whitespace-pre-wrap leading-relaxed text-muted-foreground max-h-[45vh] overflow-y-auto pr-2">
              {activeJobDesc?.description}
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Edit Job Application Modal */}
      <Dialog open={editJobDialogOpen} onOpenChange={setEditJobDialogOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto p-6 bg-background rounded-2xl border border-border">
          <DialogHeader>
            <DialogTitle className="text-lg font-bold flex items-center gap-2">
              <Pencil className="h-5 w-5 text-blue-600" />
              Edit Job Application
            </DialogTitle>
          </DialogHeader>

          <div className="space-y-4 pt-2">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label className="text-xs font-bold">Role Title *</Label>
                <Input
                  value={editJobForm.role_title}
                  onChange={(e) => setEditJobForm({ ...editJobForm, role_title: e.target.value })}
                  placeholder="e.g. Senior Frontend Engineer"
                  className="h-9 text-xs"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-bold">Company Name *</Label>
                <Input
                  value={editJobForm.company_name}
                  onChange={(e) => setEditJobForm({ ...editJobForm, company_name: e.target.value })}
                  placeholder="e.g. Google"
                  className="h-9 text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs font-bold">Employment Type</Label>
                <Select value={editJobForm.employment_type} onValueChange={(v) => setEditJobForm({ ...editJobForm, employment_type: v })}>
                  <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {["Full-Time", "Part-Time", "Contract", "Contract-to-Hire", "Internship", "W2", "C2C"].map((t) => (
                      <SelectItem key={t} value={t} className="text-xs">{t}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-bold">Experience Required</Label>
                <Select value={editJobForm.experience_required} onValueChange={(v) => setEditJobForm({ ...editJobForm, experience_required: v })}>
                  <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {["0–2 Years", "2–5 Years", "5+ Years", "Senior Level", "Lead / Staff"].map((e) => (
                      <SelectItem key={e} value={e} className="text-xs">{e}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-bold">Work Mode</Label>
                <Select value={editJobForm.work_mode} onValueChange={(v) => setEditJobForm({ ...editJobForm, work_mode: v })}>
                  <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {["Remote", "Hybrid", "Onsite"].map((w) => (
                      <SelectItem key={w} value={w} className="text-xs">{w}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className={cn("grid gap-3", editJobForm.work_mode === "Remote" ? "grid-cols-1" : "grid-cols-1 sm:grid-cols-3")}>
              {editJobForm.work_mode !== "Remote" && (
                <>
                  <div className="space-y-1.5">
                    <Label className="text-xs font-bold">City</Label>
                    <SuggestInput
                      value={editJobForm.city}
                      onChange={(v) => {
                        setEditJobForm((prev: any) => {
                          const copy = { ...prev, city: v };
                          const matched = findStateForCity(v);
                          if (matched && !copy.state) copy.state = matched.code;
                          if (!copy.country) copy.country = "United States";
                          return copy;
                        });
                      }}
                      suggestions={getCitiesForState(editJobForm.state)}
                      placeholder="San Francisco"
                      className="h-9 text-xs"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs font-bold">State</Label>
                    <SuggestInput
                      value={editJobForm.state}
                      onChange={(v) => {
                        setEditJobForm((prev: any) => ({
                          ...prev,
                          state: v,
                          country: prev.country || "United States",
                        }));
                      }}
                      suggestions={US_STATE_OPTIONS}
                      placeholder="CA"
                      className="h-9 text-xs"
                    />
                  </div>
                </>
              )}
              <div className="space-y-1.5">
                <Label className="text-xs font-bold">Country</Label>
                <SuggestInput
                  value={editJobForm.country}
                  onChange={(v) => setEditJobForm({ ...editJobForm, country: v })}
                  suggestions={RECOMMENDED_COUNTRIES}
                  recommendedBadge="United States"
                  placeholder="United States"
                  className="h-9 text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label className="text-xs font-bold">Salary / Pay ($)</Label>
                  {editJobForm.salary && editJobForm.salary.toLowerCase() !== "not disclosed" ? (
                    <button
                      type="button"
                      onClick={() => setEditJobForm({ ...editJobForm, salary: "Not Disclosed" })}
                      className="text-[10px] text-blue-600 hover:underline font-medium"
                    >
                      Set as Not Disclosed
                    </button>
                  ) : null}
                </div>
                <Input
                  inputMode="decimal"
                  value={editJobForm.salary}
                  onKeyDown={handleSalaryKeyDown}
                  onChange={(e) => setEditJobForm({ ...editJobForm, salary: formatSalaryAmount(e.target.value) })}
                  placeholder="$120,000 or Not Disclosed"
                  className="h-9 text-xs"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-bold">Visa Details</Label>
                <Select value={editJobForm.visa_eligibility} onValueChange={(v) => setEditJobForm({ ...editJobForm, visa_eligibility: v })}>
                  <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {["H1B", "No filings history", "OPT", "STEM OPT", "USC", "Green Card"].map((v) => (
                      <SelectItem key={v} value={v} className="text-xs">{v}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-bold">Status</Label>
                <Select value={editJobForm.status} onValueChange={(v) => setEditJobForm({ ...editJobForm, status: v })}>
                  <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {JOB_STATUSES.map((s) => (
                      <SelectItem key={s} value={s.toLowerCase().replace(/ /g, "_")} className="text-xs">{s}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-bold">Job Link URL</Label>
              <Input
                value={editJobForm.job_url}
                onChange={(e) => setEditJobForm({ ...editJobForm, job_url: e.target.value })}
                placeholder="https://..."
                className="h-9 text-xs"
              />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-bold">Resume Link / Used</Label>
              <Input
                value={editJobForm.resume_used}
                onChange={(e) => setEditJobForm({ ...editJobForm, resume_used: e.target.value })}
                placeholder="Google drive or resume link"
                className="h-9 text-xs"
              />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-bold">Job Description</Label>
              <Textarea
                value={editJobForm.job_description}
                onChange={(e) => setEditJobForm({ ...editJobForm, job_description: e.target.value })}
                placeholder="Enter job description..."
                className="min-h-[100px] text-xs"
              />
            </div>
          </div>

          <div className="flex justify-end gap-3 pt-4 border-t border-border mt-4">
            <Button variant="outline" size="sm" onClick={() => setEditJobDialogOpen(false)} disabled={savingEditJob}>
              Cancel
            </Button>
            <Button size="sm" onClick={handleSaveEditJob} disabled={savingEditJob} className="bg-blue-600 hover:bg-blue-700 text-white font-bold">
              {savingEditJob ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : <Save className="h-4 w-4 mr-1" />}
              Save Changes
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Download Candidate Applications Modal */}
      <Dialog open={downloadDialogOpen} onOpenChange={setDownloadDialogOpen}>
        <DialogContent className="max-w-3xl max-h-[90vh] flex flex-col p-6 bg-background rounded-2xl border border-border shadow-2xl overflow-hidden">
          <DialogHeader className="space-y-1.5 pb-2 border-b border-border/40 shrink-0">
            <div className="flex items-center gap-2.5">
              <div className="h-9 w-9 rounded-xl bg-emerald-500/10 text-emerald-600 flex items-center justify-center border border-emerald-500/20 shrink-0">
                <Download className="h-4 w-4" />
              </div>
              <div>
                <DialogTitle className="text-lg font-bold text-foreground">
                  Download Candidate Applications
                </DialogTitle>
                <DialogDescription className="text-xs text-muted-foreground">
                  Applications export in clean non-tabular PDF format. Review full application details & remaining matter in UI below.
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>

          <div className="flex-1 overflow-y-auto pr-1 space-y-4 pt-1">
            {/* Candidate & Shift Info Pill */}
            <div className="rounded-xl border border-border/60 bg-muted/30 p-3 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="text-muted-foreground font-medium">Candidate:</span>
                <span className="font-bold text-foreground">
                  {candidate?.full_name || "Candidate"}
                  <span className="ml-1.5 text-[10px] font-mono text-muted-foreground bg-muted px-1.5 py-0.5 rounded">
                    {candidate?.display_id || (candidateId ? `HYRCDT${candidateId.slice(-6).toUpperCase()}` : "")}
                  </span>
                </span>
              </div>
              <div className="flex items-center gap-2 pt-1 border-t border-border/40 text-[11px] text-amber-700 dark:text-amber-300">
                <Clock className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                <span>
                  Default Shift: <strong>7:00 PM to 3:00 AM</strong> (US Night Shift)
                </span>
              </div>
            </div>

            {/* Quick Presets */}
            <div className="space-y-1.5">
              <Label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Quick Presets</Label>
              <div className="flex flex-wrap gap-1.5">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="h-7 text-[11px] px-2.5 rounded-lg"
                  onClick={() => {
                    const todayStr = format(new Date(), "MM-dd-yyyy");
                    setDownloadFromDate(todayStr);
                    setDownloadToDate(todayStr);
                    setDownloadFromTime("07:00 PM");
                    setDownloadToTime("03:00 AM");
                  }}
                >
                  Today's Shift
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 text-[11px] px-2.5 rounded-lg"
                  onClick={() => {
                    const yesterdayStr = format(subDays(new Date(), 1), "MM-dd-yyyy");
                    const todayStr = format(new Date(), "MM-dd-yyyy");
                    setDownloadFromDate(yesterdayStr);
                    setDownloadToDate(todayStr);
                    setDownloadFromTime("07:00 PM");
                    setDownloadToTime("03:00 AM");
                  }}
                >
                  Yesterday's Shift
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 text-[11px] px-2.5 rounded-lg"
                  onClick={() => {
                    const weekAgoStr = format(subDays(new Date(), 7), "MM-dd-yyyy");
                    const todayStr = format(new Date(), "MM-dd-yyyy");
                    setDownloadFromDate(weekAgoStr);
                    setDownloadToDate(todayStr);
                    setDownloadFromTime("07:00 PM");
                    setDownloadToTime("03:00 AM");
                  }}
                >
                  Past 7 Days
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 text-[11px] px-2 text-muted-foreground hover:text-foreground"
                  onClick={() => {
                    setDownloadFromDate("");
                    setDownloadToDate("");
                    setDownloadFromTime("07:00 PM");
                    setDownloadToTime("03:00 AM");
                    setDownloadStatusFilter("all");
                  }}
                >
                  Reset
                </Button>
              </div>
            </div>

            {/* Date Range Options */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs font-bold flex items-center gap-1.5">
                  <CalendarIcon className="h-3.5 w-3.5 text-muted-foreground" />
                  From Date
                </Label>
                <DatePicker
                  value={downloadFromDate}
                  onChange={(d) => setDownloadFromDate(d)}
                  placeholder="MM-DD-YYYY"
                  formatStr="MM-dd-yyyy"
                  className="h-9 text-xs w-full bg-background border-border/80 font-medium"
                />
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-bold flex items-center gap-1.5">
                  <CalendarIcon className="h-3.5 w-3.5 text-muted-foreground" />
                  To Date
                </Label>
                <DatePicker
                  value={downloadToDate}
                  onChange={(d) => setDownloadToDate(d)}
                  placeholder="MM-DD-YYYY"
                  formatStr="MM-dd-yyyy"
                  className="h-9 text-xs w-full bg-background border-border/80 font-medium"
                />
              </div>
            </div>

            {/* Time Range Options */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs font-bold flex items-center justify-between">
                  <span className="flex items-center gap-1.5">
                    <Clock className="h-3.5 w-3.5 text-muted-foreground" />
                    From Time
                  </span>
                  <span className="text-[10px] font-normal text-muted-foreground">Default: 7:00 PM</span>
                </Label>
                <Select value={downloadFromTime} onValueChange={setDownloadFromTime}>
                  <SelectTrigger className="h-9 text-xs bg-background border-border/80 font-medium">
                    <SelectValue placeholder="Select From Time" />
                  </SelectTrigger>
                  <SelectContent className="max-h-56">
                    {TIME_OPTIONS.map((t) => (
                      <SelectItem key={t} value={t} className="text-xs">
                        {t} {t === "07:00 PM" ? "★ (Default 7:00 PM)" : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-bold flex items-center justify-between">
                  <span className="flex items-center gap-1.5">
                    <Clock className="h-3.5 w-3.5 text-muted-foreground" />
                    To Time
                  </span>
                  <span className="text-[10px] font-normal text-muted-foreground">Default: 3:00 AM</span>
                </Label>
                <Select value={downloadToTime} onValueChange={setDownloadToTime}>
                  <SelectTrigger className="h-9 text-xs bg-background border-border/80 font-medium">
                    <SelectValue placeholder="Select To Time" />
                  </SelectTrigger>
                  <SelectContent className="max-h-56">
                    {TIME_OPTIONS.map((t) => (
                      <SelectItem key={t} value={t} className="text-xs">
                        {t} {t === "03:00 AM" ? "★ (Default 3:00 AM)" : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {/* Application Status Filter */}
            <div className="space-y-1.5">
              <Label className="text-xs font-bold">Status Filter</Label>
              <Select value={downloadStatusFilter} onValueChange={setDownloadStatusFilter}>
                <SelectTrigger className="h-9 text-xs bg-background border-border/80 font-medium">
                  <SelectValue placeholder="All Statuses" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all" className="text-xs">All Applications</SelectItem>
                  <SelectItem value="applied" className="text-xs">Applied</SelectItem>
                  <SelectItem value="screening" className="text-xs">Screening</SelectItem>
                  <SelectItem value="screening_scheduled" className="text-xs">Screening Scheduled</SelectItem>
                  <SelectItem value="interview" className="text-xs">Interview</SelectItem>
                  <SelectItem value="interview_scheduled" className="text-xs">Interview Scheduled</SelectItem>
                  <SelectItem value="offer" className="text-xs">Offer</SelectItem>
                  <SelectItem value="rejected" className="text-xs">Rejected</SelectItem>
                  <SelectItem value="no_response" className="text-xs">No Response</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {/* Applications & Remaining Matter in UI */}
            <div className="space-y-2.5 pt-2 border-t border-border/40">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-foreground">
                    Applications & Remaining Matter in UI
                  </span>
                  <span className={`inline-flex items-center justify-center px-2 py-0.5 rounded-full text-[11px] font-bold ${applicationsToDownload.length > 0
                    ? 'bg-emerald-500/10 text-emerald-600 border border-emerald-500/20'
                    : 'bg-muted text-muted-foreground'
                    }`}>
                    {applicationsToDownload.length} found
                  </span>
                </div>
                <span className="text-[10px] text-muted-foreground bg-muted/60 px-2 py-0.5 rounded border border-border/50">
                  PDF Format: 1) Job Title - Company Name & Job Description
                </span>
              </div>

              {applicationsToDownload.length === 0 ? (
                <div className="p-8 text-center text-xs text-muted-foreground bg-muted/20 rounded-xl border border-dashed border-border/60">
                  No candidate applications found matching the selected date range, shift hours, or status filter.
                </div>
              ) : (
                <div className="max-h-64 overflow-y-auto space-y-3 pr-1">
                  {applicationsToDownload.map((j: any, idx: number) => {
                    const appId = `HYRSUB${j.id ? j.id.toString().slice(-6).toUpperCase() : ""}`;
                    const location = [j.city, j.state, j.country].filter(Boolean).join(", ") || "—";
                    const status = (j.candidate_response_status || j.application_status || j.status || "Applied").toLowerCase().replace(/ /g, "_");
                    const loggedAt = formatDateTime(j.created_at || j.log_date);
                    const isUrl = j.resume_used?.startsWith('http');
                    const resumeName = isUrl ? (resumes.find(r => r.url === j.resume_used)?.label || "View Resume") : (j.resume_used || "Standard");

                    return (
                      <div key={j.id || idx} className="rounded-xl border border-border/70 bg-card p-3.5 space-y-2.5 shadow-xs">
                        {/* 1) {{ job title }} - {{ company Name }} */}
                        <div className="flex items-center justify-between gap-2 border-b border-border/40 pb-2">
                          <div className="text-xs font-bold text-foreground flex items-center gap-1.5">
                            <span className="text-primary font-mono">{idx + 1})</span>
                            <span>{j.role_title || "Untitled Role"}</span>
                            <span className="text-muted-foreground">-</span>
                            <span className="text-primary">{j.company_name || "Unknown Company"}</span>
                          </div>
                          <span className="text-[10px] font-mono font-bold bg-muted px-2 py-0.5 rounded text-muted-foreground shrink-0">
                            {appId}
                          </span>
                        </div>

                        {/* Remaining Matter in UI */}
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] bg-muted/30 p-2.5 rounded-lg border border-border/40">
                          <div>
                            <span className="text-[10px] font-semibold text-muted-foreground block">Status:</span>
                            <span className="font-semibold text-foreground capitalize">{status.replace(/_/g, " ")}</span>
                          </div>
                          <div>
                            <span className="text-[10px] font-semibold text-muted-foreground block">Logged Shift Time:</span>
                            <span className="font-medium text-foreground">{loggedAt}</span>
                          </div>
                          <div>
                            <span className="text-[10px] font-semibold text-muted-foreground block">Type & Mode:</span>
                            <span className="font-medium text-foreground">{j.employment_type || "Full-Time"} • {j.work_mode || "Onsite"}</span>
                          </div>
                          <div>
                            <span className="text-[10px] font-semibold text-muted-foreground block">Exp. & Visa:</span>
                            <span className="font-medium text-foreground">{j.experience_required || "0–2 Years"} • {formatVisaDetails(j.visa_eligibility)}</span>
                          </div>
                          <div>
                            <span className="text-[10px] font-semibold text-muted-foreground block">Location:</span>
                            <span className="font-medium text-foreground">{location}</span>
                          </div>
                          <div>
                            <span className="text-[10px] font-semibold text-muted-foreground block">Salary:</span>
                            <span className="font-bold text-foreground">{formatSalaryDisplay(j.salary)}</span>
                          </div>
                          <div>
                            <span className="text-[10px] font-semibold text-muted-foreground block">Resume Used:</span>
                            {isUrl ? (
                              <DocumentPreview url={j.resume_used} label={resumeName} className="text-[11px] font-semibold inline-flex truncate max-w-full" />
                            ) : (
                              <span className="font-mono text-[11px] text-foreground truncate block">{resumeName}</span>
                            )}
                          </div>
                          <div>
                            <span className="text-[10px] font-semibold text-muted-foreground block">Job Link:</span>
                            {j.job_url ? (
                              <a href={j.job_url} target="_blank" rel="noreferrer" className="text-secondary hover:underline inline-flex items-center gap-1 font-semibold truncate max-w-full">
                                <span className="truncate">Open Link</span>
                                <ExternalLink className="h-2.5 w-2.5 shrink-0" />
                              </a>
                            ) : (
                              <span className="text-muted-foreground">—</span>
                            )}
                          </div>
                        </div>

                        {/* Job Description:- Matter */}
                        <div className="space-y-1">
                          <div className="text-[11px] font-bold text-foreground">Job Description:-</div>
                          <div className="text-[11px] text-muted-foreground whitespace-pre-wrap bg-muted/20 p-2.5 rounded-lg border border-border/30 max-h-24 overflow-y-auto leading-relaxed">
                            {j.job_description || "No job description provided."}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          <DialogFooter className="gap-2 pt-4 border-t border-border mt-2 sm:justify-between shrink-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setDownloadDialogOpen(false)}
              className="text-xs"
            >
              Cancel
            </Button>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleDownloadCsv}
                disabled={applicationsToDownload.length === 0}
                className="text-xs font-semibold flex items-center gap-1.5"
                title="Download as CSV spreadsheet"
              >
                <Download className="h-3.5 w-3.5" />
                CSV
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={handleDownloadPdf}
                disabled={applicationsToDownload.length === 0 || isDownloadingPdf}
                className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center gap-2 cursor-pointer shadow-sm"
              >
                {isDownloadingPdf ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <FileText className="h-4 w-4" />
                )}
                Download PDF ({applicationsToDownload.length})
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Job Confirmation Dialog */}
      <AlertDialog open={!!deleteJobTarget} onOpenChange={(open) => !open && setDeleteJobTarget(null)}>
        <AlertDialogContent className="bg-background rounded-2xl border border-border">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-lg font-bold flex items-center gap-2 text-destructive">
              <Trash2 className="h-5 w-5" /> Delete Job Application
            </AlertDialogTitle>
            <AlertDialogDescription className="text-xs text-muted-foreground pt-2">
              Are you sure you want to delete the job application for{" "}
              <strong className="text-foreground">
                {deleteJobTarget?.role_title || deleteJobTarget?.title || "this role"}
              </strong>{" "}
              at <strong className="text-foreground">{deleteJobTarget?.company_name || deleteJobTarget?.company}</strong>?
              This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2 pt-4">
            <AlertDialogCancel className="h-8 px-3 text-xs font-semibold">
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={handleConfirmDeleteJob}
              className="h-8 px-3 bg-destructive hover:bg-destructive/90 text-white text-xs font-bold"
            >
              Delete Application
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Edit Target Role Dialog */}
      <Dialog open={!!recEditingRole} onOpenChange={(open) => !open && setRecEditingRole(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit Target Role</DialogTitle>
            <DialogDescription>Update the target role title or rationale for this candidate.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-3">
            <div className="space-y-1.5">
              <Label htmlFor="rec-edit-role-title">Role Title *</Label>
              <Input
                id="rec-edit-role-title"
                value={recEditRoleTitle}
                onChange={(e) => setRecEditRoleTitle(e.target.value)}
                placeholder="e.g. Oracle HCM Consultant"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="rec-edit-role-desc">Notes / Rationale</Label>
              <Textarea
                id="rec-edit-role-desc"
                value={recEditRoleDesc}
                onChange={(e) => setRecEditRoleDesc(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRecEditingRole(null)}>Cancel</Button>
            <Button onClick={handleRecSaveEditRole} disabled={savingRecEditRole || !recEditRoleTitle.trim()}>
              {savingRecEditRole ? "Saving..." : "Save Changes"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default RecruiterCandidateDetail;
