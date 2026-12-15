import {
  Activity,
  AlertTriangle,
  AudioLines,
  Calendar,
  Download,
  FlaskConical,
  Frown,
  HeartPulse,
  Home as HomeIcon,
  KeyRound,
  LayoutDashboard,
  LifeBuoy,
  MapPinned,
  NotebookPen,
  Repeat2,
  ShieldCheck,
  Smartphone,
  Star,
  TrendingDown,
  Users as UsersIcon,
  Wheat,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { ModuleKeys, type ModuleKey } from '@/lib/moduleKeys';

/**
 * ONE LIST OF DESTINATIONS. The sidebar and the command palette read it.
 *
 * ── Why this file exists, and it is not tidiness ──────────────────────────
 * There were two hardcoded destination lists: `AdminShell`'s twelve-item NAV
 * and `CommandPalette`'s eleven-item COMMANDS. Nothing tied them together, so
 * they drifted — and the drift was not theoretical. **Farmer Health was in
 * the sidebar and absent from the palette** (`CommandPalette.tsx:7-19`,
 * verified 2026-08-31 before this task: eleven entries, no farmer-health). An
 * operator who navigates by keyboard could not reach the screen the whole DWC
 * feature was built for, and no screenshot of either surface shows it.
 *
 * The prototype has the same shape and gets it right for the same reason: its
 * palette builds from `data.nav` rather than from a second literal
 * (`app.js:717-721`).
 *
 * Two call sites is normally below the Rule of Three, and normally the
 * duplication would stand. It does not here because the two copies are not
 * merely similar — they are two statements of the SAME fact ("these are the
 * screens this console has"), and one of them was already false.
 *
 * ── What each field is for ────────────────────────────────────────────────
 * `module` is the NEW field and it is the palette's whole reason to read this
 * file rather than keep its own list. It is the module key the route is
 * guarded by in `App.tsx`, or `null` for the three routes that are
 * deliberately ungated (Preservation Register A4). The palette filters every
 * entry through `canRead(module)` so it stops offering destinations that
 * bounce the reader straight to `/403`.
 *
 * `null` here means "no guard", NOT "no permission needed to be useful". The
 * three nulls are `/`, `/schedules/templates` and `/settings/admins`, and
 * each is ungated because no ModuleKey exists that would let anyone back in —
 * see the comments beside them in `App.tsx`.
 *
 * ⚠️ This map must agree with the `EntitlementGuard` actually declared on each
 * route. It is not imported from `App.tsx` (a route table is JSX, not data),
 * so the agreement is asserted instead: `CommandPalette.test.tsx` walks the
 * real route tree and compares. A key changed in one place and not the other
 * turns the test red rather than turning a palette entry into a `/403`.
 */

/**
 * Seven groups since CR-2b added Company MIS after Overview. Before that,
 * six groups, not five. CONTRACT.md §2 confirms it and says why: WVFD is
 * alone in Product because it is neither an Operations item nor a Farms item.
 *
 * ONE difference from the prototype, kept deliberately: v3 files Live Health
 * under Overview, the live console files it under Operations. Moving it is a
 * visible change to the founder's navigation with no instruction behind it,
 * so the console's own grouping wins — machinery beats mockup, and where the
 * mockup is merely different rather than better, so does the incumbent.
 */
export const GROUP_ORDER = [
  // Pilot plan v2 T10 (approved picture v2.1): the pilot's own group comes first, above Overview.
  'Pilot',
  'Overview',
  'Company MIS',
  'Operations',
  'Product',
  'Farms',
  'Schedules',
  'Admin',
] as const;

export type NavGroup = (typeof GROUP_ORDER)[number];

export interface NavItem {
  to: string;
  label: string;
  Icon: LucideIcon;
  /**
   * KEEP THIS, EVEN THOUGH NOTHING SETS IT (Preservation Register A53).
   *
   * It renders nothing today, so it appears in no screenshot, so a port
   * driven by screenshots removes it as dead code — and then someone
   * "invents" it later as a new feature. It is the natural home for a live
   * alert or suffering count, which the v3 Home screen already computes.
   * The pill in `AdminShell` is the whole of the slot; populating it is a
   * screen's job.
   */
  badge?: number;
  group: NavGroup;
  /** The route's `EntitlementGuard` module key, or `null` when ungated (A4). */
  module: ModuleKey | null;
  /**
   * CR-3 (K29): only the founder (`isPlatformAdmin`) sees and opens this entry. It has no module
   * key and no tick: "People and access is yours only and has no tick" (D-155).
   */
  founderOnly?: boolean;
  /** A small "New" pill beside the label (the picture's menu entry for a page just added). */
  isNew?: boolean;
}

/**
 * THE MENU RULE (D-155): a part is in the menu only when the signed-in person may open it. An
 * entry with a module key needs `canRead(module)`; a founder-only entry needs the founder; an
 * entry with neither (Home, My access) is for everyone who got in. The sidebar and the command
 * palette both use this, so neither can offer a door that bounces to the no-access page.
 */
export function navVisible(
  item: { module: string | null; founderOnly?: boolean },
  who: { canRead: (module: string) => boolean; isPlatformAdmin: boolean },
): boolean {
  if (item.founderOnly) return who.isPlatformAdmin;
  return item.module === null || who.canRead(item.module);
}

export const NAV: NavItem[] = [
  // Pilot plan v2 T10: the Pilot Overview is the first page (`/` lands here for a reader of the company numbers).
  { to: '/pilot', label: 'Pilot Overview', Icon: FlaskConical, group: 'Pilot', module: ModuleKeys.MetricsNsm },
  // Pilot plan v2 T14 (picture of 15 Dec): what the team writes down, guarded like the Pilot Overview; "New" pill beside it.
  { to: '/pilot/team-records', label: 'Team records', Icon: NotebookPen, group: 'Pilot', module: ModuleKeys.MetricsNsm, isNew: true },
  /* B24: Home lives at `/home` and holds two ideas. Since T10 `/` opens the Pilot Overview. */
  { to: '/home', label: 'Home', Icon: HomeIcon, group: 'Overview', module: null },
  // Company MIS (CR-2b): the seven pages of the approved combined look, each on the
  // company answer of GET /shramsafal/admin/mis/company. Explicit paths, one per page,
  // so the palette test can find each as a declared route.
  { to: '/MIS/overview', label: 'Overview', Icon: LayoutDashboard, group: 'Company MIS', module: ModuleKeys.MetricsNsm },
  { to: '/MIS/acquisition', label: 'Acquisition', Icon: Download, group: 'Company MIS', module: ModuleKeys.MetricsNsm },
  { to: '/MIS/engagement', label: 'Engagement', Icon: Activity, group: 'Company MIS', module: ModuleKeys.MetricsNsm },
  { to: '/MIS/retention', label: 'Retention', Icon: Repeat2, group: 'Company MIS', module: ModuleKeys.MetricsNsm },
  { to: '/MIS/quality', label: 'Quality', Icon: AudioLines, group: 'Company MIS', module: ModuleKeys.MetricsNsm },
  { to: '/MIS/farms', label: 'Farms & geography', Icon: MapPinned, group: 'Company MIS', module: ModuleKeys.MetricsNsm },
  { to: '/MIS/operations', label: 'Operations', Icon: LifeBuoy, group: 'Company MIS', module: ModuleKeys.MetricsNsm },
  { to: '/ops/live', label: 'Live Health', Icon: Zap, group: 'Operations', module: ModuleKeys.OpsLive },
  { to: '/ops/errors', label: 'API Errors', Icon: AlertTriangle, group: 'Operations', module: ModuleKeys.OpsErrors },
  // spec: control-room-app-versions-2026-11-12 (CR-2d join, Task 3 Step 1): the recording lane's
  // page, on the same key as its route and the server's. The schedule check (/schedules/check)
  // is deliberately NOT listed: it has no menu entry on the go-live line (CR-2d D3).
  { to: '/ops/app-versions', label: 'App Versions', Icon: Smartphone, group: 'Operations', module: ModuleKeys.OpsLive },
  { to: '/metrics/nsm', label: 'WVFD', Icon: Star, group: 'Product', module: ModuleKeys.MetricsNsm },
  { to: '/farms', label: 'All Farms', Icon: Wheat, group: 'Farms', module: ModuleKeys.FarmsList },
  { to: '/farms/silent-churn', label: 'Silent Churn', Icon: TrendingDown, group: 'Farms', module: ModuleKeys.FarmsSilentChurn },
  { to: '/farms/suffering', label: 'Suffering', Icon: Frown, group: 'Farms', module: ModuleKeys.FarmsSuffering },
  { to: '/farmer-health', label: 'Farmer Health', Icon: HeartPulse, group: 'Farms', module: ModuleKeys.FarmerHealth },
  // CR-3 K28: Templates is ShramSafal's own review surface, on the key of the schedule check.
  { to: '/schedules/templates', label: 'Templates', Icon: Calendar, group: 'Schedules', module: ModuleKeys.ScheduleReview },
  { to: '/users', label: 'Users', Icon: UsersIcon, group: 'Admin', module: ModuleKeys.AdminUsers },
  // CR-3: the founder's own page. No module key and no tick; the route is wrapped in `FounderOnly`.
  { to: '/people', label: 'People and access', Icon: ShieldCheck, group: 'Admin', module: null, founderOnly: true },
  // CR-3: the old Settings page, now "My access" (the parts you hold, in plain words). Everyone has it.
  { to: '/settings/admins', label: 'My access', Icon: KeyRound, group: 'Admin', module: null },
];

/**
 * `/farmer-health/:farmId` — the per-farm drilldown (A22).
 *
 * It is a destination the palette can reach and the sidebar cannot, because
 * it needs a farm id and the sidebar has no farm in hand. Gated on the same
 * key as the landing page it drills out of, which is what `App.tsx` declares
 * and what `routes.contract.test.ts` already pins.
 */
export const DRILLDOWN_PATH = '/farmer-health';
export const DRILLDOWN_MODULE: ModuleKey = ModuleKeys.FarmerHealth;
