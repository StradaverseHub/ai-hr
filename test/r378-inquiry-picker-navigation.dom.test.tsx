import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import messages from '../messages/en.json';
import { EmployeeScopePanel } from '../components/collapsible-employee-panel';

const push = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({push}),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

/** 0c66303a — the tab strip of Employee Leave Inquiry, which read these choices from the address, is gone. That the list keeps them in
 *  the address, and shows them again, is what Leave Management relies on. */
const inAddress = () => Object.fromEntries(new URLSearchParams(window.location.search));

function Surface() {
  return <NextIntlClientProvider locale="en" messages={messages}>
    <EmployeeScopePanel basePath="/admin/leave-config/leave-management" selectedId="employment-selected" selectParam="emp" preservePicker preserve={{q:'ANNUAL',pickerQ:'old'}} employees={[
      {employmentId:'employment-selected',name:'Fixture employee',employeeCode:'FX',company:'Fixture company',companyId:'company',department:'Fixture department',departmentId:'department',businessUnit:'Fixture unit',businessUnitId:'unit',status:'active'},
    ]} />
  </NextIntlClientProvider>;
}

describe('inquiry picker navigation without reselecting', () => {
  beforeEach(() => {
    push.mockClear();
    window.history.replaceState(null,'','/admin/leave-config/leave-management?emp=employment-selected&q=ANNUAL&type=leave-type&pickerQ=old');
  });
  it('keeps the choices of the list in the address, with the employee and the page’s own values, and shows them again', () => {
    const view=render(<Surface />);
    fireEvent.change(screen.getByRole('searchbox'),{target:{value:'current search'}});
    fireEvent.change(screen.getByRole('combobox',{name:messages.employeePanel.filterCompany}),{target:{value:'company'}});
    fireEvent.change(screen.getByRole('combobox',{name:messages.employeePanel.filterBusinessUnit}),{target:{value:'unit'}});
    fireEvent.change(screen.getByRole('combobox',{name:messages.employeePanel.filterDepartment}),{target:{value:'department'}});
    fireEvent.change(screen.getByRole('combobox',{name:messages.employeePanel.filterStatus}),{target:{value:'active'}});
    expect(window.location.pathname).toBe('/admin/leave-config/leave-management');
    expect(inAddress()).toEqual({emp:'employment-selected',q:'ANNUAL',type:'leave-type',pickerQ:'current search',pickerCompany:'company',pickerBusinessUnit:'unit',pickerDepartment:'department',pickerStatus:'active'});
    expect(push).not.toHaveBeenCalled();
    view.unmount();
    render(<Surface />);
    expect(screen.getByRole('searchbox')).toHaveValue('current search');
    expect(screen.getByRole('combobox',{name:messages.employeePanel.filterCompany})).toHaveValue('company');
  });
  it('Reset clears the choices of the list and leaves the rest of the address', () => {
    render(<Surface />);
    fireEvent.change(screen.getByRole('searchbox'),{target:{value:'current search'}});
    fireEvent.click(screen.getByRole('button',{name:messages.employeePanel.reset}));
    expect(inAddress()).toEqual({emp:'employment-selected',q:'ANNUAL',type:'leave-type'});
    expect(push).not.toHaveBeenCalled();
  });
});
