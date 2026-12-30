'use client';
import {TrialDialog,trialGroup,trialOrder} from './TrialLessons';
import {TRIAL_STATUS,type TrialLesson} from '@/lib/operations/trial-lesson';
import {SingleLessonDialog} from './SingleLessonDialog';
import {AdditionalMakeupDialog} from './AdditionalMakeupDialog';
import {additionalMakeupKey} from '@/lib/operations/additional-makeups';
import { LessonReferenceDialog } from './LessonReferenceDialog';
import type { LessonReference } from '@/lib/operations/lesson-reference';
import {MonthlyPaymentDialog} from './MonthlyPaymentDialog';
import { LegacyAttendanceDialog } from './LegacyAttendanceDialog';
import { ScheduleSummary } from './ScheduleSummary';
import { ScheduleDialog, MoveLessonDialog } from './ScheduleDialog';
import { plannedLesson, lessonUnitsOn, scheduleLabel } from '@/lib/operations/schedule';
import { AttendanceRangeDialog, type RangeSelection } from './AttendanceRangeDialog';
import {firstMakeupLinks} from '@/lib/operations/first-makeup-pass';
import { canonicalLegacyDisplay, monthlyPaymentDue, unpaidForecastFirstLessons, legacyAttendanceAppearance, isUnpaidAttendance, unpaidAttendanceCycles, lessonCycleStart, confirmedPassLessons, isFirstLesson, importedAttendanceAppearance, paidFirstLesson } from '@/lib/operations/attendance-appearance';
import {projectLessonLedger} from '@/lib/operations/lesson-ledger';
import type {Attendance} from '@/lib/operations/model';
import { makeupSourceOptions } from '@/lib/operations/makeup-options';
import { attendanceForecastSequence } from '@/lib/operations/attendance-forecast';
import { CloseButton } from './CloseButton';
import { enrollmentState } from '@/lib/operations/lifecycle';
import { AcademyClosureDialog } from './AcademyClosureDialog';
import { ACADEMY_DAYS, academyClosed } from '@/lib/operations/academy-calendar';
import { calendarDay, HOLIDAY_YEARS } from '@/lib/operations/holidays';
import { Fragment, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ATTENDANCE_LABELS, AttendanceStatus, Snapshot, seoulDay, defaultAttendanceUnits } from '@/lib/operations/model';
import { GROUPS, groupName, compareGroups, displayEnrollmentName } from '@/lib/operations/student-order';
import { attendanceMonthDay, orderAttendanceStudents, type AttendanceOrder } from '@/lib/operations/attendance-order';
export function MonthlyAttendance({ data, day, busy, loading, onDayChange, save }: { data: Snapshot; day: string; busy: boolean; loading: boolean; onDayChange: (day: string) => void; save: (v: Record<string, unknown>) => Promise<unknown> }) {
  const [trial,setTrial]=useState<TrialLesson|null>(null);
  const [singleSelection,setSingleSelection]=useState<{studentId:string;day:string}|null>(null);
  const openSingle=useCallback((studentId:string,day:string)=>setSingleSelection({studentId,day}),[]);
  const [closureDay,setClosureDay] = useState('');
  const [additionalRow,setAdditionalRow]=useState<Attendance|null>(null);
  const [referenceEditor, setReferenceEditor] = useState(false);
  const [paymentSelection,setPaymentSelection]=useState<{studentId:string;day:string}|null>(null);
  const openPayment=useCallback((studentId:string,day:string)=>setPaymentSelection({studentId,day}),[]);
  const [legacySelection,setLegacySelection]=useState<{studentId:string;day:string}|null>(null);
  const [scheduleStudent,setScheduleStudent]=useState<string|null>(null);
  const [moveSelection,setMoveSelection]=useState<{studentId:string;from:string}|null>(null);
  const openSchedule=useCallback((id:string)=>setScheduleStudent(id),[]);
  const [moveError,setMoveError]=useState('');
  const [search, setSearch] = useState('');
  const [subject, setSubject] = useState('');
  const subjects = useMemo(() => [...new Set([...GROUPS, ...data.students.map(groupName),...(data.trialLessons||[]).map(trialGroup)])].sort(compareGroups), [data.students,data.trialLessons]);
  const [order, setOrder] = useState<AttendanceOrder>('group');
  const today = seoulDay();
  const accountById = useMemo(() => new Map(data.accounts.map(a => [a.id, a])), [data.accounts]);
  const move=useCallback((studentId:string,from:string,to?:string)=>{
    if(!to){setMoveSelection({studentId,from});return;}
    const account=accountById.get(studentId);if(!account)return;
    setMoveError('');void save({action:'moveLesson',studentId,from,to,expectedUpdatedAt:account.schedule?.updatedAt||''}).catch(e=>setMoveError(e instanceof Error?e.message:'수업일을 옮기지 못했습니다.'));
  },[accountById,save]);
  const invoiceByStudent = useMemo(() => new Map(data.invoices.filter(i => i.status === 'open').map(i => [i.studentId, i])), [data.invoices]);
  const [selected, setSelected] = useState<{ studentId: string; day: string } | null>(null);
  const [rangeSelection,setRangeSelection]=useState<RangeSelection|null>(null);
  const [detailed, setDetailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const quickRef = useRef<HTMLDialogElement>(null);
  useEffect(() => { if(selected && !detailed && quickRef.current && !quickRef.current.open) quickRef.current.showModal(); }, [selected, detailed]);
  const [unpaid, setUnpaid] = useState(false);
  const [status, setStatus] = useState<AttendanceStatus>('present');
  const [units, setUnits] = useState(1); const [note, setNote] = useState(''); const [relatedDay, setRelatedDay] = useState(''); const [error, setError] = useState('');
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (scrollRef.current) scrollRef.current.scrollTop = 0; }, [order, subject, search, day]);
  const dateRef = useRef<HTMLTableCellElement>(null);
  const showDate = () => {
    const wrap = scrollRef.current; const cell = dateRef.current;
    if (wrap && cell) wrap.scrollLeft += cell.getBoundingClientRect().left - wrap.getBoundingClientRect().left - (wrap.querySelector('thead th')?.getBoundingClientRect().width || 190);
  };
  useEffect(() => { if (!loading) showDate(); }, [day, loading]);
  const month = day.slice(0, 7);
  const trials=(data.trialLessons||[]).filter(r=>r.day.startsWith(month)&&r.status!=='cancelled'&&
    r.name.includes(search.trim())&&(!subject||trialGroup(r)===subject)).sort(trialOrder);
  const moveMonth = (offset: number) => {
    onDayChange(attendanceMonthDay(day, offset, today));
  };
  const count = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate();
  const dates = useMemo(() => Array.from({ length: count }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`), [month, count]);
  const lookup = useMemo(() => new Map(data.attendance.map(a => [`${a.studentId}_${a.day}`, a])), [data.attendance]);
  const legacy = useMemo(() => new Map((data.legacyAttendance || []).map(a => [`${a.studentId}_${a.day}`, a])), [data.legacyAttendance]);
  const calendarSequence = useMemo(() => attendanceForecastSequence(data.accounts, data.attendance, data.legacyAttendance || [], data.sequenceContext, dates, today), [data.accounts, data.attendance, data.legacyAttendance, data.sequenceContext, dates, today]);
  const sequenceState = calendarSequence.sequence;
  const sequence = sequenceState.labels;
  const references = useMemo(() => new Map((data.sequenceContext?.references || []).filter(r=>r.day.startsWith(month+'-')).map(r=>[`${r.studentId}_${r.day}`,r])), [data.sequenceContext,month]);
  const displayLegacy = useMemo(() => new Map([...legacy].map(([key,row])=>[key, sequence.has(key) ? {...row,value:sequence.get(key)!} : row])), [legacy,sequence]);
  const confirmedFirst = useMemo(() => confirmedPassLessons([...data.invoices, ...(data.settledInvoices || [])],data.attendance, sequenceState.cycleFirstDays, sequenceState.firstLessonTimes,sequence,sequenceState.paidFirstSlots), [data.invoices, data.settledInvoices,data.attendance,sequence, sequenceState.cycleFirstDays, sequenceState.firstLessonTimes,sequenceState.paidFirstSlots]);
  const unpaidCycles = useMemo(() => unpaidAttendanceCycles(data.attendance, confirmedFirst, data.unpaidCycleKeys), [data.attendance, confirmedFirst, data.unpaidCycleKeys]);
  const missedDates = useMemo(() => selected ? makeupSourceOptions(data, selected.studentId, selected.day, sequenceState.missedLessons) : [], [data, selected, sequenceState.missedLessons]);
  const forecast = calendarSequence.forecast;
  const unpaidForecastFirst = useMemo(() => unpaidForecastFirstLessons(forecast, [...data.invoices, ...(data.settledInvoices || [])], sequenceState.cycleFirstDays, sequenceState.firstLessonTimes,sequenceState.paidFirstSlots), [forecast, data.invoices, data.settledInvoices, sequenceState.cycleFirstDays, sequenceState.firstLessonTimes,sequenceState.paidFirstSlots]);
  const paymentDueStudents = useMemo(() => new Set(data.students.filter(s => monthlyPaymentDue({
    key: `${s.id}_${day}`, row: lookup.get(`${s.id}_${day}`), original: legacy.get(`${s.id}_${day}`),
    account: accountById.get(s.id), invoice: invoiceByStudent.get(s.id), sequence, confirmedFirst,
    cycleFirstDays: sequenceState.cycleFirstDays, unpaidCycles, unpaidForecastFirst,
  })).map(s => s.id)), [data.students, day, lookup, legacy, accountById, invoiceByStudent, sequence, confirmedFirst, sequenceState.cycleFirstDays, unpaidCycles, unpaidForecastFirst]);
  const visibleStudents = useMemo(() => orderAttendanceStudents(data.students.filter(s => enrollmentState(s.lifecycle, today) === 'active' && s.name.includes(search.trim()) && (!subject || groupName(s) === subject)), order, paymentDueStudents), [data.students, today, search, subject, order, paymentDueStudents]);
  const student = data.students.find(s => s.id === selected?.studentId);
  const account = data.accounts.find(a => a.id === selected?.studentId);
  const current = selected ? lookup.get(`${selected.studentId}_${selected.day}`) : undefined;
  const canonicalPreview=useMemo(()=>{const c=selected&&data.sequenceContext?.canonical?.[selected.studentId];if(!c||!account||!selected)return null;const row={...current,id:current?.id||`${selected.studentId}_${selected.day}`,studentId:selected.studentId,day:selected.day,status,units,relatedDay} as Attendance;return projectLessonLedger(account,c.seed,[...c.records.filter(r=>r.day!==selected.day),row],c.invoices,today,selected.day);},[selected,data.sequenceContext,account,current,status,units,relatedDay,today]);
  const selectedCycle = selected ? (current?.unpaidCycleStart || lessonCycleStart(selected.studentId, selected.day, sequenceState.cycleFirstDays)) : '';
  const selectedCyclePaid = Boolean(selected && confirmedFirst.has(`${selected.studentId}_${selectedCycle}`));
  const [revision, setRevision] = useState('');
  const openRange=useCallback((studentId:string,start:string,end:string)=>{setSelected(null);setRangeSelection({studentId,start:start<end?start:end,end:start<end?end:start});},[]);
  const open = useCallback((studentId: string, date: string) => {
    const row = lookup.get(`${studentId}_${date}`);
    if (!row && legacy.has(`${studentId}_${date}`)) { setLegacySelection({studentId,day:date}); return; }
    setUnpaid(Boolean(row?.unpaidCycleStart && !confirmedFirst.has(`${studentId}_${row.unpaidCycleStart}`))); setDetailed(false); setSelected({ studentId, day: date }); setStatus(row?.status || (date>today?'travel':'present')); setUnits(row?.units ?? (date>today?0:lessonUnitsOn(accountById.get(studentId)?.schedule,date))); setNote(row?.note || ''); setRelatedDay(row?.relatedDay || ''); setRevision(row?.updatedAt || ''); setError('');
  }, [lookup, legacy, today, confirmedFirst, accountById]);
  async function commit(nextStatus: AttendanceStatus, nextUnits: number, markUnpaid = unpaid) {
    if (!selected || busy || savingRef.current) return;
    savingRef.current = true; setSaving(true); setError('');
    try { await save({ action: 'recordAttendance', ...selected, status: nextStatus, units: nextUnits, unpaidCycleStart: markUnpaid && nextStatus === 'present' ? (current?.unpaidCycleStart || lessonCycleStart(selected.studentId, selected.day, sequenceState.cycleFirstDays)) : '', note, relatedDay: ['makeup','makeup_reserved'].includes(nextStatus) ? relatedDay : '', expectedUpdatedAt: revision }); setSelected(null); }
    catch(e) { setError(e instanceof Error ? e.message : '저장하지 못했습니다.'); }
    finally { savingRef.current = false; setSaving(false); }
  }
  const regularUnits=selected?lessonUnitsOn(account?.schedule,selected.day):1;
  const course = student?.attendanceGroup || student?.instruments?.[0] || student?.name || '';
  return <><div className="section-head"><div><div className="month-navigation" role="group" aria-label="출석표 월 이동"><button type="button" className="month-arrow" aria-label="이전 달" title="이전 달" disabled={busy} onClick={() => moveMonth(-1)}><span aria-hidden="true">‹</span></button><h2 aria-live="polite">{month} 월별 출석표</h2><button type="button" className="month-arrow" aria-label="다음 달" title="다음 달" disabled={busy} onClick={() => moveMonth(1)}><span aria-hidden="true">›</span></button><button type="button" disabled={busy || month === today.slice(0, 7)} onClick={() => onDayChange(today)}>이번 달</button></div></div><button disabled={loading} onClick={showDate}>조회 날짜 칸 보기</button><label>과목<select value={subject} onChange={e => setSubject(e.target.value)}><option value="">전체 과목</option>{subjects.map(s => <option key={s} value={s}>{s}</option>)}</select></label><label>정렬<select value={order} onChange={e => { const next = e.target.value as AttendanceOrder; setOrder(next); if (next === 'payment' && month === today.slice(0, 7)) onDayChange(today); }}><option value="group">악기별 · 이름 가나다순</option><option value="name">이름 가나다순</option><option value="payment">당일 결제 필요 학생 우선</option></select></label>{order === 'payment' && <label>정렬 기준일<input type="date" value={day} disabled={busy} onInput={e => {if(e.currentTarget.value)onDayChange(e.currentTarget.value);}} /></label>}<label>학생 찾기<input value={search} onChange={e => setSearch(e.target.value)} placeholder="이름" /></label></div>
    <p className="month-help">전체 {visibleStudents.length}건 {!!trials.length&&<span>· 시범 레슨 {trials.length}건 </span>}{dates[count-1]>=today && <button type="button" disabled={busy||loading} onClick={()=>setClosureDay(day<today?today:day)}>휴원일 설정</button>} <button type="button" disabled={busy||loading} onClick={()=>setReferenceEditor(true)}>장부 회차 맞추기</button></p>
    <p className="month-color-legend" aria-label="출석표 색상 안내"><span className="forecast">예정 회차</span><span className="present">수업 횟수</span><span className="paid-first">수납 확인된 1회차</span><span className="makeup">보강</span><span className="absent">결석</span><span className="payment-due">결제 필요 수업</span><span className="payment-due payment-first">결제 필요 1회차</span></p>
    {month === '2026-10' && <p className="month-help academy-calendar-note">10월 3일 정상 수업 · 5일·9일 휴원 — 휴원일은 예정 회차에서 제외됩니다.</p>}
    {moveError && <p className="error" role="alert">{moveError}</p>}
    {loading ? <p className="empty" role="status">{month} 출석표를 불러오고 있습니다…</p> : <div className="table-wrap monthly-scroll" ref={scrollRef}><table className="monthly-table" style={{minWidth:190 + count * 32}}><colgroup><col style={{width:190}} />{dates.map(d=><col key={d} />)}</colgroup><thead><tr><th>학생 / 현재 잔여</th>{dates.map((d,i)=>{
      const calendar=calendarDay(d), closed=academyClosed(d,data.academyCalendar);
      const weekday=['일','월','화','수','목','금','토'][calendar.weekday];
      const status=closed?'학원 휴원':ACADEMY_DAYS[d]?'학원 운영':'';
      const label=[d+' '+weekday,calendar.holiday,status].filter(Boolean).join(' · ');
      const caption=<>{i+1}<small>{weekday}</small>{status&&<small className="academy-day-label">{closed?'휴원':'운영'}</small>}</>;
      return <th key={d} scope="col" ref={d===day?dateRef:undefined} aria-label={label}
        className={`${d===today?'month-today':''} ${calendar.className} ${closed?'academy-closed':''}`}>
        {d<today?<span title={label}>{caption}</span>:<button type="button" className="academy-day-toggle" disabled={busy}
          title={label+' · 휴원일 설정'} aria-label={label+' · '+(closed?'휴원 해제':'휴원 설정')}
          onClick={()=>setClosureDay(d)}>{caption}</button>}
      </th>;
    })}</tr></thead><tbody>
      {visibleStudents.map((s, index) => <Fragment key={s.id}>
        {order === 'group' && (index === 0 || groupName(visibleStudents[index - 1]) !== groupName(s)) && <tr className="monthly-group-heading"><th colSpan={dates.length + 1}><span>{groupName(s)}</span></th></tr>}
        <MonthlyRow key={s.id} academyCalendar={data.academyCalendar} student={s} account={accountById.get(s.id)} invoice={invoiceByStudent.get(s.id)} dates={dates} today={today} lookup={lookup} legacy={displayLegacy} references={references} sequence={sequence} confirmedFirst={confirmedFirst} unpaidCycles={unpaidCycles} cycleFirstDays={sequenceState.cycleFirstDays} forecast={forecast} unpaidForecastFirst={unpaidForecastFirst} busy={busy} open={open} openPayment={openPayment} openRange={openRange} openSchedule={openSchedule} move={move} />
      </Fragment>)}
      {!!trials.length&&<tr className="monthly-group-heading"><th colSpan={dates.length+1}><span>시범 레슨</span></th></tr>}
      {trials.map(r=><tr key={'trial-'+r.id}><th><strong>{r.name} · {r.group}</strong><small>시범 레슨 1회 {r.time}</small></th>
        {dates.map(d=><td key={d}>{d===r.day&&<button type="button" className={'trial-state '+r.status} disabled={busy}
          aria-label={r.name+' '+r.group+' '+r.day+' 시범 레슨 '+TRIAL_STATUS[r.status]} onClick={()=>setTrial(r)}>
          {TRIAL_STATUS[r.status]}<small>{r.time}</small></button>}</td>)}</tr>)}
    </tbody></table></div>}{!loading && !visibleStudents.length && !trials.length && <p className="empty">선택한 과목과 이름에 해당하는 학생이 없습니다.</p>}

    {!HOLIDAY_YEARS.includes(Number(month.slice(0, 4))) && <p className="month-help">이 연도의 공휴일 자료는 아직 등록되지 않아 주말 색상만 표시합니다.</p>}<p className="month-help">표시 수강권 {visibleStudents.length}건 · 과목별 수강권은 출결·잔여 횟수·결제를 각각 관리합니다. 기존 통합 수강권은 분리 확인이 필요합니다. 제목 옆 화살표로 월을 이동하고, 미래 날짜에도 여행·결석·병가와 보강 예약을 미리 표시할 수 있습니다. 수동 기록은 보호자에게 출석 알림을 보내지 않습니다.</p>
    {trial&&<TrialDialog row={trial} save={save} close={()=>setTrial(null)}/>}
    {singleSelection && accountById.has(singleSelection.studentId) && <SingleLessonDialog account={accountById.get(singleSelection.studentId)!} initialDay={singleSelection.day} save={save} close={()=>setSingleSelection(null)}/>}
    {closureDay && <AcademyClosureDialog initialDay={closureDay} data={data} dates={dates} today={today} busy={busy} save={save} close={()=>setClosureDay('')}/>}
    {additionalRow && <AdditionalMakeupDialog data={data} row={additionalRow} missedLessons={sequenceState.missedLessons} save={save} close={()=>setAdditionalRow(null)}/>}
    {referenceEditor && <LessonReferenceDialog data={data} month={month} save={save} close={()=>setReferenceEditor(false)}/>}
    {paymentSelection && accountById.has(paymentSelection.studentId) && <MonthlyPaymentDialog key={`${paymentSelection.studentId}_${paymentSelection.day}`} data={data} studentId={paymentSelection.studentId} day={paymentSelection.day} save={save} close={()=>setPaymentSelection(null)}/>}
    {legacySelection && legacy.get(`${legacySelection.studentId}_${legacySelection.day}`) && <LegacyAttendanceDialog canonical={accountById.get(legacySelection.studentId)?.ledgerVersion===2} row={legacy.get(`${legacySelection.studentId}_${legacySelection.day}`)!} name={displayEnrollmentName(data.students.find(s=>s.id===legacySelection.studentId)!)} save={save} close={()=>setLegacySelection(null)}/>}
    {scheduleStudent && accountById.get(scheduleStudent) && <ScheduleDialog account={accountById.get(scheduleStudent)!} save={save} close={()=>setScheduleStudent(null)}/>}
    {moveSelection && accountById.get(moveSelection.studentId) && <MoveLessonDialog account={accountById.get(moveSelection.studentId)!} from={moveSelection.from} save={save} close={()=>setMoveSelection(null)}/>}
    {rangeSelection && <AttendanceRangeDialog selection={rangeSelection} data={data} busy={busy} save={save} close={()=>setRangeSelection(null)}/>}
    {selected && !detailed && <dialog ref={quickRef} className="quick-attendance" aria-labelledby="quick-attendance-title" onCancel={e=>{e.preventDefault();if(!savingRef.current&&!busy)setSelected(null);}}><div className="section-head"><div><h2 id="quick-attendance-title">{student ? displayEnrollmentName(student) : '학생'}</h2><p>{selected.day}{current && current.status!=='cancelled' ? ` · 현재 ${ATTENDANCE_LABELS[current.status || 'present']}` : ''} · 보강은 원래 수업일을 확인한 뒤 저장합니다.</p></div><CloseButton disabled={busy||saving} onClick={()=>setSelected(null)} /></div><div className="quick-attendance-options">{(['present','unpaid','absent','travel','sick','paused','excused_sick','makeup_reserved','makeup','late_cancel','late_cancel_charged'].filter(next=>next!=='makeup_reserved'||selected.day>=today) as (AttendanceStatus|'unpaid'|'late_cancel_charged')[]).map(next=>{const booking = next === 'makeup_reserved'; const nextStatus:AttendanceStatus=next==='unpaid'?'present':next==='late_cancel_charged'?'late_cancel':next; const n=booking?0:next==='late_cancel_charged'?regularUnits:next==='late_cancel'?0:next==='unpaid'?(current?.units||regularUnits):defaultAttendanceUnits(next,course,regularUnits);return <button key={next} disabled={busy||saving||(account?.schedule?.singleLessons?.some(r=>r.day===selected.day)&&!['present','unpaid'].includes(next))||(next==='unpaid'&&selectedCyclePaid)||(selected.day>today && !['travel','absent','sick','paused','excused_sick','makeup_reserved'].includes(next))||(current?.status==='makeup_reserved'&&['present','unpaid'].includes(next))} className={`quick-option ${next==='late_cancel_charged'?'late_cancel':next}`} aria-pressed={next==='unpaid'?Boolean(current?.unpaidCycleStart&&!selectedCyclePaid):current?.status===nextStatus&&(nextStatus!=='late_cancel'||current.units===n)&&(next!=='present'||!current?.unpaidCycleStart)} onClick={()=>{if(next==='makeup'||booking){setStatus(booking?'makeup_reserved':'makeup');setUnits(booking?0:missedDates.some(r=>r.day===relatedDay&&r.charged)?0:n);setDetailed(true);}else if(next==='unpaid')void commit('present',n,true);else void commit(nextStatus,n,false);}}><strong>{booking?'보강 예약':next==='makeup'?'보강 완료':next==='unpaid'?'미결제 출석':ATTENDANCE_LABELS[nextStatus]}</strong><small>{booking?'예약만 · 차감 없음':n ? `${n}회 차감` : '차감 없음'}</small></button>;})}</div><div className="attendance-secondary-actions">{account && selected.day>=today && <button disabled={busy||saving} onClick={()=>{openSingle(selected.studentId,selected.day);setSelected(null);}}>단발 수업 예약·취소</button>}{account && <button disabled={busy||saving} onClick={()=>{setAdditionalRow(current||{id:`${selected.studentId}_${selected.day}`,studentId:selected.studentId,name:account.name,day:selected.day,status:'cancelled',units:0,note:'',at:'',updatedAt:'',additionalOnly:true});setSelected(null);}}>추가 보강 예약·완료</button>}<button disabled={busy||saving} onClick={()=>{setRangeSelection({studentId:selected.studentId,start:current?.range?.start||selected.day,end:current?.range?.end||selected.day,existing:current?.range,status:current?.status});setSelected(null);}}>{current?.range ? '등록한 기간 보기·취소' : '기간으로 표시'}</button>{current && current.status!=='cancelled' && <button className="danger-text" disabled={busy||saving} onClick={()=>void commit('cancelled',0)}>{current.status==='makeup_reserved'?'보강 예약 취소':current.range?'이 날짜만 취소':'기록 취소'}{current.units>0 ? ` · ${current.units}회 복원` : ''}</button>}</div><p className="quick-attendance-help">아직 등원하지 않았다면 ‘보강 예약’을 선택하세요. 오늘 예약도 출석 인원에 포함하거나 차감하지 않습니다. ‘보강 완료’는 실제 수업한 경우에만 선택하세요. 미결제 출석도 설정된 수업 횟수만큼 차감하며 수강권의 미결제 표시를 유지합니다. 결제 확인 필요를 누르면 이 출석표에서 수납할 수 있습니다. 당일 취소는 차감 없음 또는 설정된 수업 횟수 차감 중 선택하세요.</p>{error && <p className="error" role="alert">{error}</p>}<button disabled={busy||saving} onClick={()=>setDetailed(true)}>차감 횟수·비고 상세 수정</button>{saving && <p role="status">저장 중…</p>}</dialog>}
    {selected && detailed && <div className="panel-backdrop"><section className="edit-panel" role="dialog" aria-modal="true" aria-labelledby="attendance-title"><div className="section-head"><div><h2 id="attendance-title">{student?.name} · 출결 기록</h2><p>{selected.day}</p></div><CloseButton disabled={busy} onClick={() => setSelected(null)} /></div><form onSubmit={e => { e.preventDefault(); setError(''); void commit(status, units); }}>
      <label>출결 상태<select value={status} onChange={e => { const next = e.target.value as AttendanceStatus; setStatus(next); setUnits(defaultAttendanceUnits(next, course,regularUnits)); }}>{Object.entries(ATTENDANCE_LABELS).filter(([key])=>key!=='makeup_reserved'||selected.day>=today||current?.status==='makeup_reserved').map(([key, label]) => <option key={key} value={key} disabled={selected.day>today&&!['travel','absent','sick','paused','excused_sick','cancelled','makeup_reserved'].includes(key)}>{key==='makeup'?'보강 완료 · 실제 출석':key==='makeup_reserved'?'보강 예약 · 출석 전':label}</option>)}</select></label>
      {status === 'present' && <label><input type="checkbox" checked={unpaid} disabled={selectedCyclePaid} onChange={e=>setUnpaid(e.target.checked)} />미결제 출석으로 표시</label>}
      {status === 'absent' && <div className="notice"><p>결석 처리 방식을 선택하세요.</p><button type="button" aria-pressed={units === 1} onClick={() => setUnits(1)}>당일 취소 · 1회 차감</button> <button type="button" aria-pressed={units === 0} onClick={() => setUnits(0)}>보강 예정 · 차감 없음</button><p>1:1 당일 취소는 보통 1회 차감, 피아노 보강 예정은 0회로 기록합니다. 예외가 있으면 차감 횟수를 직접 바꿀 수 있습니다.</p></div>}
      <label>{status==='makeup_reserved'?'예약 차감 횟수':'이번 날짜의 차감 횟수'}<input type="number" min="0" max={status==='makeup_reserved'||['paused','excused_sick'].includes(status)?0:10} readOnly={status==='makeup_reserved'||['paused','excused_sick'].includes(status)} required value={units} onChange={e => setUnits(Number(e.target.value))} /><small>{['paused','excused_sick'].includes(status)?'이 기간에는 회차와 잔여 횟수를 진행하지 않으며, 이후 수업부터 이어갑니다.':status==='makeup_reserved'?'예약할 때는 차감하지 않습니다. 보강일에 출석 체크하거나 보강 완료로 바꾸면 1회 차감합니다. 원래 수업에서 이미 차감했다면 추가 차감하지 않습니다.':'결석은 기본 0회입니다. 이미 차감한 수업의 보강은 0회로 바꾸세요. 정규 수업만 2회이면 2를 입력하세요. 정규 수업과 보강을 함께 했다면 ‘추가 보강 예약·완료’를 이용하세요.'}</small></label>
      {['makeup','makeup_reserved'].includes(status) && <label>{status==='makeup_reserved'?'원래 수업일':'원래 수업일 (선택)'}<select required={status==='makeup_reserved'} value={relatedDay} onChange={e => {setRelatedDay(e.target.value);if(status==='makeup')setUnits(missedDates.some(r=>r.day===e.target.value&&r.charged)?0:1);}}><option value="">{status==='makeup_reserved'?'보강할 결석·여행 수업 선택':'선택 안 함 · 회차 없이 보강 표시'}</option>{relatedDay && !missedDates.some(r=>r.day===relatedDay) && <option value={relatedDay}>{relatedDay} · 결석 기록 확인 필요</option>}{missedDates.map(r=><option key={r.day} value={r.day}>{r.day} · {r.ordinal ? `${r.ordinal}회차` : '결석 수업'}{r.day>selected.day?' · 선보강':''}</option>)}</select><small>결석·여행으로 표시한 원래 수업일을 선택하면 그날의 회차를 주황색으로 표시합니다. 다음 달을 포함해 결석·병가·여행으로 미리 등록한 날짜도 선택하여 선보강할 수 있습니다. 이미 예약하거나 완료한 원수업은 목록에서 제외됩니다. 예약은 실제 출석과 구분되며, 날짜가 지나도 자동 완료되지 않습니다. 원래 날짜의 기록은 유지합니다.</small></label>}
      <label>기록 사유·비고 (선택)<textarea maxLength={500} value={note} onChange={e => setNote(e.target.value)} placeholder="예: 결석 후 보강, 원래 수업에서 이미 차감하여 이번에는 0회" /></label>
      <p className="notice">현재 잔여 {account?.remaining}회 → 저장 후 {canonicalPreview?.currentRemaining ?? ((account?.remaining || 0) + (current?.units || 0) - units)}회<br />{canonicalPreview?canonicalPreview.issues.length?canonicalPreview.issues.join(" / "):"정규 회차와 보강 원수업을 기준으로 계산합니다.":`기존 ${current?.units || 0}회 차감을 이번 입력값으로 바꿉니다.`}</p>
      {error && <p className="error" role="alert">{error}</p>}<button className="primary" disabled={busy||saving}>{busy||saving ? '저장 중…' : status==='makeup_reserved'?'보강 예약 저장':status==='makeup'?'보강 완료 저장 · 실제 출석':'출결·차감 저장'}</button>
    </form>
      {current&&(current.status||'present')==='present'&&current.units===1&&current.day<today&&
        <AttendancePair key={current.id} row={current} today={today} busy={busy||saving} save={save}
          close={()=>setSelected(null)} legacy={account?.ledgerVersion!==2} revision={revision}/>}
    </section></div>}
  </>;
}

// Keep the full roster mounted; opening an editor need not rerender every day cell.
const MonthlyRow = memo(function MonthlyRow({academyCalendar, student:s, account:a, invoice, dates, today, lookup, legacy, references, sequence, confirmedFirst, unpaidCycles, cycleFirstDays, forecast, unpaidForecastFirst, busy, open, openPayment, openRange, openSchedule, move}: {
  academyCalendar?: Snapshot['academyCalendar']; student: Snapshot['students'][number]; account?: Snapshot['accounts'][number]; invoice?: Snapshot['invoices'][number];
  dates: string[]; today: string; lookup: Map<string, Snapshot['attendance'][number]>;
  legacy: Map<string, NonNullable<Snapshot['legacyAttendance']>[number]>;
  references: Map<string, LessonReference>;
  openPayment:(id:string,day:string)=>void; openSchedule:(id:string)=>void; move:(id:string,from:string,to?:string)=>void;
  sequence: Map<string, string>; confirmedFirst: Set<string>; unpaidCycles: Set<string>; cycleFirstDays: Record<string,string[]>; forecast: Map<string, string>; unpaidForecastFirst: Set<string>; busy: boolean; open: (studentId: string, day: string) => void; openRange:(studentId:string,start:string,end:string)=>void;
}) {
  const label = displayEnrollmentName(s);
  const makeupFirstDays=new Map(firstMakeupLinks(invoice?[invoice]:[],[...lookup.values()]).map(({row})=>[row.day,invoice!.lessonDate||invoice!.cycleStart!]));
  const drag=useRef<{start:string;end:string}|null>(null),suppressClick=useRef(false);
  const lessonDrag=useRef<string|null>(null);
  const [moveTarget,setMoveTarget]=useState<string|null>(null);
  const [highlight,setHighlight]=useState<{start:string;end:string}|null>(null);
  useEffect(()=>{
    const clear=()=>{drag.current=null;lessonDrag.current=null;setMoveTarget(null);setHighlight(null);};
    window.addEventListener('pointerup',clear);window.addEventListener('pointercancel',clear);
    return()=>{window.removeEventListener('pointerup',clear);window.removeEventListener('pointercancel',clear);};
  },[]);
  function finish(date:string){
    const selection=drag.current;drag.current=null;setHighlight(null);
    if(selection && selection.start!==date){suppressClick.current=true;setTimeout(()=>{suppressClick.current=false;},0);openRange(s.id,selection.start,date);}
  }

  function dropLesson(date:string){const from=lessonDrag.current;lessonDrag.current=null;setMoveTarget(null);if(from && from!==date){suppressClick.current=true;setTimeout(()=>{suppressClick.current=false;},0);move(s.id,from,date);}}
  return <tr key={s.id}><th><strong>{label}</strong><small>{a ? `잔여 ${a.remaining}회` : '수강 설정 필요'}</small>{a?.currentPassStart&&a.currentPassStart>today&&<small>{a.currentPassStart.slice(5).replace('-','/')} 시작 예정</small>}{a?.upcomingPasses?.map(p=><small key={p.start}>다음 수강권 {p.remaining}회 · {Number(p.start.slice(5,7))}/{Number(p.start.slice(8))}부터</small>)}{a?.ledgerVersion===2&&!!((a.previousMakeups||0)+(a.currentMakeups||0))&&<small>보강 대기 {(a.previousMakeups||0)+(a.currentMakeups||0)}회</small>}{a && <ScheduleSummary schedule={a.schedule} today={today} busy={busy} onClick={()=>openSchedule(s.id)}/>}{a?.schedule?.rules.filter(r=>r.start>dates[0] && r.start<=dates[dates.length-1] && r.start<=today).map(r=><small key={r.start} className="schedule-change-hint">{r.start}부터 · {scheduleLabel(a.schedule,r.start)}</small>)}{a?.billingExempt && <small>수납 불필요</small>}{invoice && !a?.billingExempt && <span className="attendance-badge billing">{invoice.needsReview ? '청구 확인 필요' : invoice.paid > 0 ? '부분 수납' : '결제 필요'}</span>}</th>{dates.map(d => { const closed=academyClosed(d,academyCalendar); const lesson=plannedLesson(a?.schedule,d); const movedTo=a?.schedule?.moves.find(m=>m.from===d)?.to; const r = lookup.get(`${s.id}_${d}`); const original = canonicalLegacyDisplay(legacy.get(`${s.id}_${d}`),a,sequence); const reference = !r && !original ? references.get(`${s.id}_${d}`) : undefined; const referenceLabel = reference && sequence.get(`${s.id}_${d}`); const referenceMakeup = reference?.color === '#FF9900'; const st = r?.status || 'present'; const makeupDay = ['makeup', 'makeup_reserved'].includes(st) && r?.relatedDay ? r.relatedDay : ''; const makeupDate = makeupDay ? `(${Number(makeupDay.slice(5, 7))}/${Number(makeupDay.slice(8, 10))})` : ''; const statusLabel = r?.additionalOnly?'정규 출석 전':`${ATTENDANCE_LABELS[st]}${makeupDate}`; const expected = forecast.get(`${s.id}_${d}`); const originalAppearance = original ? importedAttendanceAppearance(original, a, invoice, confirmedFirst.has(`${s.id}_${d}`)) : undefined; const originalLabel = originalAppearance?.label || ''; const legacyCancelled = original?.status === 'cancelled'; const markedUnpaid = Boolean(!a?.billingExempt && r && isUnpaidAttendance(r,cycleFirstDays,unpaidCycles)); const makeupPaymentDay=!a?.billingExempt&&invoice?.status==='open'&&invoice.paid<invoice.amount?makeupFirstDays.get(d):undefined; const paymentDue = !!makeupPaymentDay || monthlyPaymentDue({key:`${s.id}_${d}`,row:r,original,account:a,invoice,sequence,confirmedFirst,cycleFirstDays,unpaidCycles,unpaidForecastFirst}); const firstPaymentDue = !!makeupPaymentDay || (!r && !original ? !a?.billingExempt && unpaidForecastFirst.has(`${s.id}_${d}`) : !confirmedFirst.has(`${s.id}_${d}`) && paymentDue && (r ? isFirstLesson(sequence.get(`${s.id}_${d}`), st) : original && ['present', 'payment-due', 'late_cancel'].includes(legacyAttendanceAppearance(original).tone) && isFirstLesson(original.value, 'present'))); const paidFirst = !a?.billingExempt && (r ? paidFirstLesson(sequence.get(`${s.id}_${d}`), st, paymentDue, confirmedFirst.has(`${s.id}_${d}`)) : original ? originalAppearance?.tone === 'paid-first' : isFirstLesson(expected, 'present') && !paymentDue); return <td key={d} onPointerEnter={()=>{if(lessonDrag.current)setMoveTarget(d);}} onPointerUp={()=>dropLesson(d)} className={`${closed?'academy-closed':''} ${calendarDay(d).className} ${d === today ? 'month-today' : ''}${lesson?' lesson-planned':''}${moveTarget===d?' lesson-drop-target':''}${firstPaymentDue?' has-monthly-payment':''}`}><button disabled={busy || !a || (closed&&!r&&!original)} aria-label={`${label} ${d} ${r ? `${markedUnpaid?'미결제 출석':statusLabel} ${r.units}회 차감${r.additionalMakeups?.filter(m=>m.status!=='cancelled').map(m=>` · 추가 보강${m.status==='makeup_reserved'?' 예약':''}(${Number(m.relatedDay.slice(5,7))}/${Number(m.relatedDay.slice(8))})`).join('')||''}${paymentDue ? firstPaymentDue ? ' · 결제 필요 1회차' : ' · 결제 필요' : paidFirst ? ' · 결제 완료 1회차' : ''}` : original ? `이전 장부 ${original.value} ${originalLabel}${firstPaymentDue ? ' · 결제 필요 1회차' : ''}` : referenceLabel ? `장부 ${d>today?'예정 ':''}${referenceLabel}회차${referenceMakeup?' · 보강':''}` : expected ? `예정 ${expected}회차 · 출석 전${firstPaymentDue ? ' · 결제 필요 1회차' : paidFirst ? ' · 결제 완료 1회차' : ''}` : '미기록'}`} title={r ? `${sequence.get(`${s.id}_${d}`) ? `${sequence.get(`${s.id}_${d}`)}회차 · ` : ''}${statusLabel} · ${r.units}회 차감${paymentDue ? firstPaymentDue ? ' · 결제 필요 1회차' : ' · 결제 필요' : paidFirst ? ' · 결제 완료 1회차' : ''}` : original ? `이전 장부 누적 회차: ${original.value}${originalLabel ? ` · ${originalLabel}` : ''}${firstPaymentDue ? ' · 결제 필요 1회차' : ''}` : referenceLabel ? `장부 ${d>today?'예정 ':''}${referenceLabel}회차${referenceMakeup?' · 보강':''}` : expected ? `예정 ${expected}회차 · 실제 출석 시 확정됩니다${firstPaymentDue ? ' · 결제 필요 1회차' : paidFirst ? ' · 결제 완료 1회차' : ''}` : undefined} onPointerDown={e=>{suppressClick.current=false;if(e.pointerType==='mouse' && e.button===0){drag.current={start:d,end:d};setHighlight(drag.current);}}} onPointerEnter={()=>{if(drag.current){drag.current={...drag.current,end:d};setHighlight(drag.current);}}} onPointerUp={()=>finish(d)} onClick={()=>{if(suppressClick.current){suppressClick.current=false;return;}open(s.id,d);}} className={`${r && st!=='cancelled' ? `attendance-cell ${st}${paymentDue ? ' payment-due' : paidFirst ? ' paid-first' : ''}` : !r && original && !legacyCancelled ? `attendance-cell imported ${originalAppearance?.tone}` : referenceLabel ? `attendance-cell ${referenceMakeup?'makeup':'forecast'}` : expected ? `attendance-cell forecast${paidFirst ? ' paid-first' : ''}` : 'attendance-cell blank'}${firstPaymentDue ? ' payment-first' : ''}${highlight && d>=(highlight.start<highlight.end?highlight.start:highlight.end) && d<=(highlight.start>highlight.end?highlight.start:highlight.end)?' range-selected':''}`}>{r && st!=='cancelled' ? <>{sequence.has(`${s.id}_${d}`) ? <><span>{sequence.get(`${s.id}_${d}`)?.replaceAll('·',', ')}</span>{paidFirst && <small>결제 완료</small>}{(st !== 'present' || markedUnpaid) && <small className={makeupDay ? 'makeup-caption' : undefined}>{markedUnpaid?'미결제':makeupDay ? <>{ATTENDANCE_LABELS[st]}<wbr /><span className="makeup-date">{makeupDate}</span></> : st==='makeup_reserved'?'예약':ATTENDANCE_LABELS[st]}</small>}</> : <>{makeupDay ? <small className="makeup-caption">{ATTENDANCE_LABELS[st]}<wbr /><span className="makeup-date">{makeupDate}</span></small> : ATTENDANCE_LABELS[st]}{(st === 'present' || st === 'makeup') && <small>{r.units > 0 ? `${r.units}회 차감` : '차감 없음'}</small>}</>}</> : !r && original && !legacyCancelled ? <><span>{original.value.replace(/\.0$/, '')}</span>{originalLabel && (!firstPaymentDue || original.status === 'late_cancel') && <small>{originalLabel}</small>}</> : referenceLabel ? <><span>{referenceLabel.replaceAll('·',', ')}</span><small>{referenceMakeup?'장부 보강':d>today?'장부 예정':'장부'}</small></> : expected ? <><span>{expected.replaceAll('·',', ')}</span>{paidFirst && <small>결제 완료</small>}</> : closed?'':'＋'}{lesson?.single && !r && <small className="additional-makeup-caption">단발 예약 {lessonUnitsOn(a?.schedule,d)}회</small>}{r?.additionalMakeups?.filter(m=>m.status!=='cancelled').map(m=><small className={`additional-makeup-caption${m.status==='makeup_reserved'?' reserved':''}`} key={m.id}>{sequence.get(additionalMakeupKey(r,m.id))||''} {m.status==='makeup_reserved'?'보강 예약':'보강'}({Number(m.relatedDay.slice(5,7))}/{Number(m.relatedDay.slice(8))})</small>)}</button>{firstPaymentDue&&<button type="button" className="monthly-payment-trigger" disabled={busy||!a} aria-label={`${label} ${d} 결제 확인 필요 · 수납`} title="이 1회차의 결제 확인·수납" onPointerDown={e=>e.stopPropagation()} onPointerUp={e=>e.stopPropagation()} onClick={()=>openPayment(s.id,makeupPaymentDay||d)}>결제 확인 필요</button>}{lesson && <button type="button" className="lesson-marker" disabled={busy||d<today||Boolean(r&&(r.units>0||['present','makeup','makeup_reserved'].includes(st)))} title={`${lesson.single?'단발 수업 · 실제 출석 시 차감':lesson.moved?`${lesson.origin}에서 이동한 수업`:'정규 수업일'} · 잡아 끌면 이동, 누르면 날짜 선택`} aria-label={`${label} ${d} 수업일 이동`} onPointerDown={e=>{if(e.pointerType==='mouse' && e.button===0){e.stopPropagation();lessonDrag.current=d;setMoveTarget(d);suppressClick.current=false;}}} onClick={()=>{if(suppressClick.current){suppressClick.current=false;return;}move(s.id,d);}} />}{movedTo && movedTo!==d && <small className="lesson-moved" title={`${movedTo}로 수업 이동`}>→{Number(movedTo.slice(5,7))}/{Number(movedTo.slice(8))}</small>}</td>; })}</tr>;
});


type PairReview = {
  token:string;
  preview:{before:number;after:number;links:{from:string;to:string;paid:number;amount:number;days:string[]}[]};
};
function AttendancePair({row,today,busy,save,close,legacy,revision}:{
  row:Attendance;today:string;busy:boolean;save:(input:Record<string,unknown>)=>Promise<unknown>;
  close:()=>void;legacy:boolean;revision:string;
}) {
  const [makeupDay,setMakeup]=useState('');
  const [firstDay,setFirst]=useState('');
  const [review,setReview]=useState<PairReview|null>(null);
  const [error,setError]=useState('');
  const pending=useRef(false);
  async function submit(){
    if(pending.current||busy)return;
    pending.current=true;setError('');
    try{
      const result=await save({action:review?'correctAttendancePair':'previewAttendancePair',studentId:row.studentId,
        day:row.day,makeupDay,firstDay,expectedUpdatedAt:revision,token:review?.token}) as PairReview;
      if(review)close();
      else if(result?.token)setReview(result);
      else throw Error('변경 내역을 확인할 수 없습니다.');
    }catch(e){setReview(null);setError(e instanceof Error?e.message:'정정하지 못했습니다.');}
    finally{pending.current=false;}
  }
  return <details>
    <summary>결석·보강 함께 정정</summary>
    <form onSubmit={e=>{e.preventDefault();void submit();}}>
      <p>기존 출석을 결석으로 바꾸고 실제 보강일을 연결합니다. 원수업 1회 차감은 유지하고 보강은 0회 차감합니다. 수납 기록은 그대로 둡니다.</p>
      <label>실제 보강일<input type="date" required min={row.day} max={today} disabled={busy} value={makeupDay} onChange={e=>{setMakeup(e.target.value);setReview(null);}}/></label>
      {legacy&&<label>수강권 시작일도 정정할 경우 첫 1회차 날짜 (선택)
        <input type="date" max={row.day} disabled={busy} value={firstDay} onChange={e=>{setFirst(e.target.value);setReview(null);}}/>
        <small>비워두면 수강권과 잔여 횟수는 유지합니다. 입력하면 이 날짜부터 정규 출석 순서로 기존 청구를 다시 연결합니다.</small>
      </label>}
      {review&&<div className="notice">
        <strong>{row.day} 결석 → {makeupDay} 보강 완료</strong>
        {review.preview.links.map(i=><p key={i.from}>{i.from===i.to?i.from+' 유지':i.from+' → '+i.to} · {i.paid?'수납 완료':'미납'} {i.amount.toLocaleString('ko-KR')}원<br/>
          수업일 {i.days.map(d=>d.slice(5).replace('-','/')).join(' · ')}</p>)}
        <p>잔여 {review.preview.before}회 → {review.preview.after}회</p>
      </div>}
      {error&&<p className="error" role="alert">{error}</p>}
      <button disabled={busy||!makeupDay} className="primary">{review?'결석·보강 정정 확정':'변경 내역 확인'}</button>
    </form>
  </details>;
}
