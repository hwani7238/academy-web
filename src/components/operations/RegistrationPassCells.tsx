import type { Account } from '@/lib/operations/model';
import { ScheduleSummary } from './ScheduleSummary';

const won = (amount: number) => amount.toLocaleString('ko-KR') + '원';
const shortDate = (day: string) => day.slice(5).replace('-', '/');

export function RegistrationPassCells({ account, name, today, busy, editPass, editSchedule }: {
  account?: Account;
  name: string;
  today: string;
  busy: boolean;
  editPass: (account: Account) => void;
  editSchedule: (account: Account) => void;
}) {
  if (!account) return <><td>설정 전</td><td>—</td></>;

  // Preview the reservation without activating it or crediting any lessons.
  const next = account.nextPass;
  const preview = account.remaining <= 0 ? next : null;
  const units = preview?.units ?? account.planUnits;
  const amount = preview?.amount ?? account.planAmount;

  return <>
    <td>
      <button type="button" className="remaining-value" disabled={busy} aria-label={`${name} 수강권 관리`}
        title="수강권 변경 · 다음 수강권 예약 · 이전 이력 수정" onClick={() => editPass(account)}>{units}회</button>
      {preview ? <small className="next-pass-label">
        {preview.mode === 'date' && `${shortDate(preview.start)}부터 · `}첫 출석 전
      </small> : <>
        {account.currentPassStart && account.currentPassStart > today &&
          <small>{shortDate(account.currentPassStart)} 시작 예정</small>}
        {next && <small className="next-pass-label">
          다음 {next.units}회{!account.billingExempt && ` · ${won(next.amount)}`}<br/>
          {next.mode === 'date' ? `${shortDate(next.start)}부터` : '잔여 소진 후'}
        </small>}
      </>}
      <small><ScheduleSummary schedule={account.schedule} today={today} busy={busy} onClick={() => editSchedule(account)}/></small>
    </td>
    <td>{account.billingExempt ? '수납 불필요' : won(amount)}</td>
  </>;
}
