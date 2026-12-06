import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { getLocale } from '@ubay/shared';
import { LanguageSwitcher } from './LanguageSwitcher';
import { StateBadge } from './StateBadge';
import { StatusPanel } from '../features/checkout/StatusPanel';

function InteractivePreview() {
  const [value, setValue] = useState('0x1234');
  return <><LanguageSwitcher /><input aria-label="Buyer input" value={value} onChange={(e) => setValue(e.target.value)} />
    <StateBadge state="AWAITING_PAYMENT" /><StatusPanel state="CONFIRMING" itemName="Dream Town Lantern" confirmations={{ current: 1, required: 2 }} /></>;
}

it('switches live status copy and document language without resetting user input or payment state', () => {
  render(<InteractivePreview />);
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '0xabcdef' } });
  fireEvent.change(screen.getByRole('combobox', { name: 'Language' }), { target: { value: 'zh-TW' } });
  expect(getLocale()).toBe('zh-TW');
  expect(document.documentElement.lang).toBe('zh-TW');
  expect(screen.getByText('等待付款')).toBeInTheDocument();
  expect(screen.getByText('確認中 1/2')).toBeInTheDocument();
  expect(screen.getByRole('textbox')).toHaveValue('0xabcdef');
  expect(screen.queryByText('已付款')).toBeNull();
  fireEvent.change(screen.getByRole('combobox', { name: '語言' }), { target: { value: 'en' } });
  expect(screen.getByText('Awaiting payment')).toBeInTheDocument();
  expect(screen.getByText('Confirming 1/2')).toBeInTheDocument();
});
