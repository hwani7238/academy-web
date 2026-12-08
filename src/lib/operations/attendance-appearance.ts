import { passCoversFirst, receiptComplete } from './pass-settlement';
import { invoiceCycleStart } from './billing-display';
import { seoulDay, type Account, type Attendance, type Invoice, type Snapshot } from './model';

type Legacy = NonNullable<Snapshot['legacyAttendance']>[number];

export function legacyAttendanceAppearance(row: Pick<Legacy, 'value' | 'color' | 'status'>) {
  if (row.status) return { tone: row.status, label: row.status === 'present' ? '' : ({ absent: '결석', makeup: '보강', makeup_reserved: '보강 예약', late_cancel: '당일 취소', travel: '여행', sick: '병가', paused: '수강 일시 정지', excused_sick: '질병 인정 결석', cancelled: '취소' }[row.status] || '') };
  const color = row.color.toUpperCase().replace(/^#/, '').replace(/^FF(?=.{6}$)/, '');
  if (['CCCCCC', 'D9D9D9', 'B7B7B7'].includes(color) || /결석/.test(row.value)) return { tone: 'absent', label: '결석' };
  if (color === 'FF9900' || /보강/.test(row.value)) return { tone: 'makeup', label: '보강' };
  if (['FF00FF', '9900FF'].includes(color)) return { tone: 'payment-due', label: '결제' };
  if (/여행/.test(row.value)) return { tone: 'travel', label: '여행' };
  if (/병가/.test(row.value)) return { tone: 'sick', label: '병가' };
  return { tone: 'present', label: '' };
}

export function attendancePaymentDue(row: Pick<Attendance, 'day' | 'status' | 'units'>, account?: Account, invoice?: Invoice) {
  if (account?.billingExempt || !invoice || invoice.status !== 'open' || invoice.paid >= invoice.amount || row.units <= 0 || !['present', 'makeup'].includes(row.status || 'present')) return false;
  // A linked first-lesson date is authoritative, including an ordinary renewal.
  const firstLesson = invoice.lessonDate || invoice.cycleStart;
  if (firstLesson) return row.day >= firstLesson;
  // An ordinary renewal invoice is created on the final paid lesson. Only
  // subsequent lessons while the balance is negative belong to the unpaid pass.
  const created = new Date(invoice.createdAt);
  return Boolean(account && account.remaining < 0 && Number.isFinite(created.getTime()) && row.day > seoulDay(created));
}

export function isFirstLesson(sequence: string | undefined, status: Attendance['status']) {
  // A same-day cancellation still starts a payable pass. Keep collection
  // independent of whether the owner deducted a lesson for that cancellation.
  return ['present', 'late_cancel'].includes(status || 'present') && Boolean(sequence?.split('·').some(value => Number(value) === 1));
}

export function paidFirstLesson(sequence: string | undefined, status: Attendance['status'], paymentDue: boolean, confirmed = false) {
  return confirmed && !paymentDue && isFirstLesson(sequence, status);
}

// Only a receipt explicitly linked to this pass can confirm its first lesson.
// Collection/creation dates cannot distinguish late payment from prepayment.
// Unlinked paid invoices remain available for the owner to associate manually.
export function confirmedFirstLessons(invoices: Invoice[], cycleFirstDays: Record<string, string[]>, firstLessonTimes: Record<string, string> = {}) {
  const byLesson = new Map<string, Invoice[]>();
  for (const invoice of invoices) {
    if (invoice.status === 'cancelled') continue;
    const day = invoiceCycleStart(invoice, cycleFirstDays, firstLessonTimes);
    if (!day) continue;
    const key = `${invoice.studentId}_${day}`;
    byLesson.set(key, [...(byLesson.get(key) || []), invoice]);
  }
  return new Set([...byLesson].filter(([, rows]) => rows.every(i => receiptComplete(i))).map(([key]) => key));
}

// Projected first lessons need the same payment check before the child arrives.
// Include real cycle dates so an old receipt cannot pay a later forecast cycle.
export function unpaidForecastFirstLessons(forecast: Map<string, string>, invoices: Invoice[], cycleFirstDays: Record<string, string[]>, firstLessonTimes: Record<string, string> = {}, paidFirstSlots?: ReadonlySet<string>) {
  const cycles = Object.fromEntries(Object.entries(cycleFirstDays).map(([id, days]) => [id, [...days]]));
  const firstKeys: string[] = [];
  const times = { ...firstLessonTimes };
  for (const [key, label] of forecast) {
    if (!isFirstLesson(label, 'present')) continue;
    const studentId = key.slice(0, -11), day = key.slice(-10);
    const days = cycles[studentId] ||= [];
    if (!days.includes(day)) days.push(day);
    firstKeys.push(key);
    times[key] = 'forecast';
  }
  const confirmed = confirmedFirstLessons(invoices, cycles, times);
  return new Set(firstKeys.filter(key => !confirmed.has(key) && !paidFirstSlots?.has(key)));
}

export function importedAttendanceAppearance(row: Legacy, account?: Account, invoice?: Invoice, confirmed = false) {
  const appearance = legacyAttendanceAppearance(row);
  if (row.status === 'cancelled') return appearance;
  if (account?.billingExempt) return appearance.tone === 'payment-due' ? {tone:'present',label:''} : appearance;
  const status = appearance.tone === 'payment-due' ? 'present' : appearance.tone as Attendance['status'];
  const due = attendancePaymentDue({ day: row.day, status, units: 1 }, account, invoice);
  if (due) return { tone: 'payment-due', label: '결제 필요' };
  if (isFirstLesson(row.value, status)) {
    const prefix = status === 'late_cancel' ? '당일 취소 · ' : '';
    return confirmed
      ? { tone: 'paid-first', label: `${prefix}결제 완료` }
      : { tone: 'payment-due', label: `${prefix}결제 확인 필요` };
  }
  return appearance;
}


export function unpaidAttendanceCycles(records: Attendance[], confirmed: Set<string>, prior: string[] = []) {
  return new Set([...prior, ...records.filter(r => r.status === 'present' && r.unpaidCycleStart).map(r => `${r.studentId}_${r.unpaidCycleStart}`)].filter(key => !confirmed.has(key)));
}

export function lessonCycleStart(studentId: string, day: string, cycleFirstDays: Record<string, string[]>) {
  return [...(cycleFirstDays[studentId] || [])].filter(start => start <= day).sort().at(-1) || day;
}


export function isUnpaidAttendance(row: Attendance, cycleFirstDays: Record<string, string[]>, pending: Set<string>) {
  if ((row.status || 'present') !== 'present') return false;
  const markedStarts = [...pending].filter(key => key.startsWith(`${row.studentId}_`)).map(key => key.slice(-10));
  const start = row.unpaidCycleStart || lessonCycleStart(row.studentId, row.day, { [row.studentId]: [...(cycleFirstDays[row.studentId] || []), ...markedStarts] });
  return pending.has(`${row.studentId}_${start}`);
}


// Shared by the monthly cell and its selected-day payment-priority sort.
export function monthlyPaymentDue({ key, row, original, account, invoice, sequence, confirmedFirst, cycleFirstDays, unpaidCycles, unpaidForecastFirst }: {
  key: string; row?: Attendance; original?: Legacy; account?: Account; invoice?: Invoice;
  sequence: Map<string, string>; confirmedFirst: Set<string>; cycleFirstDays: Record<string, string[]>;
  unpaidCycles: Set<string>; unpaidForecastFirst: Set<string>;
}): boolean {
  if (account?.billingExempt) return false;
  if (row) return isUnpaidAttendance(row, cycleFirstDays, unpaidCycles)
    || attendancePaymentDue(row, account, invoice)
    || (isFirstLesson(sequence.get(key), row.status) && !confirmedFirst.has(key));
  if (original) return importedAttendanceAppearance(original, account, invoice, confirmedFirst.has(key)).tone === 'payment-due';
  return unpaidForecastFirst.has(key);
}

// A moved first lesson remains attached to its pass even when its display date changes.
export function confirmedPassLessons(invoices: Invoice[], records: Attendance[], cycles: Record<string,string[]>, times: Record<string,string>, labels: Map<string,string>, paidFirstSlots?: ReadonlySet<string>) {
 const result=confirmedFirstLessons(invoices,cycles,times);
 for(const key of paidFirstSlots||[])result.add(key);
 for(const row of records){if(!row.passId)continue;const linked=invoices.filter(i=>i.passId===row.passId&&i.studentId===row.studentId&&i.status!=='cancelled');if(linked.length&&linked.every(i=>receiptComplete(i)&&passCoversFirst(i,row,cycles[row.studentId]||[]))){const key=row.studentId+'_'+row.day;if(isFirstLesson(labels.get(key),row.status))result.add(key);if(row.unpaidCycleStart)result.add(row.studentId+'_'+row.unpaidCycleStart);}}
 return result;
}

// Keep the stored sheet coordinate/value as evidence, while rendering the same
// recalculated ordinal as native attendance after a historical edit.
export function canonicalLegacyDisplay(row:Legacy|undefined,account:Account|undefined,labels:Map<string,string>){
 if(!row||account?.ledgerVersion!==2)return row;
 const value=['paused','excused_sick','cancelled'].includes(row.status||'')?'':labels.get(`${row.studentId}_${row.day}`);
 return value===undefined?row:{...row,value};
}
