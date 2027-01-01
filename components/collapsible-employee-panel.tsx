'use client';
import { ActionButton } from '@/components/ui/action-button';
import { organisationFilterChoices } from '@/lib/organisation-choice-label';

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, useTransition, type ReactNode } from 'react';
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { INQUIRY_PICKER_KEYS } from '@/lib/inquiry-picker-context';
import {employeeChoiceKey,isEmployeeChoicePage,type EmployeeChoicePage,type EmployeeChoice} from '@/lib/employee-choice';
import { EMPLOYEE_PANEL_SELECT_EVENT, type EmployeePanelSelectDetail } from '@/lib/employee-panel-events';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Card, EmployeeCode, EmployeeName, Field, inputCls } from '@/components/ui';

/** True once the page runs in the browser; false in the server's HTML and while React takes that over. */
const neverChanges = () => () => {};
const useInBrowser = () => useSyncExternalStore(neverChanges, () => true, () => false);

/**
 * The employee panel + workspace two-column shell, with the panel collapsible — 49e7e0a2 (Individual
 * Transaction) and f3ae3245 (Fixed Transaction), which both ask for it in the same words.
 *
 * BUILT ONCE ON PURPOSE. Both transaction screens asked for the same control and NEITHER had one, and no
 * horizontal panel collapse existed anywhere in this codebase before this. `components/collapsible-card-
 * section.tsx` is the VERTICAL details/summary fold; its cookie-persistence shape is reused here (path=/,
 * one year, samesite=lax, server reads it to resolve `defaultOpen` so first paint is already correct and
 * there is no open-then-collapse flash), but its markup solves a different problem and is not reused.
 *
 * WHY IT OWNS THE GRID RATHER THAN LIVING INSIDE THE PANEL. Collapsing the panel has to give its width to
 * the workspace, and only the element that declares the columns can do that. So this component takes both
 * sides and lays them out, which also means the two screens cannot drift into two slightly different
 * collapse behaviours.
 *
 * EVERY PROP IS PLAIN DATA OR A ReactNode — deliberately, and this is not a style preference. A function
 * passed from a SERVER component to a client one returns a 500 on every request while tsc, the test suite
 * and the render check all stay green, and the Fixed Transaction screen is a server component.
 *
 * LABELS: the three control captions may arrive PRE-TRANSLATED (the caller does the literal `t('…')` lookup
 * so the i18n coverage check can still see it) — that is how Individual and Fixed Transaction pass their
 * own wording, and it stays. They are OPTIONAL because the three screens added in r168a say the same thing
 * in the same words: omitting them falls back to the shared `employeePanel` namespace, which is resolved in
 * THIS file. That is not a shortcut — a page that had to fetch a second namespace just for two button
 * captions would stop being a single-namespace file, and check C of the i18n guard skips those entirely.
 * So the fallback BUYS coverage on the consumer page rather than spending it.
 */
// 7c834696-adjacent, found in r168 verification: EVERY toggle here is `print:hidden`.
// app/payroll/individual-payslip/page.tsx wraps the PAYSLIP in this shell, and a payslip is the one
// thing on any of these screens that is actually printed. Every other chrome element on that page is
// already print:hidden and the global sheet (app/globals.css) hides only <aside>/<header>, so without
// this a Save-as-PDF emitted a stray "Hide employee list" line above the letterhead.
// r179 briefly took that screen off this shell and f35f758a rev 2 put it back at the reporter's
// request, so the requirement above is LIVE again — it is not a historical note. 009c8a37 gives the
// control TWO positions, and the class is on both of them.
export function CollapsibleEmployeePanel({
  panel,
  children,
  defaultOpen,
  cookieKey,
  hideLabel,
  showLabel,
  title,
  detailHeader,
  headerClassName,
  collapseOnSelection,
  keepPanelMounted = false,
  workspace,
}: {
  /** The employee list (left). Rendered only while expanded. */
  panel: ReactNode;
  /** Preserve picker input state when a records workspace hides its list. Opt-in. */
  keepPanelMounted?: boolean;
  /** The workspace (right). Always rendered; takes the full width while the panel is collapsed. */
  children: ReactNode;
  /** SSR-resolved initial state, read from the cookie by the server page. */
  defaultOpen: boolean;
  /** Opt-in for inquiry: a newly selected employment collapses its list. */
  collapseOnSelection?: string | null;
  /**
   * 1e25a432 — LEAVE MANAGEMENT ONLY: the list is a lasting part of the screen. HR goes from one employee to the next with it,
   * or hides it once and works on the full width. `selected` is the employee shown (null: nobody yet).
   *  - Only the button opens and closes it, and it is found that way on the next visit (`cookieKey`; open the first time).
   *  - Below `lg` it stands above the details, so there a choice closes it. That is not remembered.
   *  - Hidden, it keeps everything in it: search, filters, order, page, open sections and how far it is scrolled.
   *  - The button stands at the start of the header row, beside the list, and never moves. The list is a little narrower
   *    than on the other screens, and the columns slide (not with reduced motion).
   */
  workspace?: { selected: string | null };
  /**
   * Cookie persisting the choice. ONE KEY PER COLLAPSE STATE A READER EXPECTS TO SET SEPARATELY — which
   * was one per SCREEN while every consumer showed one person, and is one per TAB on Transaction View
   * (bd14b7e2), whose five tabs are five different tables: History is thirteen columns and is read with
   * the panel folded away, Fixed is read with it open. Two mounts sharing a key means every move between
   * them undoes the last answer, so the first thing each switch does is fight the previous one. Give a new
   * mount its own key unless you positively want it to move in lockstep with an existing one.
   */
  cookieKey: string;
  /** Pre-translated label for the control while the panel is OPEN (e.g. "Hide employee list"). */
  hideLabel?: string;
  /** Pre-translated label for the control while the panel is COLLAPSED (e.g. "Show employee list"). */
  showLabel?: string;
  /** 009c8a37 — the screen's own name, shown in the header row while NOBODY is selected. Every consumer
   *  draws no header at all in that state, which is exactly the screenshot the reporter sent: a control
   *  floating above a "choose someone" message. Without this fallback the control would simply vanish. */
  title?: string;
  /**
   * 009c8a37 — what sits on the LEFT of the header row: who is selected, and that screen's ONE primary
   * action. Give the identity `min-w-0 flex-1` so the action and the toggle sit together on the right.
   *
   * A ReactNode, NEVER a callback — see the note above. Six of the seven consumers are server components.
   */
  detailHeader?: ReactNode;
  /** Extra classes for the header row itself. Plain data, and it exists for exactly one caller: the
   *  Individual Payslip screen passes `print:hidden`, because that screen's output IS a printed payslip
   *  and this row is chrome above its letterhead. */
  headerClassName?: string;
}) {
  const t = useTranslations('employeePanel');
  const panelId = useId();
  // A visit that starts in the browser (Back, a link) can bring a page the server drew before the last press of the button:
  // there the cookie itself says how the list was left.
  const inBrowser = useInBrowser();
  const [open, setOpen] = useState(() => (workspace && inBrowser ? !document.cookie.split('; ').includes(`${cookieKey}=0`) : defaultOpen));
  const [previousSelection, setPreviousSelection] = useState(collapseOnSelection);
  if (collapseOnSelection !== previousSelection) {
    setPreviousSelection(collapseOnSelection);
    setOpen(!collapseOnSelection);
  }
  useEffect(() => {
    if (collapseOnSelection === undefined) return;
    document.cookie = `${cookieKey}-selected=${collapseOnSelection ?? ''}; path=/; max-age=31536000; samesite=lax`;
    document.cookie = `${cookieKey}=${open ? '1' : '0'}; path=/; max-age=31536000; samesite=lax`;
  }, [collapseOnSelection, cookieKey, open]);
  const hide = hideLabel ?? t('hideEmployees');
  const show = showLabel ?? t('showEmployees');

  /**
   * 1e25a432 — below `lg`, closed while an employee is shown, until someone opens it. CSS decides where that counts (`max-lg:`):
   * the server does not know how wide the screen is, and an open list must not be painted first.
   */
  const selected = workspace?.selected ?? null;
  const [closedBelowLg, setClosedBelowLg] = useState(selected !== null);
  const [lastSelected, setLastSelected] = useState(selected);
  if (selected !== lastSelected) {
    setLastSelected(selected);
    setClosedBelowLg(selected !== null);
  }
  const list = useRef<HTMLDivElement>(null);
  const buttonBelowLg = useRef<HTMLButtonElement>(null);
  /** How far the parts of the list were scrolled when it was put away: not every browser keeps that for a part that is not shown. */
  const scrolled = useRef<[Element, number][]>([]);
  const comingBack = useRef(false);
  const justChosen = useRef(false);
  const keepScroll = () => {
    scrolled.current = [...(list.current?.querySelectorAll('*') ?? [])].flatMap((part): [Element, number][] => (part.scrollTop > 0 ? [[part, part.scrollTop]] : []));
  };
  useLayoutEffect(() => {
    if (!comingBack.current) return;
    comingBack.current = false;
    for (const [part, top] of scrolled.current) part.scrollTop = top;
  }, [open, closedBelowLg]);
  const inWorkspace = workspace !== undefined;
  useEffect(() => {
    if (!inWorkspace) return;
    const onChoice = () => {
      keepScroll();
      justChosen.current = true;
      // With nobody shown yet the list stays until the first employee is there: "Select an employee" is no answer to a choice.
      if (selected !== null) setClosedBelowLg(true);
    };
    window.addEventListener(EMPLOYEE_PANEL_SELECT_EVENT, onChoice);
    return () => window.removeEventListener(EMPLOYEE_PANEL_SELECT_EVENT, onChoice);
  }, [inWorkspace, selected]);
  useEffect(() => {
    if (!closedBelowLg || !justChosen.current) return;
    justChosen.current = false;
    // The list closed with the focus in it (only below `lg`, where this button is on the screen): the button takes it over.
    const button = buttonBelowLg.current, focused = document.activeElement;
    if (button?.offsetParent && (!focused || focused === document.body || list.current?.contains(focused))) button.focus({ preventScroll: true });
  }, [closedBelowLg]);

  const toggle = (next: boolean, belowLg: boolean) => {
    if (next) comingBack.current = true;
    else keepScroll();
    setOpen(next);
    if (belowLg) setClosedBelowLg(false);
    document.cookie = `${cookieKey}=${next ? '1' : '0'}; path=/; max-age=31536000; samesite=lax`;
  };

  /**
   * ONE control, TWO positions, one handler and one cookie key — so the two copies cannot disagree.
   *
   * BELOW `lg` THE GRID STACKS IN DOM ORDER, AND THAT IS THE TRAP. A toggle living only in the detail
   * header lands UNDER the entire employee list on a phone; a toggle rendered only "above the panel"
   * DISAPPEARS the moment you collapse, because the panel branch is not rendered in that state. So the
   * `lg:hidden` copy is the first child of the shell and is rendered in BOTH states, and the
   * `hidden lg:flex` copy lives in the header row.
   */
  const toggleButton = (extra: string, belowLg = false) => {
    const shown = open && !(belowLg && closedBelowLg), Icon = shown ? PanelLeftClose : PanelLeftOpen;
    return (
      <button
        ref={belowLg ? buttonBelowLg : undefined}
        type="button"
        onClick={() => toggle(!shown, belowLg)}
        aria-expanded={shown}
        aria-controls={panelId}
        title={shown ? hide : show}
        className={`items-center justify-center gap-2 rounded-md border border-border px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground print:hidden ${extra}`}
      >
        <Icon aria-hidden className="size-4 shrink-0" />
        {workspace ? (
          // Both captions take the same place, so the button is as wide in both states and the name beside it stands still.
          <span className="grid text-start">
            {[hide, show].map((caption, i) => {
              const said = shown === (i === 0);
              return <span key={i} aria-hidden={!said} className={`col-start-1 row-start-1 ${said ? '' : 'invisible'}`}>{caption}</span>;
            })}
          </span>
        ) : shown ? hide : show}
      </button>
    );
  };
  const headerToggle = toggleButton('hidden shrink-0 lg:flex');

  return (
    /**
     * 009c8a37 REVERSES A DOCUMENTED DECISION ON PURPOSE — say so, or the next reader reverts it.
     *
     * This shell used to keep a narrow COLLAPSED RAIL in the left column, and the comment there argued it
     * "keeps the control in the same place on the page rather than moving it into the workspace header, so
     * expanding is where collapsing left it". The rail is gone and the control is now in the header row in
     * BOTH states, which answers that concern rather than ignoring it: the control never moves at all, so
     * expanding is still exactly where collapsing left it — and it no longer pushes the employee list down
     * by its own height, which is the misalignment the reporter marked in red.
     *
     * DELETING THE RAIL WAS NOT ENOUGH ON ITS OWN. While collapsed the grid drops to a SINGLE COLUMN and
     * the left cell is not rendered at all. An empty auto column plus `gap-4` still held 16px back from
     * the detail (40px of rail + 16px of gap), which is the "use the full available width" requirement.
     * That measurement was originally taken against the `max-w-[100rem]` cap the payroll screens carried;
     * 152fea7f removed the cap (every Payroll screen now uses `pageWideCls`), so collapsed really does
     * reach the window edge. This shell fills whatever width its parent gives it and is unchanged by that.
     */
    <div
      className={`grid gap-4 lg:items-start ${
        workspace
          ? `lg:motion-safe:transition-[grid-template-columns,column-gap] lg:motion-safe:duration-200 ${open ? 'lg:grid-cols-[18rem_minmax(0,1fr)] 2xl:grid-cols-[20rem_minmax(0,1fr)]' : 'lg:grid-cols-[0rem_minmax(0,1fr)] lg:gap-x-0'}`
          : open ? 'lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]' : 'lg:grid-cols-1'
      }`}
    >
      {/* The narrow-viewport copy. FIRST child so it is above the employee list when the grid stacks, and
          rendered in both states so collapsing on a phone cannot strand the operator. */}
      <div className="lg:hidden">{toggleButton('flex w-full', true)}</div>

      {workspace ? (
        // 1e25a432 — out of the tab order and unread from the press on (`inert`), and gone when the columns have closed over it.
        // Until then it is cut off where the details begin, and its own width never changes, so no line in it breaks anew.
        <div
          ref={list}
          id={panelId}
          hidden={!open}
          inert={!open}
          className={`min-w-0 lg:col-start-1 lg:motion-safe:transition-[display,clip-path] lg:motion-safe:transition-discrete lg:motion-safe:duration-200 ${
            open ? 'lg:[clip-path:inset(-1.5rem_-1rem_-1.5rem_-1.5rem)]' : 'lg:[clip-path:inset(-1.5rem_0_-1.5rem_-1.5rem)]'
          } ${closedBelowLg ? 'max-lg:hidden' : ''}`}
        >
          <div className="lg:w-72 2xl:w-80">{panel}</div>
        </div>
      ) : (open || keepPanelMounted) && <div id={panelId} hidden={!open} className="min-w-0">{panel}</div>}

      <div className={`min-w-0 space-y-4 ${workspace ? 'lg:col-start-2' : ''}`}>
        {/* THE HEADER ROW, RENDERED UNCONDITIONALLY. Every consumer drew no header at all with nobody
            selected, so a row that only appeared once someone was picked would leave the control missing
            on all seven — in exactly the state the reporter photographed. Each screen's own no-selection
            body still renders below this.
            1e25a432 — in the workspace the button comes first and stands at the top of the row, so it stays where it is
            whatever the height of what is beside it. */}
        <Card
          className={`flex gap-3 px-4 py-3 ${workspace ? (selected === null ? 'items-center' : 'items-start') : 'flex-wrap items-center justify-between'} ${headerClassName ?? ''}`}
        >
          {workspace ? headerToggle : null}
          {detailHeader ?? <h2 className="min-w-0 flex-1 text-sm font-semibold text-foreground">{title}</h2>}
          {workspace ? null : headerToggle}
        </Card>
        {children}
      </div>
    </div>
  );
}

/**
 * One employee row for the shared scope panel. Exactly the field set every screen that has ever built one
 * of these settled on independently (Individual Transaction, Fixed Transaction), so pointing a new screen
 * at it is a `.map()` over `listEmployees`, not a new read. `status` is the DERIVED employment status
 * ('active' when not terminated, else 'ended'), computed on the SERVER — deriving it in the browser gets
 * it wrong by a day for anyone whose device clock sits the other side of MYT midnight.
 */
export type ScopeEmployee = EmployeeChoice;

/**
 * 9949f91a (r369) — `preserve` as a query string, with a REPEATED param staying repeated.
 *
 * `new URLSearchParams({ ...preserve })` was what stood in `select()` and `clearSelection()`. It is right
 * for single-valued filters and silently wrong for a multi-select: an array value becomes `a,b`, which the
 * server reads as ONE unknown id, so the filter survives the switch in the URL and matches nothing on the
 * screen. Appending per entry is the only shape that round-trips `?type=a&type=b`.
 */
function preservedParams(preserve?: Record<string, string | string[]>): URLSearchParams {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(preserve ?? {})) {
    for (const one of Array.isArray(v) ? v : [v]) qs.append(k, one);
  }
  return qs;
}

/** 23db5843 — both pages were read for the same companies: names of one may stay on screen until the other's arrive. */
const sameCompanies=(a:EmployeeChoicePage,b:EmployeeChoicePage)=>a===b||a.companyOptions.length===b.companyOptions.length
  &&a.companyOptions.every(company=>b.companyOptions.some(other=>other.id===company.id));

/** Same cap Fixed Transaction has always used: the list is a picker, not a report. */
const SCOPE_PANEL_CAP = 25;

/**
 * THE searchable employee list — search by employee ID or name over Company / Business Unit / Department /
 * Employee Status filters (6a1f2bd6, 6d72816e, da4af51f, all asking for it in the same words).
 *
 * WHY IT LIVES IN THIS FILE. Four screens now want the same control and there were already TWO
 * implementations of it — the inline list inside individual/txn-workspace.tsx and the 192-line
 * fixed/employee-picker.tsx. Copying either for the other three would have produced a fifth. It sits beside
 * `CollapsibleEmployeePanel` because it is the thing that panel is always collapsing; splitting them across
 * two files would let the pair drift the way the two originals already had.
 *
 * SELECTION LIVES IN THE URL, NOT IN THIS COMPONENT. Every consumer is a SERVER component whose
 * `?employmentId=` is scope-guarded server-side (`employees.some(...)` before selecting), and that guard is
 * the only one that can be trusted — this list is a navigation convenience over an ALREADY access-fenced
 * set. Lifting selection into client state would move the fence to where a user can edit it. So choosing
 * someone is a `router.push`, and the server decides what that means.
 *
 * EVERY PROP IS PLAIN DATA. No callback, no closure, for the reason recorded on the panel above: a function
 * prop crossing from a server component to a client one returns a 500 on every request while tsc, the suite
 * and `next build` all stay green. `basePath` + `selectParam` + `preserve` is that navigation expressed as
 * data — the caller says WHERE to go rather than handing over a function that goes there.
 *
 * ONE NAMESPACE ON PURPOSE. It resolves its own labels from `employeePanel` rather than taking them
 * pre-translated: a single-namespace file is the shape the i18n coverage check (check C) actually validates
 * key-by-key, so these twenty-odd labels are now checked where before each screen's copy was not.
 */
export function EmployeeScopePanel({
  employees=[],
  remote,
  selectedId,
  basePath,
  selectParam = 'employmentId',
  preserve,
  allowAll = false,
  preservePicker = false,
  resetToAll = false,
  showPositionFilter = false,
  showGradeFilter = false,
  showSort = false,
  showFilterChips = false,
  announceSelection = false,
  defaultSort = 'name_asc',
  besideWorkspace = false,
}: {
  /** The already access-fenced employee set, mapped from the server's `listEmployees`. */
  employees?: ScopeEmployee[];
  /** Opt-in: plain server-authorized first page; later choices use the same native read port. */
  remote?:{initial:EmployeeChoicePage;endpoint?:string};
  /** The server's RESOLVED selection — i.e. after its scope guard, not the raw query param. */
  selectedId: string | null;
  /** Route the selection navigates to, e.g. `/payroll/transactions/zakat`. */
  basePath: string;
  /** Query param carrying the selection. Defaults to the convention every screen already uses. */
  selectParam?: string;
  /**
   * Other query params to carry across the switch (the screen's own filters), already scope-guarded.
   *
   * 9949f91a (r369) — A VALUE MAY BE AN ARRAY, and that is why this widened. It was `Record<string, string>`
   * while every consumer's filters were single-valued. Leave Inquiry's are not: `?type=a&type=b` and
   * `?status=approved&status=pending` are REPEATED params, and spreading an array into `URLSearchParams`
   * stringifies it into one comma-joined value the server then reads as a single unknown id — a filter that
   * looks preserved and silently matches nothing. See `preservedParams`. Every existing caller passes a
   * `Record<string, string>`, which is assignable to this, so nothing else changes.
   */
  preserve?: Record<string, string | string[]>;
  /**
   * bd14b7e2 — an "All employees" row at the HEAD of the list that CLEARS the selection (navigates with
   * `preserve` and no `selectParam`).
   *
   * OPT-IN, AND DEFAULT OFF ON PURPOSE. Six screens mounted this panel before Transaction View's four
   * inquiry tabs did, and every one of them is one person's screen — a TP1 relief form, a Zakat election,
   * an employee's payslip, that employee's loans, their fixed transactions, their payroll year. On those,
   * "no employee" is not a view; it is the prompt to choose one, and a row offering it would be a row that
   * leads nowhere. Transaction View's Fixed / Individual / History / Outstanding tabs are the opposite:
   * they are cross-employee lists that the employee merely NARROWS, so clearing is a real destination and
   * removing it would take away the view those tabs open on today.
   */
  allowAll?: boolean;
  resetToAll?: boolean;
  /** Leave Inquiry only: keep employee-search context separate from leave-code filters. */
  preservePicker?: boolean;
  /**
   * 73772a36 — LEAVE MANAGEMENT ONLY, AND ALL OFF BY DEFAULT. Position and Job Grade narrowers inside the fold, a
   * Sort control above the list, a removable chip per chosen filter value with Clear all, and a selection event for
   * the workspace beside it (lib/employee-panel-events.ts). Every other consumer passes none of these and renders
   * exactly what it rendered before. They need `remote` (the server supplies the Position and Job Grade choices and
   * applies the order); the client-side list ignores them.
   */
  showPositionFilter?: boolean;
  showGradeFilter?: boolean;
  showSort?: boolean;
  showFilterChips?: boolean;
  announceSelection?: boolean;
  /** The order the list opens in when `showSort` is on. */
  defaultSort?: string;
  /** 1e25a432 — the list of a shell with `workspace` (Leave Management). Its column is narrower: a name and where the person
   *  works run onto a second line instead of being cut off, and the filters stand under each other. Choosing somebody changes the
   *  height of no row and, beside the details, does not take the page back to its top: the list stays under the pointer. */
  besideWorkspace?: boolean;
}) {
  const t = useTranslations('employeePanel');
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const initialPickerValue = (key: typeof INQUIRY_PICKER_KEYS[number]) => {
    if (!preservePicker) {
      if(!remote)return '';
      const values={pickerQ:remote.initial.filters.query,pickerCompany:remote.initial.filters.companyId,pickerBusinessUnit:remote.initial.filters.businessUnitId,pickerDepartment:remote.initial.filters.departmentId,pickerStatus:remote.initial.filters.status};
      return values[key];
    }
    // After collapsing/reopening, server props may predate the last client-side filter change.
    if (typeof window !== 'undefined') return new URLSearchParams(window.location.search).get(key) ?? '';
    return typeof preserve?.[key] === 'string' ? preserve[key] as string : '';
  };
  const [query, setQuery] = useState(() => initialPickerValue('pickerQ'));
  const [companyId, setCompanyId] = useState(() => initialPickerValue('pickerCompany'));
  const [businessUnitId, setBusinessUnitId] = useState(() => initialPickerValue('pickerBusinessUnit'));
  const [departmentId, setDepartmentId] = useState(() => initialPickerValue('pickerDepartment'));
  const [status, setStatus] = useState(() => initialPickerValue('pickerStatus'));
  // 73772a36 — the opt-in three. With every flag off each stays '' and never reaches a request, a URL or the key.
  const extraInitial = (key: 'pickerPosition' | 'pickerGrade' | 'pickerSort', fromRemote: string | undefined) => {
    if (preservePicker && typeof window !== 'undefined') return new URLSearchParams(window.location.search).get(key) ?? fromRemote ?? '';
    if (preservePicker && typeof preserve?.[key] === 'string') return preserve[key] as string;
    return fromRemote ?? '';
  };
  const [positionId, setPositionId] = useState(() => showPositionFilter ? extraInitial('pickerPosition', remote?.initial.filters.positionId) : '');
  const [gradeId, setGradeId] = useState(() => showGradeFilter ? extraInitial('pickerGrade', remote?.initial.filters.gradeId) : '');
  const [sort, setSort] = useState(() => showSort ? (extraInitial('pickerSort', remote?.initial.filters.sort) || defaultSort) : '');
  const extended = showPositionFilter || showGradeFilter;
  const extraParams = (): Record<string, string> => ({
    ...(showPositionFilter ? { pickerPosition: positionId } : {}),
    ...(showGradeFilter ? { pickerGrade: gradeId } : {}),
    ...(showSort ? { pickerSort: sort } : {}),
  });
  const [offset,setOffset]=useState(()=>remote?.initial.offset??0);
  /**
   * 23db5843 — WHICH PAGE OF NAMES IS ON SCREEN, WORKED OUT WHILE DRAWING. Every navigation of the page around this list
   * (opening a side panel, closing it) brings a new server page with a new `contextId`, and that alone used to empty the
   * list for a moment: the rows were taken away first and an effect put the server's own rows back after them.
   *  - The server's page IS the answer when it was read for what HR has chosen here: it is drawn in the same render.
   *  - When HR has chosen something else (page 2, a search the address does not carry), the names on screen stay, usable,
   *    until the new answer replaces them. Only for the same choice, and only while the companies HR may see are the same:
   *    otherwise the list empties and loads. Choosing a name is checked again on the server in any case.
   *  - A change HR makes here (a search, a filter, another page) loads as it always did, in a box that keeps its height.
   */
  const [retry,setRetry]=useState<{contextId:string;n:number}>({contextId:'',n:0});
  const remoteFilters={query,companyId,businessUnitId,departmentId,status,positionId,gradeId,sort};
  const context=remote?.initial.contextId??'',labelMode=remote?.initial.labelMode??'names';
  const choice=employeeChoiceKey(remoteFilters,offset,labelMode);
  const remoteKey=remote?context+choice+':'+(retry.contextId===context?retry.n:0):'';
  const initialKey=remote?context+employeeChoiceKey(remote.initial.filters,remote.initial.offset,labelMode)+':0':'';
  const [remoteState,setRemoteState]=useState<{key:string;data?:EmployeeChoicePage;error?:boolean}>({key:''});
  const answer=!remote?null:remoteKey===initialKey?{data:remote.initial,error:false}:remoteState.key===remoteKey?remoteState:null;
  /** The last page of names that was drawn, and the choice it answered. */
  const [drawn,setDrawn]=useState<{choice:string;page:EmployeeChoicePage}|null>(()=>answer?.data?{choice,page:answer.data}:null);
  if(answer?.data&&(drawn?.page!==answer.data||drawn.choice!==choice))setDrawn({choice,page:answer.data});
  const lastPage=remote&&drawn&&sameCompanies(drawn.page,remote.initial)?drawn.page:null;
  const kept=!answer&&drawn?.choice===choice?lastPage:null;
  const remoteLoading=Boolean(remote&&!answer&&!kept);
  const remoteError=Boolean(answer?.error);
  const remoteData=remote?answer?.data??lastPage??remote.initial:undefined;
  useEffect(()=>{
    if(!remote||remoteKey===initialKey||remoteState.key===remoteKey)return;
    const controller=new AbortController();let current=true;
    const timer=setTimeout(()=>{
      const input={query,companyId,businessUnitId,departmentId,status:status||undefined,offset,limit:remote.initial.limit,labelMode:remote.initial.labelMode,selectedId:selectedId??undefined,
        ...(positionId?{positionId}:{}),...(gradeId?{gradeId}:{}),...(sort?{sort}:{}),...(extended?{extended:true}:{})};
      void fetch(remote.endpoint??'/api/employee-choices',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input),cache:'no-store',credentials:'same-origin',signal:controller.signal})
        .then(async response=>{
          if(!response.ok)throw Error('Employee choices unavailable');
          const data:unknown=await response.json();
          if(!isEmployeeChoicePage(data)||data.limit!==remote.initial.limit||employeeChoiceKey(data.filters,data.offset,data.labelMode)!==choice)throw Error('Employee choices unavailable');
          if(current)setRemoteState({key:remoteKey,data});
        }).catch(()=>{if(current&&!controller.signal.aborted)setRemoteState({key:remoteKey,error:true});});
    },180);
    return()=>{current=false;clearTimeout(timer);controller.abort();};
  },[remoteKey,initialKey,remoteState.key,remote,choice,query,companyId,businessUnitId,departmentId,status,offset,selectedId,positionId,gradeId,sort,extended]);
  /** While names are on their way the box is as tall as it was, so that nothing under it moves up and down again. */
  const namesBox=useRef<HTMLDivElement>(null),namesHeight=useRef(0);
  useLayoutEffect(()=>{
    const box=namesBox.current;
    if(!remote||!box)return;
    if(remoteLoading){if(namesHeight.current)box.style.minHeight=`${namesHeight.current}px`;}
    else{box.style.minHeight='';namesHeight.current=box.offsetHeight;}
  });
  useEffect(() => {
    if (!preservePicker) return;
    const url = new URL(window.location.href);
    const extra = { ...(showPositionFilter ? { pickerPosition: positionId } : {}), ...(showGradeFilter ? { pickerGrade: gradeId } : {}), ...(showSort ? { pickerSort: sort } : {}) };
    for (const [key, value] of Object.entries({pickerQ:query,pickerCompany:companyId,pickerBusinessUnit:businessUnitId,pickerDepartment:departmentId,pickerStatus:status,...extra})) {
      if (value) url.searchParams.set(key,value); else url.searchParams.delete(key);
    }
    if (url.href !== window.location.href) window.history.replaceState(window.history.state, '', url.href);
  }, [preservePicker, query, companyId, businessUnitId, departmentId, status, positionId, gradeId, sort, showPositionFilter, showGradeFilter, showSort]);
  /**
   * 009c8a37 — the More-filters fold, CONTROLLED and DELIBERATELY NOT PERSISTED.
   *
   * `collapsible-card-section.tsx` is the markup convention followed here, but its cookie is not: the
   * reporter asked for the four narrowers to be closed EVERY time the screen opens, and a cookie would
   * reopen them tomorrow. Component state gives exactly the asked-for lifetime — it survives typing,
   * filtering and re-renders while the screen is mounted, and is gone on the next visit.
   *
   * Controlled rather than an uncontrolled `open={false}`: React only writes a DOM prop when its value
   * CHANGES, so an uncontrolled details silently keeps whatever the reader last toggled while React
   * believes it is still closed. Reading the toggle back into state keeps the two in step.
   */
  const [filtersOpen, setFiltersOpen] = useState(false);

  const companyOptions = useMemo(() => {
    if(remote)return remoteData?.companyOptions??[];
    const seen = new Map<string, string>();
    for (const e of employees) seen.set(e.companyId, e.company);
    return [...seen.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [employees,remote,remoteData]);

  // BU / department options derive from the currently company-scoped set (no extra query).
  const inCompany = useMemo(
    () => (companyId ? employees.filter((e) => e.companyId === companyId) : employees),
    [employees, companyId],
  );
  const businessUnitOptions = useMemo(() => {
    if(remote)return remoteData?.businessUnitOptions??[];
    return organisationFilterChoices(inCompany.map(e=>({id:e.businessUnitId,name:e.businessUnit,code:e.businessUnitCode})));
  }, [inCompany,remote,remoteData]);
  const departmentOptions = useMemo(() => {
    if(remote)return remoteData?.departmentOptions??[];
    return organisationFilterChoices(inCompany.map(e=>({id:e.departmentId,name:e.department,code:e.departmentCode})));
  }, [inCompany,remote,remoteData]);
  const positionOptions = remoteData?.positionOptions ?? [];
  const gradeOptions = remoteData?.gradeOptions ?? [];

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    let base = companyId ? employees.filter((e) => e.companyId === companyId) : employees;
    if (businessUnitId) base = base.filter((e) => e.businessUnitId === businessUnitId);
    if (departmentId) base = base.filter((e) => e.departmentId === departmentId);
    if (status) base = base.filter((e) => e.status === status);
    if (q) {
      base = base.filter(
        (e) => e.name.toLowerCase().includes(q) || (e.employeeCode ?? '').toLowerCase().includes(q),
      );
    }
    return base;
  }, [employees, query, companyId, businessUnitId, departmentId, status]);
  const results = useMemo(() => remote?(remoteLoading||remoteError?[]:remoteData?.rows??[]):filtered.slice(0,SCOPE_PANEL_CAP),[remote,remoteLoading,remoteError,remoteData,filtered]);
  const capped = !remote&&filtered.length > SCOPE_PANEL_CAP;

  const select = (id: string) => {
    // The screen's own filters ride along; anything it did NOT list is dropped on purpose, because a
    // param scoped to the PREVIOUS employee (a payslip id, a page number) is wrong for the next one.
    const qs = preservedParams(preserve);
    if (preservePicker) {
      for (const [key, value] of Object.entries({ pickerQ: query, pickerCompany: companyId, pickerBusinessUnit: businessUnitId, pickerDepartment: departmentId, pickerStatus: status, ...extraParams() })) {
        if (value) qs.set(key, value); else qs.delete(key);
      }
    }
    qs.set(selectParam, id);
    // 73772a36 — tell the workspace beside the list, BEFORE navigating, so it can clear the outgoing person at once.
    if (announceSelection) window.dispatchEvent(new CustomEvent<EmployeePanelSelectDetail>(EMPLOYEE_PANEL_SELECT_EVENT, { detail: { id } }));
    const address = `${basePath}?${qs.toString()}`, stay = besideWorkspace && window.matchMedia?.('(min-width: 64rem)').matches;
    startTransition(() => (stay ? router.push(address, { scroll: false }) : router.push(address)));
  };
  /**
   * bd14b7e2 — the same navigation with the selection DROPPED. Expressed as an absent param rather than an
   * empty one: the server reads `?employmentId=` through a scope guard that treats anything it does not
   * recognise as "no selection", and an empty string would take the same path — but only by accident. The
   * URL a reader can bookmark should say what it means.
   */
  const clearSelection = () => {
    const params = preservedParams(preserve);
    params.delete(selectParam); params.delete('page');
    if (preservePicker) {
      for (const [key, value] of Object.entries({ pickerQ: query, pickerCompany: companyId, pickerBusinessUnit: businessUnitId, pickerDepartment: departmentId, pickerStatus: status, ...extraParams() })) {
        if (value) params.set(key, value); else params.delete(key);
      }
    }
    const qs = params.toString();
    startTransition(() => router.push(qs ? `${basePath}?${qs}` : basePath));
  };
  const resetFilters = () => {
    setOffset(0);
    setQuery('');
    setCompanyId('');
    setBusinessUnitId('');
    setDepartmentId('');
    setStatus('');
    if (showPositionFilter) setPositionId('');
    if (showGradeFilter) setGradeId('');
    if (showSort) setSort(defaultSort);
    if (resetToAll) {
      const qs = preservedParams(preserve);
      for (const key of ['pickerQ', 'pickerCompany', 'pickerBusinessUnit', 'pickerDepartment', 'pickerStatus', 'pickerPosition', 'pickerGrade', 'pickerSort', selectParam, 'page']) qs.delete(key);
      startTransition(() => router.push(qs.size ? `${basePath}?${qs}` : basePath));
    }
  };

  /**
   * 009c8a37 — how many of the HIDDEN choices are narrowing the list, so a short list is never a mystery
   * while the fold is closed. The search box is NOT counted: it is the one control that never hides, so
   * counting it would report a narrowing the reader can already see.
   */
  const activeFilterCount = [companyId, businessUnitId, departmentId, status, positionId, gradeId].filter(Boolean).length;
  /**
   * 73772a36 — one removable chip per chosen value, so what narrows the list is visible while the fold is closed.
   * Labels come from the same option lists the selects show; a value with no option (stale URL) reads as its id
   * rather than disappearing, so a chip never hides a filter that is still applied.
   */
  const filterPair = `grid grid-cols-1 gap-3 sm:grid-cols-2 ${besideWorkspace ? 'lg:grid-cols-1' : ''}`;
  const nameOf = (options: { id: string; name: string }[], id: string) => options.find((o) => o.id === id)?.name ?? id;
  const chips: { key: string; label: string; clear: () => void }[] = showFilterChips ? [
    ...(companyId ? [{ key: 'company', label: `${t('filterCompany')}: ${nameOf(companyOptions, companyId)}`, clear: () => { setCompanyId(''); setBusinessUnitId(''); setDepartmentId(''); setPositionId(''); setOffset(0); } }] : []),
    ...(businessUnitId ? [{ key: 'businessUnit', label: `${t('filterBusinessUnit')}: ${nameOf(businessUnitOptions, businessUnitId)}`, clear: () => { setBusinessUnitId(''); setOffset(0); } }] : []),
    ...(departmentId ? [{ key: 'department', label: `${t('filterDepartment')}: ${nameOf(departmentOptions, departmentId)}`, clear: () => { setDepartmentId(''); setOffset(0); } }] : []),
    ...(positionId ? [{ key: 'position', label: `${t('filterPosition')}: ${nameOf(positionOptions, positionId)}`, clear: () => { setPositionId(''); setOffset(0); } }] : []),
    ...(gradeId ? [{ key: 'grade', label: `${t('filterGrade')}: ${nameOf(gradeOptions, gradeId)}`, clear: () => { setGradeId(''); setOffset(0); } }] : []),
    ...(status ? [{ key: 'status', label: `${t('filterStatus')}: ${status === 'active' ? t('statusActive') : t('statusEnded')}`, clear: () => { setStatus(''); setOffset(0); } }] : []),
  ] : [];

  return (
    /**
     * 009c8a37 REVERSES THE ORIGINAL ORDER ON PURPOSE — say so, or the next reader "restores" it.
     *
     * This panel used to stack Company / Business unit / Department / Status and put Search employee LAST,
     * immediately above the names. The reporter's complaint is that the one box used on every visit was the
     * last one reached and the first name sat five or six controls down. So: search first, the list second,
     * and the four narrowers behind a fold that starts closed.
     *
     * THE ORDER IS NOT A PER-SCREEN CHOICE. Six screens render this component (Fixed Transaction, TP1,
     * Zakat, Individual Payslip, Loans, Transaction View — where bd14b7e2 took it from the Transaction
     * Detail tab alone to all five tabs) and all six change together — which is the point of it being one
     * component, and is what the reporter's consistency request asks for.
     * Individual Transaction draws its OWN list over client state and was reordered to match by hand.
     */
    <div className="space-y-3">
      {/* ── 1. SEARCH, first — with Reset beside it, which also clears the hidden four. ── */}
      <div className="flex flex-wrap items-end gap-3">
        <Field label={t('searchLabel')} className="flex-1">
          <input
            type="search"
            value={query}
            onChange={(e) => {setQuery(e.target.value);setOffset(0);}}
            placeholder={t('searchPlaceholder')}
            className={inputCls}
          />
        </Field>
        <button
          type="button"
          onClick={resetFilters}
          className="h-9 rounded-md border border-border px-3 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          {t('reset')}
        </button>
      </div>

      {/* 73772a36 — the chosen filter values, each removable, and Clear all. Leave Management only. */}
      {chips.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5" data-testid="employee-panel-chips">
          {chips.map((chip) => (
            <button
              key={chip.key}
              type="button"
              onClick={chip.clear}
              aria-label={t('removeFilter', { label: chip.label })}
              className="inline-flex max-w-full items-center gap-1 rounded-full border border-border bg-muted/40 px-2 py-0.5 text-xs text-foreground hover:bg-muted"
            >
              <span className="truncate">{chip.label}</span>
              <span aria-hidden>×</span>
            </button>
          ))}
          <button type="button" onClick={resetFilters} className="text-xs text-primary underline underline-offset-2">
            {t('clearAll')}
          </button>
        </div>
      )}

      {/* 73772a36 — the list order. Leave Management only; the server applies it to the whole matching set. */}
      {showSort && (
        <Field label={t('sortLabel')}>
          <select value={sort} onChange={(e) => { setSort(e.target.value); setOffset(0); }} className={inputCls} data-testid="employee-panel-sort">
            <option value="name_asc">{t('sortNameAsc')}</option>
            <option value="name_desc">{t('sortNameDesc')}</option>
            <option value="code_asc">{t('sortCodeAsc')}</option>
            <option value="code_desc">{t('sortCodeDesc')}</option>
          </select>
        </Field>
      )}

      {/* ── 2. THE NAMES, directly under the search box. ── */}
      <div ref={namesBox} className="max-h-[28rem] divide-y divide-border overflow-y-auto rounded-md border border-border">
        {/* bd14b7e2 — the opt-in "All employees" row, FIRST and inside the same list box, so clearing the
            selection is the same gesture as making one. It is deliberately NOT filtered out by the search
            box: a reader who has typed a name and changed their mind must not have to clear the search to
            find their way back to the whole list. */}
        {allowAll && (
          <ActionButton aria-busy={isPending}
            type="button"
            aria-current={selectedId == null ? 'true' : undefined}
            onClick={clearSelection}
            disabled={isPending}
            className={`flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm transition-colors hover:bg-muted disabled:opacity-60 ${
              selectedId == null ? 'bg-primary/10' : ''
            }`}
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium text-foreground">{t('allEmployees')}</span>
              <span className="block truncate text-xs text-muted-foreground">{t('allEmployeesHint')}</span>
            </span>
            {selectedId == null && (
              <span className="shrink-0 text-xs font-medium text-primary">{t('selectedTag')}</span>
            )}
          </ActionButton>
        )}
        {remoteLoading&&<p role="status" className="px-4 py-6 text-center text-sm text-muted-foreground">{t('loadingEmployees')}</p>}
        {remoteError&&<div role="alert" className="px-4 py-6 text-sm text-muted-foreground">{t('loadFailed')} <button type="button" className="underline" onClick={()=>setRetry(value=>({contextId:context,n:value.contextId===context?value.n+1:1}))}>{t('retry')}</button></div>}
        {!remoteLoading&&!remoteError&&results.length === 0 && (
          <p className="px-4 py-6 text-center text-sm text-muted-foreground">{t('noEmployees')}</p>
        )}
        {results.map((e) => {
          const active = e.employmentId === selectedId;
          return (
            // 1e25a432 — beside the workspace the details say that they are loading. The rows stay as they are, without the spinner
            // that moves every name, and the next choice can be made at once.
            <ActionButton aria-busy={besideWorkspace ? undefined : isPending}
              key={e.employmentId}
              type="button"
              aria-current={active ? 'true' : undefined}
              onClick={() => select(e.employmentId)}
              disabled={(isPending&&!besideWorkspace)||remoteLoading}
              className={`flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm transition-colors hover:bg-muted disabled:opacity-60 ${
                active ? 'bg-primary/10' : ''
              }`}
            >
              <span className="min-w-0 flex-1">
                {/* Every row keeps the room of the word, so the one that gets it does not break its lines anew. */}
                {besideWorkspace && <span aria-hidden={!active} className={`float-right ml-2 text-xs/5 font-medium text-primary ${active ? '' : 'invisible'}`}>{t('selectedTag')}</span>}
                {besideWorkspace ? (
                  // The ID first, then the whole name. `wbr`: with a long word for "Selected" beside it the name begins a new line, and is
                  // not broken inside a word.
                  <span className="block min-w-0 break-words font-medium text-foreground"><EmployeeCode code={e.employeeCode} className="mr-1.5" /><wbr /><span>{e.name}</span></span>
                ) : (
                  <EmployeeName
                    code={e.employeeCode}
                    name={e.name}
                    className="flex truncate font-medium text-foreground"
                  />
                )}
                <span className={`block text-xs text-muted-foreground ${besideWorkspace ? 'break-words' : 'truncate'}`}>
                  {e.company} · {e.businessUnit ?? '—'} · {e.department ?? '—'}
                </span>
              </span>
              {active && !besideWorkspace && <span className="shrink-0 text-xs font-medium text-primary">{t('selectedTag')}</span>}
            </ActionButton>
          );
        })}
      </div>
      {capped && (
        <p className="text-xs text-muted-foreground">
          {t('showingCapped', { cap: SCOPE_PANEL_CAP, total: filtered.length })}
        </p>
      )}
      {remote&&!remoteError&&remoteData&&<div className="flex items-center justify-between gap-2 text-xs text-muted-foreground" aria-label={t('heading')} aria-busy={remoteLoading||undefined}>
        <button type="button" disabled={offset===0||(isPending&&!besideWorkspace)||remoteLoading} onClick={()=>setOffset(Math.max(0,offset-remoteData.limit))} className="rounded border border-border px-2 py-1 disabled:opacity-50">{t('previousPage')}</button>
        <span>{t('pageRange',{from:remoteData.rows.length?remoteData.offset+1:0,to:remoteData.rows.length?remoteData.offset+remoteData.rows.length:0,total:remoteData.total})}</span>
        <button type="button" disabled={remoteData.offset+remoteData.rows.length>=remoteData.total||(isPending&&!besideWorkspace)||remoteLoading} onClick={()=>setOffset(offset+remoteData.limit)} className="rounded border border-border px-2 py-1 disabled:opacity-50">{t('nextPage')}</button>
      </div>}

      {/* ── 3. THE FOUR NARROWERS, folded away and closed on arrival. ── */}
      <details
        className="group rounded-md border border-border"
        open={filtersOpen}
        onToggle={(e) => setFiltersOpen(e.currentTarget.open)}
      >
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-sm font-medium group-open:border-b group-open:border-border [&::-webkit-details-marker]:hidden">
          <span>{t('moreFilters')}</span>
          <span className="flex items-center gap-2">
            {/* The count exists so a list narrowed by something CLOSED is never a mystery. */}
            {activeFilterCount > 0 && (
              <span className="text-xs font-semibold text-primary">
                {t('moreFiltersActive', { count: activeFilterCount })}
              </span>
            )}
            <span aria-hidden className="text-xs text-muted-foreground group-open:rotate-180">
              ▾
            </span>
          </span>
        </summary>
        <div className="grid grid-cols-1 gap-3 p-3">
          <Field label={t('filterCompany')}>
            <select
              value={companyId}
              onChange={(e) => {
                setCompanyId(e.target.value);
                setOffset(0);
                setBusinessUnitId('');
                setDepartmentId('');
                // 73772a36 — positions are company-scoped, so a new company clears the chosen one (Leave Management).
                if (showPositionFilter) setPositionId('');
              }}
              className={inputCls}
            >
              <option value="">{t('allCompanies')}</option>
              {companyOptions.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
          <div className={filterPair}>
            <Field label={t('filterBusinessUnit')}>
              <select value={businessUnitId} onChange={(e) => {setBusinessUnitId(e.target.value);setOffset(0);}} className={inputCls}>
                <option value="">{t('allBusinessUnits')}</option>
                {businessUnitOptions.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t('filterDepartment')}>
              <select value={departmentId} onChange={(e) => {setDepartmentId(e.target.value);setOffset(0);}} className={inputCls}>
                <option value="">{t('allDepartments')}</option>
                {departmentOptions.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          {(showPositionFilter || showGradeFilter) && (
            <div className={filterPair}>
              {showPositionFilter && (
                <Field label={t('filterPosition')}>
                  <select value={positionId} onChange={(e) => {setPositionId(e.target.value);setOffset(0);}} className={inputCls} data-testid="employee-panel-position">
                    <option value="">{t('allPositions')}</option>
                    {positionOptions.map((p) => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </select>
                </Field>
              )}
              {showGradeFilter && (
                <Field label={t('filterGrade')}>
                  <select value={gradeId} onChange={(e) => {setGradeId(e.target.value);setOffset(0);}} className={inputCls} data-testid="employee-panel-grade">
                    <option value="">{t('allGrades')}</option>
                    {gradeOptions.map((g) => (
                      <option key={g.id} value={g.id}>{g.name}</option>
                    ))}
                  </select>
                </Field>
              )}
            </div>
          )}
          <Field label={t('filterStatus')}>
            <select value={status} onChange={(e) => {setStatus(e.target.value);setOffset(0);}} className={inputCls}>
              <option value="">{t('allStatuses')}</option>
              <option value="active">{t('statusActive')}</option>
              <option value="ended">{t('statusEnded')}</option>
            </select>
          </Field>
        </div>
      </details>
    </div>
  );
}
