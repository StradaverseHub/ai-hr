import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import {NextIntlClientProvider} from 'next-intl';
import {enWithAiCentre as messages} from './helpers/ai-centre-messages';
import type {SessionContext} from '../db/client';

const route=vi.hoisted(()=>({pathname:'/'}));
vi.mock('next/navigation',()=>({
  usePathname:()=>route.pathname,
  useSearchParams:()=>new URLSearchParams(),
  redirect:vi.fn(),
}));
vi.mock('../lib/session',()=>({getSession:vi.fn()}));
vi.mock('../core/entitlements',()=>({isModuleEnabled:vi.fn()}));

import {hasTeamAccess} from '../lib/authz';
import {Sidebar} from '../components/sidebar';
import {NavIndexProvider,useNavIndex} from '../components/nav-index-context';

afterEach(()=>{cleanup();route.pathname='/';});

// 3f7f9416: My Team moved from People > Team to Attendance > Team. Placement only. The row is still declared by the
// leave pack and gated by canAccessTeam, so it is NOT gated on the attendance entitlement: enabledModules ['leave']
// below is the tenant without the attendance module, and Attendance must still open as a module holding My Team.
function rail(roles:string[],{collapsed=false,enabledModules=['leave'] as string[]|null}={}) {
  const session={roles} as SessionContext;
  // Root layout deliberately gives partners an administration rail. That is not team authority.
  const isAdmin=roles.some(role=>['hr_admin','super_admin','payroll_partner','performance_comp_partner'].includes(role));
  return render(<NextIntlClientProvider locale="en" messages={messages}>
    <Sidebar isAdmin={isAdmin} canApprove={roles.includes('manager')} canAccessTeam={hasTeamAccess(session)}
      enabledModules={enabledModules} defaultCollapsed={collapsed}/>
  </NextIntlClientProvider>);
}

function openModule(name:string) {
  const trigger=screen.getByRole('button',{name});
  fireEvent.click(trigger);
  return screen.getByRole('navigation',{name});
}

/** People is flattenable: a viewer whose only People row is Team Directory gets a direct link instead of a fly-out. */
function expectPeopleWithoutMyTeam() {
  const trigger=screen.queryByRole('button',{name:messages.nav.modulePeople});
  if(trigger) {
    const people=openModule(messages.nav.modulePeople);
    expect(within(people).getByRole('link',{name:messages.nav.people})).toHaveAttribute('href','/personnel');
    expect(within(people).queryByRole('link',{name:messages.nav.myTeam})).toBeNull();
    expect(within(people).queryByText(messages.nav.sectionTeam)).toBeNull();
  } else expect(screen.getByRole('link',{name:messages.nav.modulePeople})).toHaveAttribute('href','/personnel');
}

describe('My Team keeps its exact role boundary inside Attendance',()=>{
  it.each(['manager','hr_admin','super_admin'])('%s sees My Team under Attendance > Team without optional attendance, and no longer under People',role=>{
    rail([role]);
    const attendance=openModule(messages.nav.moduleAttendance);
    expect(within(attendance).getByRole('link',{name:messages.nav.myTeam})).toHaveAttribute('href','/manage/my-team');
    expect(within(attendance).getByText(messages.nav.sectionTeam)).toBeInTheDocument();
    expectPeopleWithoutMyTeam();
    const leave=openModule(messages.nav.moduleLeave);
    expect(within(leave).getByRole('link',{name:messages.nav.teamLeaveTracker})).toHaveAttribute('href','/leave/tracker?calendar=1');
    expect(within(leave).queryByRole('link',{name:messages.nav.myTeam})).toBeNull();
  });

  it('a plain manager now reaches Team Directory directly from People',()=>{
    rail(['manager']);
    expect(screen.queryByRole('button',{name:messages.nav.modulePeople})).toBeNull();
    expect(screen.getByRole('link',{name:messages.nav.modulePeople})).toHaveAttribute('href','/personnel');
  });

  it.each(['employee','payroll_partner','performance_comp_partner','performance_partner'])('%s retains the calendar but cannot acquire My Team through the broader admin rail',role=>{
    rail([role]);
    expectPeopleWithoutMyTeam();
    const attendanceTrigger=screen.queryByRole('button',{name:messages.nav.moduleAttendance});
    if(attendanceTrigger) {
      const attendance=openModule(messages.nav.moduleAttendance);
      expect(within(attendance).queryByRole('link',{name:messages.nav.myTeam})).toBeNull();
    }
    expect(screen.queryByRole('link',{name:messages.nav.myTeam})).not.toBeInTheDocument();
    const leave=openModule(messages.nav.moduleLeave);
    expect(within(leave).getByRole('link',{name:messages.nav.teamLeaveTracker})).toHaveAttribute('href','/leave/tracker?calendar=1');
  });

  it('an employee in a tenant with attendance sees Attendance without My Team',()=>{
    rail(['employee'],{enabledModules:['attendance','leave']});
    const attendance=openModule(messages.nav.moduleAttendance);
    expect(within(attendance).getByRole('link',{name:messages.nav.attendanceClock})).toHaveAttribute('href','/attendance/clock');
    expect(within(attendance).queryByRole('link',{name:messages.nav.myTeam})).toBeNull();
    expect(within(attendance).queryByText(messages.nav.sectionTeam)).toBeNull();
  });

  it('a manager who also has a partner role retains team access',()=>{
    rail(['manager','payroll_partner']);
    expect(within(openModule(messages.nav.moduleAttendance)).getByRole('link',{name:messages.nav.myTeam})).toHaveAttribute('href','/manage/my-team');
  });

  it('the collapsed manager rail retains the accessible My Team destination',()=>{
    rail(['manager'],{collapsed:true});
    expect(within(openModule(messages.nav.moduleAttendance)).getByRole('link',{name:messages.nav.myTeam})).toHaveAttribute('href','/manage/my-team');
  });

  it.each(['manager','hr_admin'])('the Attendance fly-out orders Mine, Team, HR for a %s with attendance enabled',role=>{
    rail([role],{enabledModules:['attendance','leave']});
    const attendance=openModule(messages.nav.moduleAttendance);
    const mine=within(attendance).getByText(messages.nav.sectionMine,{exact:true});
    const team=within(attendance).getByText(messages.nav.sectionTeam,{exact:true});
    const hr=within(attendance).getByText(messages.nav.sectionHR,{exact:true});
    const myTeam=within(attendance).getByRole('link',{name:messages.nav.myTeam});
    const follows=(a:Node,b:Node)=>Boolean(a.compareDocumentPosition(b)&Node.DOCUMENT_POSITION_FOLLOWING);
    expect(follows(mine,team)).toBe(true);
    expect(follows(team,myTeam)).toBe(true);
    expect(follows(myTeam,hr)).toBe(true);
  });

  it('on the My Team page the breadcrumb parent and Go to entry read Attendance',()=>{
    route.pathname='/manage/my-team';
    const seen:{index?:ReturnType<typeof useNavIndex>}={};
    function Witness(){seen.index=useNavIndex();return null;}
    render(<NextIntlClientProvider locale="en" messages={messages}><NavIndexProvider>
      <Sidebar isAdmin={false} canApprove canAccessTeam enabledModules={['leave']} defaultCollapsed={false}/>
      <Witness/>
    </NavIndexProvider></NextIntlClientProvider>);
    expect(seen.index?.active).toMatchObject({href:'/manage/my-team',label:messages.nav.myTeam,parent:messages.nav.moduleAttendance});
    expect((seen.index?.entries??[]).filter(entry=>entry.href==='/manage/my-team').map(entry=>entry.parent)).toEqual([messages.nav.moduleAttendance]);
  });

  it('the real server shell passes the same role predicate that guards the page',()=>{
    const layout=readFileSync(resolve(process.cwd(),'app/layout.tsx'),'utf8');
    expect(layout).toContain('canAccessTeam={hasTeamAccess(session)}');
    const page=readFileSync(resolve(process.cwd(),'app/manage/my-team/page.tsx'),'utf8');
    expect(page).toContain('await requireTeamAccess(s)');
  });
});
