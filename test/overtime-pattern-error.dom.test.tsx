import {afterEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {NextIntlClientProvider} from 'next-intl';
import en from '../messages/en.json';
import ErrorPage from '../app/admin/attendance/settings/overtime-patterns/error';
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
describe('Overtime Pattern load recovery',()=>{
  // Board a8305c22: the trace is the Error ID (searchable in Security Center > Search Error ID), asked by the digest; it
  // replaced the bare "Support reference" digest line.
  it('retries the failed route and provides a trace without exposing the server error',async()=>{
    const fetchMock=vi.fn(async()=>new Response(JSON.stringify({errorId:'ERR-8K3M-Q7TZ'}),{status:200,headers:{'content-type':'application/json'}}));
    vi.stubGlobal('fetch',fetchMock);
    const retry=vi.fn();render(<NextIntlClientProvider locale="en" messages={en}><ErrorPage error={Object.assign(new Error('PRIVATE SQL salary payload'),{digest:'123456789'})} retry={retry}/></NextIntlClientProvider>);
    expect(screen.getByRole('alert')).toHaveTextContent(en.overtimePatterns.loadFailureHelp);
    await waitFor(()=>expect(screen.getByTestId('error-id')).toHaveTextContent(en.common.errorId.line.replace('{id}','ERR-8K3M-Q7TZ')),{timeout:3000});
    expect(fetchMock).toHaveBeenCalledWith('/api/error-id?digest=123456789',expect.objectContaining({cache:'no-store'}));
    expect(screen.queryByText(/Support reference/)).toBeNull();
    expect(screen.queryByText(/PRIVATE/)).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:en.overtimePatterns.retryLoad}));expect(retry).toHaveBeenCalledOnce();
    expect(screen.getAllByRole('link',{name:en.overtimePatterns.backToSettings})[0]).toHaveAttribute('href','/admin/attendance/settings');
  },10_000);
  it('does not display an arbitrary digest as a support reference',()=>{
    vi.stubGlobal('fetch',vi.fn());
    render(<NextIntlClientProvider locale="en" messages={en}><ErrorPage error={Object.assign(new Error('private'),{digest:'private / query'})} retry={()=>{}}/></NextIntlClientProvider>);
    expect(screen.queryByText(/private/i)).toBeNull();expect(fetch).not.toHaveBeenCalled();
  });
});
