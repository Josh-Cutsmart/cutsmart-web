// Company Settings' sections (its side rail, in order, grouped) and what its search can find in them — every card
// (plus key individual settings) and the section it's on. Used by the Company Settings page
// (app/(staff)/(app)/company-settings/page.tsx) and the app's global search (components/global-search.tsx).
import type React from "react";
import { Boxes, Building2, CalendarDays, CircleDollarSign, CreditCard, DatabaseBackup, Hammer, HardHat, Inbox, Layers3, LayoutDashboard, Link2, Package2, Users, Wrench, Zap } from "lucide-react";

export type SettingsSection =
  | "company" | "dashboard" | "smalljobs" | "calendar" | "automations" | "leads" | "sales" | "production" | "nesting" | "materials"
  | "hardware" | "stock" | "staff" | "integrations" | "backup" | "billing";

export const SETTINGS_SECTIONS: Array<{
  key: SettingsSection;
  label: string;
  group: string;
  description: string;
  icon: React.ComponentType<{ size?: number; strokeWidth?: number }>;
}> = [
  { key: "company", label: "Company", group: "General", icon: Building2, description: "Your brand and the formats used everywhere in CutSmart." },
  // The owner's until subscriptions have started for the company: left out of the rail and the searches for anyone
  // else (useBillingShown, lib/use-billing-status.ts).
  { key: "billing", label: "Billing", group: "General", icon: CreditCard, description: "Your company's CutSmart subscription." },
  // Same icon as the sidebar's Dashboard item (components/app-shell.tsx topNav).
  { key: "dashboard", label: "Dashboard", group: "General", icon: LayoutDashboard, description: "Statuses, tags, contact categories, how long deleted items are kept and when finished projects are archived." },
  // Same icon as the sidebar's Small Jobs item.
  { key: "smalljobs", label: "Small Jobs", group: "General", icon: Hammer, description: "The statuses your small jobs move through." },
  { key: "calendar", label: "Calendar", group: "General", icon: CalendarDays, description: "The categories events can belong to on the Calendar tab." },
  { key: "automations", label: "Automations", group: "General", icon: Zap, description: "Every automation in the company, on the Dashboard's and Leads' columns." },
  { key: "leads", label: "Leads", group: "Sales", icon: Inbox, description: "Your lead forms, your leads email inbox and the statuses on your Leads board." },
  { key: "sales", label: "Sales", group: "Sales", icon: CircleDollarSign, description: "Quote & specs layouts, products, helpers and discounts." },
  { key: "production", label: "Production", group: "Workshop", icon: Wrench, description: "Cutlists, part types, gap allowances, cabinet sizes and production access." },
  { key: "nesting", label: "Machining", group: "Workshop", icon: Layers3, description: "Your machines, their settings, servicing and nesting rules." },
  { key: "materials", label: "Materials & Boards", group: "Workshop", icon: Package2, description: "Sheet thicknesses, finishes, sizes and remembered board colours." },
  { key: "hardware", label: "Hardware", group: "Workshop", icon: HardHat, description: "Hardware brands with their drawers, hinges and other parts." },
  // Same icon as the sidebar's Stock item.
  { key: "stock", label: "Stock", group: "Workshop", icon: Boxes, description: "What you keep, your edge tape racks, colours, stickers and how stock's taken." },
  { key: "staff", label: "Staff & Permissions", group: "Team & Data", icon: Users, description: "Who's in your company, their roles and what each role can do." },
  { key: "integrations", label: "Integrations", group: "Team & Data", icon: Link2, description: "Connect outside tools to CutSmart." },
  { key: "backup", label: "Backup & Output", group: "Team & Data", icon: DatabaseBackup, description: "Download a backup of everything, and get reminded to." },
];

export const SETTINGS_SEARCH_INDEX: Array<{ section: SettingsSection; label: string; card: string; keywords?: string }> = [
  { section: "company", card: "Brand", label: "Company name" },
  { section: "company", card: "Brand", label: "Company logo" },
  { section: "company", card: "Brand", label: "Theme colour", keywords: "color brand" },
  { section: "company", card: "Company", label: "Company details", keywords: "address phone email join codes invite" },
  { section: "company", card: "Regional formats", label: "Currency", keywords: "money price dollar" },
  { section: "company", card: "Regional formats", label: "Measurement unit", keywords: "mm inches millimetres" },
  { section: "company", card: "Regional formats", label: "Date format" },
  { section: "dashboard", card: "Project statuses", label: "Project statuses", keywords: "sub-stages board columns" },
  { section: "dashboard", card: "Contact categories", label: "Contact categories" },
  { section: "dashboard", card: "Completion bonus", label: "Completion bonus", keywords: "bonus period quarter paid non qualified minimum quote" },
  { section: "dashboard", card: "Tags", label: "Tags" },
  { section: "dashboard", card: "Finished projects", label: "Archive completed projects", keywords: "archived client portal link completed instantly recently deleted trash" },
  { section: "smalljobs", card: "Small job statuses", label: "Small job statuses", keywords: "small jobs fixes open closed" },
  { section: "calendar", card: "Calendar categories", label: "Calendar categories", keywords: "events sub-calendars colours teamup" },
  { section: "calendar", card: "Client portal", label: "Show events on the client portal", keywords: "schedule linked events client" },
  { section: "calendar", card: "Old events", label: "Archive old events", keywords: "retention past events" },
  { section: "calendar", card: "Workdays", label: "Workdays", keywords: "business days weekends" },
  { section: "calendar", card: "Workdays", label: "Show non-workdays", keywords: "hide weekends month week view" },
  { section: "calendar", card: "Public holidays", label: "Public holidays", keywords: "region anniversary day matariki labour christmas easter nz" },
  { section: "automations", card: "Dashboard", label: "All automations", keywords: "automate rules notify email move assign tag columns statuses view all log runs history" },
  { section: "leads", card: "Lead forms", label: "Lead forms", keywords: "enquiry website embed questions create lead" },
  { section: "leads", card: "Leads email inbox", label: "Leads email inbox", keywords: "email address forward" },
  { section: "leads", card: "Lead statuses", label: "Lead statuses" },
  { section: "sales", card: "Layout builders", label: "Specs & quote layouts", keywords: "template builder" },
  { section: "sales", card: "Client confirmation", label: "Reopen for editing" },
  { section: "sales", card: "Layout builders", label: "Item categories", keywords: "items picker" },
  { section: "sales", card: "Products", label: "Products", keywords: "job types sheet prices" },
  { section: "sales", card: "GST", label: "GST", keywords: "tax gst rate quote total" },
  { section: "sales", card: "Operational Cost", label: "Operational Cost", keywords: "extra charges overheads delivery installation hidden" },
  { section: "sales", card: "Rooms", label: "Rooms", keywords: "room names kitchen laundry order production" },
  { section: "sales", card: "Quote discount", label: "Quote discount", keywords: "tiers" },
  { section: "production", card: "Cutlist columns", label: "Cutlist columns" },
  { section: "production", card: "Production access", label: "Production access", keywords: "unlock code" },
  { section: "production", card: "Contractors", label: "Contractors", keywords: "trades" },
  { section: "production", card: "Gap allowances", label: "Gap allowances" },
  { section: "production", card: "Cabinet", label: "Cabinet", keywords: "drawing oversize panels toekick end panel height width depth" },
  { section: "production", card: "Part types", label: "Part types", keywords: "autoclash" },
  { section: "nesting", card: "Machines", label: "Machines", keywords: "cnc table saw edge bander kerf" },
  { section: "materials", card: "Sheet thicknesses", label: "Sheet thicknesses" },
  { section: "materials", card: "Board finishes", label: "Board finishes" },
  { section: "materials", card: "Sheet sizes", label: "Sheet sizes" },
  { section: "materials", card: "Board colour memory", label: "Board colour memory", keywords: "edging" },
  { section: "hardware", card: "Hardware brands", label: "Hardware brands", keywords: "drawers hinges" },
  { section: "hardware", card: "Hardware brands", label: "Copy for cart format", keywords: "ordering order quick order blum cart id number item number quantity placeholders paste" },
  { section: "stock", card: "Categories", label: "Stock categories", keywords: "boards edge tape hardware misc offcuts letters codes bin shelf rack" },
  { section: "stock", card: "Edge tape racks", label: "Edge tape racks", keywords: "rack rows across down slots a1 letters numbers" },
  { section: "stock", card: "Taking and scanning", label: "Take stock automatically", keywords: "status scan sticker take add count" },
  { section: "stock", card: "Edge tape", label: "Edge tape widths", keywords: "22 28 35 44 mm width metres order lots" },
  { section: "stock", card: "New stock", label: "Keep at least", keywords: "minimum low stock thickness defaults" },
  { section: "stock", card: "Stickers", label: "Stock stickers", keywords: "label size qr code print names combine sizes tape" },
  { section: "stock", card: "Colours", label: "Stock colours", keywords: "colour photo image hex board edge tape swatch" },
  { section: "staff", card: "Staff", label: "Staff", keywords: "invite members" },
  { section: "staff", card: "Roles", label: "Roles & permissions" },
  { section: "staff", card: "Audit log", label: "Audit log", keywords: "roles permissions changes history who changed" },
  { section: "integrations", card: "Zapier Forms", label: "Zapier", keywords: "webhook leads" },
  { section: "backup", card: "Backup", label: "Backup", keywords: "backup export everything download zip projects contacts leads calendar files" },
  { section: "backup", card: "Backup reminders", label: "Backup reminders", keywords: "remind reminder notification weekly monthly how often" },
  { section: "billing", card: "Subscription", label: "Subscription", keywords: "billing plan pay payment card invoice cancel trial price" },
];
