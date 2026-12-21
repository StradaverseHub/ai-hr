/**
 * Board 40066191 — components/date-picker-on-click.tsx: a click anywhere in a native date, month,
 * datetime-local or week box opens its calendar (the browser's own showPicker), app-wide, once.
 *
 *  §1 each of the four kinds calls showPicker exactly once per click;
 *  §2 it stays out of the way: disabled, readOnly, inside <fieldset disabled>, type=time / text, the
 *     data-native-picker="off" opt-out, and a click a handler already claimed (preventDefault);
 *  §3 a DateField (r422) is asked once, by itself, not a second time by the global listener;
 *  §4 the keyboard is untouched: focus and keydown never open the calendar;
 *  §5 a showPicker that throws (no user gesture, cross-origin frame) is swallowed, and a browser without
 *     showPicker is simply skipped;
 *  §6 the listener goes away on unmount; the app mounts it once in Providers, and the CSS shows a hand;
 *  §7 the value a form posts is unchanged by a click.
 * jsdom has no HTMLInputElement.prototype.showPicker, so each test installs a spy on the prototype.
 */
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/react';
import { DatePickerOnClick } from '../components/date-picker-on-click';
import { DateField } from '../components/ui/date-field';

type Proto = { showPicker?: () => void };
const proto = HTMLInputElement.prototype as unknown as Proto;
let showPicker: ReturnType<typeof vi.fn>;

beforeEach(() => {
  showPicker = vi.fn();
  proto.showPicker = showPicker as unknown as () => void;
});
afterEach(() => {
  delete proto.showPicker;
});

function mount(ui: React.ReactNode) {
  return render(<><DatePickerOnClick />{ui}</>);
}
const input = (c: HTMLElement, sel: string) => c.querySelector(sel) as HTMLInputElement;

describe('§1 every date-like kind opens its calendar on a click', () => {
  it.each(['date', 'month', 'datetime-local', 'week'])('type=%s calls showPicker once', (type) => {
    const { container } = mount(<input type={type} name="d" />);
    fireEvent.click(input(container, 'input'));
    expect(showPicker).toHaveBeenCalledTimes(1);
    expect(showPicker.mock.contexts[0], 'on the clicked box itself').toBe(input(container, 'input'));
  });
});

describe('§2 boxes that stay closed', () => {
  it.each([
    ['disabled', <input key="a" type="date" disabled />],
    ['readOnly', <input key="b" type="date" readOnly />],
    ['inside a disabled fieldset', <fieldset key="c" disabled><input type="date" /></fieldset>],
    ['a time box', <input key="d" type="time" />],
    ['a text box', <input key="e" type="text" />],
    ['opted out', <div key="f" data-native-picker="off"><input type="date" /></div>],
    ['a click already claimed', <input key="g" type="date" onClick={(e) => e.preventDefault()} />],
  ])('%s', (_label, ui) => {
    const { container } = mount(ui);
    fireEvent.click(input(container, 'input'));
    expect(showPicker).not.toHaveBeenCalled();
  });

  it('non-vacuous: the same markup without the guard opens', () => {
    const { container } = mount(<fieldset><input type="date" /></fieldset>);
    fireEvent.click(input(container, 'input'));
    expect(showPicker).toHaveBeenCalledTimes(1);
  });
});

describe('§3 DateField is asked once', () => {
  it('its own handler opens the calendar and the global listener does not repeat it', () => {
    const { container } = mount(<DateField name="hiredOn" defaultValue="2026-01-31" label="Join Date" />);
    fireEvent.click(input(container, 'input[type="date"]'));
    expect(showPicker).toHaveBeenCalledTimes(1);
  });
});

describe('§4 the keyboard is untouched', () => {
  it('focus, Tab, Space, digits and Enter on a raw date box never open the calendar', () => {
    const { container } = mount(<input type="date" />);
    const el = input(container, 'input');
    el.focus();
    fireEvent.focus(el);
    for (const key of ['Tab', ' ', '1', 'Enter', 'ArrowDown']) fireEvent.keyDown(el, { key });
    expect(showPicker).not.toHaveBeenCalled();
  });
});

describe('§5 browsers that refuse or lack showPicker', () => {
  it('a throwing showPicker is swallowed', () => {
    proto.showPicker = vi.fn(() => {
      throw new DOMException('no user gesture', 'NotAllowedError');
    });
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { container } = mount(<input type="date" />);
    expect(() => fireEvent.click(input(container, 'input'))).not.toThrow();
    expect(proto.showPicker).toHaveBeenCalledTimes(1);
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it('without showPicker nothing is called and nothing throws', () => {
    delete proto.showPicker;
    const { container } = mount(<input type="date" />);
    expect(() => fireEvent.click(input(container, 'input'))).not.toThrow();
  });
});

describe('§6 mounting', () => {
  it('removes its listener on unmount', () => {
    const { container, unmount } = mount(null);
    unmount();
    const el = document.createElement('input');
    el.type = 'date';
    document.body.appendChild(el);
    fireEvent.click(el);
    expect(showPicker).not.toHaveBeenCalled();
    el.remove();
    expect(container.childElementCount).toBe(0);
  });

  it('is mounted once for the whole app, in Providers, and the CSS shows a hand on enabled boxes only', () => {
    const providers = readFileSync('app/providers.tsx', 'utf8');
    expect(providers.match(/<DatePickerOnClick \/>/g)).toHaveLength(1);
    const css = readFileSync('app/globals.css', 'utf8');
    expect(css).toContain(
      "input:is([type='date'], [type='month'], [type='datetime-local'], [type='week']):not(:disabled):not([readonly])",
    );
  });
});

describe('§7 the posted value is unchanged', () => {
  it('a form posts the same ISO date before and after a click', () => {
    const { container } = mount(<form><input type="date" name="from" defaultValue="2026-08-10" /></form>);
    const form = container.querySelector('form') as HTMLFormElement;
    const before = new FormData(form).get('from');
    fireEvent.click(input(container, 'input'));
    expect(showPicker).toHaveBeenCalledTimes(1);
    expect(new FormData(form).get('from')).toBe(before);
    expect(before).toBe('2026-08-10');
  });
});
