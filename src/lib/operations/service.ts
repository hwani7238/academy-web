import {trialChange,checkTrialDuplicate,checkTrialClosure,type TrialLesson} from './trial-lesson';
import {firstMakeupLinks,advanceFirstMakeupPass} from './first-makeup-pass';
import {projectLessonLedger} from './lesson-ledger';
import {realignPasses} from './attendance-pair';
import {correctCurrentPassBoundary,currentPassInvoiceForDay} from './pass-boundary';
import { teacherAttendanceCourse } from '../teacher-attendance';
import {invoiceAwaitingStart,requireInvoiceContract,requireUnusedInvoice} from './invoice-contract';
import { attendanceForecastSequence } from './attendance-forecast';
import { requireDistinctReceipt } from './pass-settlement';
import {reconcileAttendance} from './reconcile-attendance';
import { invoiceReviewPatch, invoiceReviewRevision } from './invoice-review';
export { repairHistoricalPass } from './historical-pass-repair';
import { passInvoice, passDay, allocatedPass, lessonPass, nextRecordedCycle, paymentPass, unresolvedReceipts, requireClearPassLinks, requireUniquePass } from './pass-link';
import {monthlyInvoice} from './monthly-payment';
import {paymentCancellation} from './payment-cancellation';
import {currentPassInvoice,nextPassInput,nextPassDue,activateNextPass,recordedPassStart} from './next-pass';
import {passHistoryInput} from './pass-history';
import {placeTimetableLesson,placeRegularTimetableLesson} from './timetable';
import { legacyAttendanceAppearance } from './attendance-appearance';
import { guardianPhone, contactAccount } from './student-contact';
import { invoiceForPlan } from './plan-invoice';
import { academyClosed, calendarPath, changeCalendar, conflictsWithClosure, withCalendar, type AcademyCalendar } from './academy-calendar';
import { dailyCheckinInput } from './daily-roster';
import { plannedLesson, lessonUnitsOn } from './schedule';
import { paymentDateInput } from './billing-display';
import { reviewBalance, type BalanceAudit, type BalanceSource } from './balance-review';
import { correctedLegacy, legacyCorrectionInput, type LegacyCorrection } from './legacy-correction';
import { changeSchedule, moveLesson, saveSingleLesson, singleLessonOn } from './schedule';
import { attendanceDays, rangeAttendance } from './attendance-range';
import { enrollmentState, lifecycleInput, courseLifecycle, deleteOrRestoreEnrollment } from './lifecycle';
import { checkInName, courseGroup, courseSubject, resolveImportedSubjects } from './course-label';
export { resolveImportedSubjects } from './course-label';
import { correctedArrival } from './attendance-time';
import { randomUUID, randomBytes } from 'node:crypto';
import { REGISTRATION_SUBJECTS, registrationInput, firstEnrollmentInvoice } from './registration';
import type { Transaction, Firestore } from 'firebase-admin/firestore';
import { hash, HttpError } from './auth';
import { ledgerDatabase as database } from './ledger-store';
import { Account, Invoice, Attendance, type Payment, integer, adjustBalance, settle, suffixes, seoulDay, METHODS, validDay, attendanceInput } from './model';

const now = () => new Date().toISOString();
const key = (id: unknown) => { if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,160}$/.test(id)) throw new Error('잘못된 항목입니다.'); return id; };
const text = (value: unknown, max = 500) => typeof value === 'string' ? value.trim().slice(0, max) : '';
function audit(tx: Transaction, db: Firestore, actor: string, action: string, studentId: string, detail: object) {
  tx.create(db.collection('opsAudit').doc(), { actor, action, studentId, detail, at: now() });
}
async function readCalendar(tx:Transaction, db:Firestore) {
  return (await tx.get(db.doc(calendarPath))).data() as AcademyCalendar | undefined;
}

export async function saveTrialLesson(input: Record<string,unknown>, actor:string) {
  const db=database(), id=key(input.id);
  return db.runTransaction(async tx=>{
    const ref=db.doc('opsTrialLessons/'+id);
    const [stored,calendar]=await Promise.all([tx.get(ref),readCalendar(tx,db)]);
    const previous=stored.data() as TrialLesson|undefined;
    const row=trialChange(input,previous,calendar,now());
    if(row.status==='booked'){
      const sameDay=await tx.get(db.collection('opsTrialLessons').where('day','==',row.day));
      checkTrialDuplicate(row,sameDay.docs.map(d=>d.data() as TrialLesson));
    }
    if(previous)tx.set(ref,row);else tx.create(ref,row);
    audit(tx,db,actor,'trial-lesson','',{trialId:id,operation:input.operation,day:row.day,
      previousDay:previous?.day||'',before:previous?.status||'',after:row.status});
    return {ok:true,trialLesson:row,changes:{trialLessons:[row]}};
  });
}

export async function setAcademyClosure(input: Record<string,unknown>, actor: string) {
  const day = validDay(input.day), db = database();
  return db.runTransaction(async tx => {
    const current = await readCalendar(tx, db);
    const calendar = changeCalendar(current, day, input.closed as boolean, input.expectedUpdatedAt, seoulDay());
    if (input.closed) {
      const trials=await tx.get(db.collection('opsTrialLessons').where('day','==',day));
      checkTrialClosure(trials.docs.map(d=>d.data() as TrialLesson),day);
      const rows = await tx.get(db.collection('opsAttendance').where('day', '==', day));
      const conflicts = rows.docs.map(d=>d.data() as Attendance).filter(conflictsWithClosure);
      if (conflicts.length) throw Error('출결·보강 기록이 있는 학생이 있습니다. 먼저 출석표에서 확인해주세요. ' +
        conflicts.slice(0,5).map(r=>r.name || '이름 미확인').join(', ') + (conflicts.length>5?' 외 '+(conflicts.length-5)+'건':''));
      const book = (await tx.get(db.doc('opsLessonReferences/'+day.slice(0,7)))).data();
      if (book?.references?.some((r:{day:string})=>r.day===day)) throw Error('해당 날짜의 장부 회차를 먼저 확인해주세요.');
    }
    tx.set(db.doc(calendarPath),calendar);
    audit(tx,db,actor,'academy-closure','',{day,wasClosed:academyClosed(day,current),closed:input.closed});
    return {academyCalendar:calendar};
  });
}

function initializeLessonLedger(tx:Transaction,db:Firestore,account:Account,invoice:Invoice){
 const used=account.planUnits-account.remaining,start=invoice.lessonDate||invoice.cycleStart!;
 if(!Number.isInteger(used)||used<0||used>account.planUnits)throw Error('처음 사용할 횟수를 확인해주세요.');
 tx.create(db.doc(`opsCourseLedgers/${account.id}`),{version:2,revision:'registration',seed:{version:2,from:start,passes:[{id:invoice.passId||invoice.id,invoiceId:invoice.id,start,units:invoice.units,amount:invoice.amount,openingUsed:used,openingOrdinal:used,fixedStart:true}],archived:[],adjustments:[],createdAt:account.updatedAt,sourceFingerprint:'owner-registration'},updatedAt:account.updatedAt});
}
function enqueue(tx: Transaction, db: Firestore, id: string, account: Account, kind: 'attendance' | 'billing', parameters: Record<string, string>) {
  if (kind === 'billing' && account.billingExempt) return;
  tx.create(db.doc(`opsNotices/${id}`), { id, studentId: account.id, name: account.name, phone: account.phone, kind, parameters, status: 'queued', createdAt: now() });
}
function newInvoice(tx: Transaction, db: Firestore, account: Account, id: string, reason: string, createdAt = now()) {
  if(account.nextPass)return account.openInvoiceId || account.nextPass.invoiceId;
  const invoice: Invoice = passInvoice({ id, studentId: account.id, name: account.name, units: account.planUnits, amount: account.planAmount, paid: 0, status: 'open', needsReview: false, createdAt }, false, createdAt);
  tx.create(db.doc(`opsInvoices/${id}`), { ...invoice, reason });
  if (account.autoBilling) enqueue(tx, db, `billing_${id}`, account, 'billing', { student_name: account.name, amount: String(invoice.amount), lesson_count: String(invoice.units) });
  return id;
}
export function enrollmentId(studentId: string, subject: string) {
  return `course_${hash(JSON.stringify([studentId, subject]))}`;
}
export async function correctLegacyAttendance(input: Record<string, unknown>, actor: string) {
  const studentId = key(input.studentId), day = validDay(input.day), values = legacyCorrectionInput(input), db = database();
  if (day > seoulDay()) throw Error('이전 출결 날짜를 확인해주세요.');
  return db.runTransaction(async tx => {
    const account = (await tx.get(db.doc(`opsAccounts/${studentId}`))).data() as Account | undefined;
    if (!account) throw Error('먼저 수강 등록을 완료해주세요.');
    const sourceId = account.sourceStudentId || studentId;
    const ref = db.doc(`opsLegacyCorrections/${studentId}_${day}`);
    const [person, sources, previous, modern] = await Promise.all([
      tx.get(db.doc(`students/${sourceId}`)), tx.get(db.collection('opsImports').where('matchedStudentId', '==', sourceId)),
      tx.get(ref), tx.get(db.doc(`opsAttendance/${studentId}_${day}`)),
    ]);
    if (modern.exists) throw Error('직접 입력한 출결 기록이 있습니다. 새로고침 후 해당 기록을 수정해주세요.');
    if (!person.exists) throw Error('학생을 찾을 수 없습니다.');
    const subjects = studentSubjects(person.data()!);
    const cells: { studentId: string; day: string; value: string; color: string }[] = [];
    for (const doc of sources.docs) {
      const source = doc.data(), matching = resolveImportedSubjects(subjects, source.subject);
      if (matching.length !== 1 || enrollmentId(sourceId, matching[0]) !== studentId || day > (source.attendanceCutoffs?.[day.slice(0, 7)] || source.asOf || '')) continue;
      for (const history of source.history || []) for (const cell of history.cells || []) {
        if (cell.day === day) cells.push({ studentId, day, value: String(cell.value), color: String(cell.color || '') });
      }
    }
    if(!cells.length){const imported=(await tx.get(db.doc(`opsLedgerSources/${studentId}`))).data();const cell=imported?.cells?.find((c:{day:string})=>c.day===day);if(cell&&imported?.history?.some((r:Attendance)=>r.day===day))cells.push({studentId,day,value:cell.value,color:cell.color});}
    if (cells.length !== 1) throw Error('이전 장부 기록이 없거나 중복되어 있습니다. 새로고침 후 확인해주세요.');
    const old = previous.data() as LegacyCorrection | undefined, current = correctedLegacy(cells[0], old);
    if (current.revision !== input.expectedRevision) throw Error('다른 화면에서 이전 출결이 변경됐습니다. 창을 닫고 다시 열어주세요.');
    const updatedAt = new Date(Math.max(Date.now(), Date.parse(old?.updatedAt || '') + 1 || 0)).toISOString();
    const correction: LegacyCorrection = { studentId, day, ...values, updatedAt };
    tx.set(ref, correction);
    audit(tx, db, actor, 'correct-legacy-attendance', studentId, { day, original: cells[0], before: old || null, after: correction });
    // The opening balance already includes imported lessons. Never charge again.
    return { ok: true };
  });
}
export async function changeLifecycle(input: Record<string, unknown>, actor: string) {
  const id = key(input.sourceStudentId); const studentId=key(input.studentId); const values = lifecycleInput(input); const db = database();
  return db.runTransaction(async tx => {
    const ref = db.doc(`students/${id}`); const student = (await tx.get(ref)).data();
    if (!student) throw Error('학생을 찾을 수 없습니다.');
    const account=(await tx.get(db.doc(`opsAccounts/${studentId}`))).data();
    const subjects=studentSubjects(student);
    if(studentId===id){if(subjects.length>1)throw Error('과목별 수강권을 먼저 분리해주세요.');}
    else if(!subjects.some(subject=>enrollmentId(id,subject)===studentId) && !(account?.sourceStudentId===id))throw Error('해당 학생의 과목을 찾을 수 없습니다.');
    const old = courseLifecycle(student,studentId);
    if (old?.deletedAt) throw Error('삭제된 항목에서 먼저 복원해주세요.');
    if (old && old.status === values.status && old.until === values.until && (old.withdrawnOn || '') === values.withdrawnOn && old.note === values.note) return { lifecycle: { studentId, value:old } };
    if ((old?.updatedAt || '') !== (input.expectedUpdatedAt || '')) throw Error('학생 상태가 변경됐습니다. 새로고침 후 다시 확인해주세요.');
    const value = { ...values, updatedAt: new Date(Math.max(Date.now(),Date.parse(old?.updatedAt||'')+1||0)).toISOString() };
    tx.update(ref, { courseLifecycles: {...student.courseLifecycles,[studentId]:value} });
    audit(tx, db, actor, 'course-lifecycle', studentId, { sourceStudentId:id, before: old || null, ...values });
    return { lifecycle: { studentId, value } };
  });
}
export async function deleteEnrollment(input: Record<string, unknown>, actor: string) {
  const id = key(input.sourceStudentId), studentId = key(input.studentId), db = database();
  return db.runTransaction(async tx => {
    const ref = db.doc(`students/${id}`), student = (await tx.get(ref)).data();
    if (!student) throw Error('학생을 찾을 수 없습니다.');
    const account = (await tx.get(db.doc(`opsAccounts/${studentId}`))).data();
    const subjects = studentSubjects(student);
    if (studentId === id) {
      if (subjects.length > 1) throw Error('과목별 수강권을 먼저 분리해주세요.');
    } else if (!subjects.some(subject => enrollmentId(id, subject) === studentId) && account?.sourceStudentId !== id) {
      throw Error('해당 학생의 과목을 찾을 수 없습니다.');
    }
    const old = courseLifecycle(student, studentId);
    const stamp = new Date(Math.max(Date.now(), Date.parse(old?.updatedAt || '') + 1 || 0)).toISOString();
    const value = deleteOrRestoreEnrollment(old, input, stamp);
    // Keep attendance, payments, outstanding invoices and other courses intact.
    tx.update(ref, { courseLifecycles: { ...student.courseLifecycles, [studentId]: value } });
    audit(tx, db, actor, input.action === 'restoreEnrollment' ? 'restore-enrollment' : 'delete-enrollment', studentId, { sourceStudentId: id, before: old, after: value });
    return { lifecycle: { studentId, value } };
  });
}
export async function registerStudent(input: Record<string, unknown>, actor: string) {
  const v = registrationInput(input); const requestId = key(input.requestId);
  const db = database(); const digest = hash(JSON.stringify(v));
  const identity = hash(JSON.stringify([v.name.replace(/\s/g, ''), v.phone]));
  const sourceStudentId = `registered_${identity}`;
  const id = enrollmentId(sourceStudentId, v.subject);
  const students = await db.collection('students').get();
  if (students.docs.some(d => d.id !== sourceStudentId && String(d.data().name || '').replace(/\s/g, '') === v.name.replace(/\s/g, '') && String(d.data().phone || '').replace(/\D/g, '') === v.phone)) throw Error('같은 이름과 전화번호의 학생이 이미 있습니다. 총 등록 현황에서 확인해주세요.');
  return db.runTransaction(async tx => {
    const studentRef = db.doc(`students/${sourceStudentId}`); const accountRef = db.doc(`opsAccounts/${id}`);
    const old = await tx.get(studentRef);
    if (old.exists) {
      if (old.data()?.registrationRequestId === requestId && old.data()?.registrationDigest === digest) return { ok: true, studentId: id, duplicate: true };
      throw Error('이미 등록된 학생입니다. 총 등록 현황에서 확인해주세요.');
    }
    const at = now();
    tx.create(studentRef, { name: v.name, phone: v.phone, instruments: [v.subject], instrument: v.subject, phoneLast4: v.phone.slice(-4), teachers: [], status: '등록', createdAt: new Date(), registrationRequestId: requestId, registrationDigest: digest });
    const account: Account = { id, sourceStudentId, subject: v.subject, displaySubject: v.subject, attendanceGroup: v.group,
      name: `${v.name} · ${v.subject}`, phone: v.phone, checkinSuffixes: [...new Set([v.phone.slice(-4), ...(v.personalPhone ? [v.personalPhone.slice(-4)] : [])])],
      planUnits: v.planUnits, planAmount: v.planAmount, remaining: v.remaining, openInvoiceId: null, autoBilling: false, active: true, updatedAt: at };
    const invoice = firstEnrollmentInvoice(account, v.firstLessonDate, at);
    initializeLessonLedger(tx,db,account,invoice);
    tx.create(accountRef, { ...account,ledgerVersion:2, currentPassId:invoice.id,currentPassStart:v.firstLessonDate,openInvoiceId: invoice.id });
    tx.create(db.doc(`opsInvoices/${invoice.id}`), { ...invoice, reason: '신규 등록' });
    audit(tx, db, actor, 'register-student', id, { sourceStudentId, group: v.group, planUnits: v.planUnits, planAmount: v.planAmount, remaining: v.remaining, invoiceId: invoice.id, firstLessonDate: v.firstLessonDate });
    return { ok: true, studentId: id };
  });
}
export function studentSubjects(student: Record<string, unknown>): string[] {
  const raw = Array.isArray(student.instruments) && student.instruments.length ? student.instruments : [student.instrument];
  return [...new Set(raw.filter((v): v is string => typeof v === 'string' && Boolean(v.trim())).map(v => v.trim()))];
}
export async function configure(input: Record<string, unknown>, actor: string) {
  const db = database(); const id = key(input.studentId); const ref = db.doc(`opsAccounts/${id}`);
  const sourceStudentId = input.sourceStudentId ? key(input.sourceStudentId) : id;
  const subject = text(input.subject, 80);
  if (input.sourceStudentId && (!subject || enrollmentId(sourceStudentId, subject) !== id)) throw new Error('과목별 수강권 정보가 올바르지 않습니다.');
  const planUnits = integer(input.planUnits, 1, 200, '등록 횟수');
  const planAmount = integer(input.planAmount, 1, 100000000, '수강료');
  const codes = suffixes(input.phones);
  if (!codes.length || codes.length > 5) throw new Error('출석 번호를 1~5개 등록해주세요.');
  const phone = text(input.phone, 30).replace(/[^0-9]/g, '');
  if (!/^0[0-9]{8,10}$/.test(phone)) throw new Error('알림 수신 전화번호를 확인해주세요.');
  return db.runTransaction(async tx => {
    const [existing, student] = await Promise.all([tx.get(ref), tx.get(db.doc(`students/${sourceStudentId}`))]);
    if (!student.exists) throw new Error('학생을 찾을 수 없습니다.');
    if (subject && !studentSubjects(student.data() || {}).includes(subject)) throw new Error('등록된 과목을 확인해주세요.');
    if (subject && (await tx.get(db.doc(`opsAccounts/${sourceStudentId}`))).exists) throw new Error('기존 통합 수강권을 과목별로 분리한 후 등록해주세요.');
    const old = existing.data();
    if (Object.hasOwn(input, 'expectedUpdatedAt') && (old?.updatedAt || '') !== input.expectedUpdatedAt) throw Error('수강 정보가 다른 화면에서 변경됐습니다. 창을 닫고 다시 확인해주세요.');
    if (Object.hasOwn(input, 'expectedOpenInvoiceId') && (old?.openInvoiceId || '') !== input.expectedOpenInvoiceId) throw Error('연결된 청구가 변경됐습니다. 창을 닫고 다시 확인해주세요.');
    if (old && (old.planUnits !== planUnits || old.planAmount !== planAmount)) throw Error('수강 횟수·수강료 변경은 수강권 관리에서 적용 시작일 또는 잔여 소진 후를 선택해주세요.');
    const overrideGroup=student.data()?.operationsCourseGroups?.[subject] as string|undefined;
    const overrideSubject=overrideGroup?(overrideGroup.includes('피아노')?'피아노':overrideGroup):undefined;
    const billingExempt = Object.hasOwn(input, 'billingExempt') ? input.billingExempt === true : old?.billingExempt === true;
    const pendingBilling = billingExempt ? (await tx.get(db.collection('opsNotices').where('studentId','==',id))).docs.filter(d => d.data().kind === 'billing') : [];
    if (pendingBilling.some(d => d.data().status === 'processing')) throw Error('결제 안내를 처리 중입니다. 처리 결과를 확인한 뒤 수납 불필요로 변경해주세요.');
    const remaining = old ? old.remaining : integer(input.remaining, -1000, 1000, '현재 남은 횟수');
    const saved = { id, ...(old?.referenceResetFrom ? {referenceResetFrom:old.referenceResetFrom} : {}), ...(old?.currentPassId?{currentPassId:old.currentPassId,currentPassStart:old.currentPassStart || ""}:{}),...(old?.lastPassLessonDay?{lastPassLessonDay:old.lastPassLessonDay}:{}), ...(old?.nextPass?{nextPass:old.nextPass}:{}), ...(old?.initialPlanUnits?{initialPlanUnits:old.initialPlanUnits}:{}), ...(old?.passHistory ? {passHistory:old.passHistory} : {}), ...(old?.schedule ? {schedule:old.schedule} : {}), ...(old?.importId ? { importId: old.importId, openingAsOf: old.openingAsOf } : {}), ...(old?.attendanceGroup ? { attendanceGroup: old.attendanceGroup } : {}), ...(old?.displaySubject ? { displaySubject: old.displaySubject } : {}), ...(subject ? { sourceStudentId, subject } : {}), name: subject ? `${student.data()?.name || '학생'} · ${subject}` : student.data()?.name || '학생', phone, checkinSuffixes: codes, planUnits, planAmount, remaining, openInvoiceId: old?.openInvoiceId || null, active: input.active !== false, billingExempt, autoBilling: !billingExempt && input.autoBilling === true, updatedAt: now(), ...(overrideGroup?{attendanceGroup:overrideGroup,displaySubject:overrideSubject,name:`${student.data()?.name} · ${overrideSubject}`}:{}) };
    const firstInvoice = !old && input.firstBilling === true ? firstEnrollmentInvoice(saved as Account, validDay(input.firstLessonDate), saved.updatedAt) : null;
    let revisedInvoice: Invoice | undefined, invoiceBefore: Invoice | undefined;
    let billingNotice: FirebaseFirestore.DocumentSnapshot | undefined;
    if (old?.openInvoiceId && old.openInvoiceId!==old.nextPass?.invoiceId && (input.syncOpenInvoice === true || old.planUnits !== planUnits || old.planAmount !== planAmount)) {
      const invoiceSnap = await tx.get(db.doc(`opsInvoices/${old.openInvoiceId}`));
      if (!invoiceSnap.exists) throw Error('연결된 미납 청구를 찾을 수 없습니다. 청구·수납에서 확인해주세요.');
      invoiceBefore = { ...invoiceSnap.data(), id: invoiceSnap.id } as Invoice;
      if (Object.hasOwn(input, 'expectedInvoiceUpdatedAt') && (invoiceBefore.updatedAt || '') !== input.expectedInvoiceUpdatedAt) throw Error('청구 내용이 다른 화면에서 변경됐습니다. 창을 닫고 다시 확인해주세요.');
      const [history,receipts]=await Promise.all([tx.get(db.collection('opsAttendance').where('studentId','==',id)),tx.get(db.collection('opsPayments').where('studentId','==',id))]);
      if(invoiceBefore.units!==planUnits||invoiceBefore.amount!==planAmount)requireUnusedInvoice(invoiceBefore,history.docs.map(d=>d.data() as Attendance),receipts.docs.map(d=>d.data() as Payment));
      revisedInvoice = invoiceForPlan(invoiceBefore, id, planUnits, planAmount, saved.updatedAt);
      if (revisedInvoice) {
        billingNotice = await tx.get(db.doc(`opsNotices/billing_${old.openInvoiceId}`));
        if (billingNotice.exists && !['queued','blocked','review','cancelled'].includes(billingNotice.data()?.status)) throw Error('이미 결제 안내를 처리한 청구입니다. 발송 결과를 확인한 뒤 청구를 수정해주세요.');
      }
    }
    for (const notice of pendingBilling) if (['queued','blocked','failed','review'].includes(notice.data().status)) tx.update(notice.ref, {status:'cancelled',error:'수납 불필요 설정으로 결제 안내를 취소했습니다.'});
    if (firstInvoice) {
      saved.openInvoiceId = firstInvoice.id;
      tx.create(db.doc(`opsInvoices/${firstInvoice.id}`), { ...firstInvoice, reason: '신규 수강 등록' });
    }
    if(firstInvoice){initializeLessonLedger(tx,db,saved as Account,firstInvoice);tx.create(ref,{...saved,ledgerVersion:2,currentPassId:firstInvoice.id,currentPassStart:firstInvoice.cycleStart});}
    else tx.set(ref, {...saved});
    if (revisedInvoice) {
      tx.update(db.doc(`opsInvoices/${revisedInvoice.id}`), { units: revisedInvoice.units, amount: revisedInvoice.amount, creditUnits: revisedInvoice.creditUnits, updatedAt: revisedInvoice.updatedAt });
      if (billingNotice?.exists && billingNotice.data()?.status !== 'cancelled') tx.update(billingNotice.ref, { parameters: { ...billingNotice.data()?.parameters, amount: String(revisedInvoice.amount - revisedInvoice.paid), lesson_count: String(revisedInvoice.units) } });
      audit(tx, db, actor, 'configure-invoice', id, { invoiceId: revisedInvoice.id, before: { units: invoiceBefore!.units, amount: invoiceBefore!.amount, creditUnits: invoiceBefore!.creditUnits ?? invoiceBefore!.units }, after: { units: revisedInvoice.units, amount: revisedInvoice.amount, creditUnits: revisedInvoice.creditUnits }, paid: revisedInvoice.paid });
    }
    audit(tx, db, actor, 'configure', id, { planUnits, planAmount, remaining, active: input.active !== false, billingExempt, autoBilling: !billingExempt && input.autoBilling === true, ...(firstInvoice ? { invoiceId: firstInvoice.id, firstLessonDate: firstInvoice.cycleStart } : {}) });
    // Existing pass lengths change only through the dated pass workflow.
    return old ? { accounts: [saved as Account], ...(revisedInvoice ? { invoices: [revisedInvoice] } : {}) } : undefined;
  });
}
// Read the missed lesson and all bookings inside the transaction so two screens
// cannot reserve the same course/absence twice. Modern corrections override imports.
async function makeupSource(tx: Transaction, db: Firestore, account: Account, day: string, relatedDay: string, attendanceId: string, additionalId = '') {
  if (!relatedDay || relatedDay === day) throw Error('보강할 원래 수업일을 확인해주세요.');
  const records = await tx.get(db.collection('opsAttendance').where('studentId', '==', account.id));
  if (records.docs.some(d => (d.id !== attendanceId && d.data().relatedDay === relatedDay && ['makeup','makeup_reserved'].includes(d.data().status)) || (d.data().additionalMakeups||[]).some((m:NonNullable<Attendance['additionalMakeups']>[number])=>m.id!==additionalId&&m.status!=='cancelled'&&m.relatedDay===relatedDay))) throw Error('이 수업의 보강이 이미 예약되었거나 완료되었습니다. 기존 보강을 먼저 취소해주세요.');
  const original = records.docs.find(d => d.data().day === relatedDay)?.data() as Attendance | undefined;
  if (original) {
    if (!['absent','travel','sick','late_cancel'].includes(original.status || '') || (original.range && !plannedLesson(account.schedule, relatedDay))) throw Error('원래 날짜의 결석·여행 기록을 확인해주세요.');
    return { charged: original.units > 0 };
  }
  const sourceId = account.sourceStudentId || account.id;
  const [person, sources, correction] = await Promise.all([
    tx.get(db.doc(`students/${sourceId}`)), tx.get(db.collection('opsImports').where('matchedStudentId', '==', sourceId)),
    tx.get(db.doc(`opsLegacyCorrections/${account.id}_${relatedDay}`)),
  ]);
  const subjects = studentSubjects(person.data() || {}), cells: {studentId:string;day:string;value:string;color:string}[] = [];
  for (const doc of sources.docs) {
    const source = doc.data(), matching = resolveImportedSubjects(subjects, source.subject);
    if (matching.length !== 1 || enrollmentId(sourceId, matching[0]) !== account.id || relatedDay > (source.attendanceCutoffs?.[relatedDay.slice(0,7)] || source.asOf || '')) continue;
    for (const history of source.history || []) for (const cell of history.cells || []) if (cell.day === relatedDay) cells.push({studentId:account.id,day:relatedDay,value:String(cell.value),color:String(cell.color || '')});
  }
  if(!cells.length){const source=(await tx.get(db.doc(`opsLedgerSources/${account.id}`))).data();const cell=source?.cells?.find((c:{day:string})=>c.day===relatedDay);if(cell&&source?.history?.some((r:Attendance)=>r.day===relatedDay))cells.push({studentId:account.id,day:relatedDay,value:cell.value,color:cell.color});}
  if (cells.length !== 1 || !['absent','travel','sick','late_cancel'].includes(legacyAttendanceAppearance(correctedLegacy(cells[0], correction.data() as LegacyCorrection | undefined)).tone)) throw Error('원래 날짜의 결석·여행 기록을 확인해주세요.');
  return { charged: false };
}

export async function checkIn(studentId: string, digits: string, actor: string) {
  return registerArrival(studentId, digits, actor);
}
export async function teacherCheckIn(input: Record<string, unknown>, actor: string) {
  if (input.day !== seoulDay()) throw new HttpError(409, '오늘 날짜로 새로고침한 뒤 출석해주세요.');
  const arrivalAt = correctedArrival(seoulDay(), input.time);
  if (Date.parse(arrivalAt) > Date.now()) throw new HttpError(400, '미래 시간으로 출석할 수 없습니다.');
  return registerArrival(key(input.studentId), '', actor, { day: String(input.day), arrivalAt });
}
async function registerArrival(studentId: string, digits: string, actor: string, teacher?: { day: string; arrivalAt: string }) {
  const db = database(); const id = key(studentId); const day = seoulDay(); const attendanceId = `${id}_${day}`;
  const ref = db.doc(`opsAccounts/${id}`); const attendanceRef = db.doc(`opsAttendance/${attendanceId}`);
  const invoiceId = randomUUID();
  return db.runTransaction(async tx => {
    if (teacher && (teacher.day !== seoulDay() || day !== teacher.day)) throw new HttpError(409, '날짜가 변경됐습니다. 새로고침해주세요.');
    if (academyClosed(day,await readCalendar(tx,db))) throw new HttpError(409,'오늘은 학원 휴원일입니다.');
    const [accountSnap, attended] = await Promise.all([tx.get(ref), tx.get(attendanceRef)]);
    let account = accountSnap.data() as Account | undefined;
    if (!account?.active || (!teacher && !account.checkinSuffixes.includes(digits))) throw new HttpError(404, '등록된 학생을 찾을 수 없습니다.');
    const owner = (await tx.get(db.doc(`students/${account.sourceStudentId || id}`))).data();
    if (!owner || enrollmentState(courseLifecycle(owner,id)) !== 'active') throw new HttpError(409, '휴원·퇴원 상태입니다. 선생님께 복귀 처리를 요청해주세요.');
    if (teacher && !teacherAttendanceCourse(courseSubject(account, owner))) throw new HttpError(403, '피아노·드럼 수강생만 출석 처리할 수 있습니다.');
    const imported = account.importId ? (await tx.get(db.doc(`opsImports/${account.importId}`))).data() : undefined;
    const sources = courseGroup(account, owner) ? [] : (await tx.get(db.collection('opsImports').where('matchedStudentId', '==', account.sourceStudentId || id))).docs.map(d => d.data());
    const name = checkInName(account, owner, sources);
    if (!attended.exists && account.importId && account.openingAsOf === day) {
      if (imported?.history?.some((h: { cells?: { day: string }[] }) => h.cells?.some(c => c.day === day))) {
        return { duplicate: true, name };
      }
    }
    const reservation = attended.data()?.status === 'makeup_reserved' ? attended.data() as Attendance : undefined;
    if (attended.exists && attended.data()?.status !== 'cancelled' && !reservation) {
      const status = attended.data()?.status || 'present';
      if (status !== 'present' && status !== 'makeup') throw new HttpError(409, '오늘 결석·취소 기록이 있습니다. 선생님께 출석 변경을 요청해주세요.');
      // A calendar entry can already have charged this lesson. Confirm the
      // physical arrival without charging it a second time.
      if (teacher && attended.data()?.source === 'manual') {
        const noticeRef = db.doc(`opsNotices/attendance_${attendanceId}`), notice = (await tx.get(noticeRef)).data();
        tx.update(attendanceRef,{source:'teacher',arrivalAt:teacher.arrivalAt,notificationSuppressed:true,updatedAt:now()});
        if (notice && ['queued','blocked'].includes(notice.status)) tx.update(noticeRef,{status:'cancelled',error:'강사가 알림 없이 등원을 확인했습니다.'});
        audit(tx,db,actor,'teacher-confirm-existing-arrival',id,{attendanceId,arrivalAt:teacher.arrivalAt,units:attended.data()?.units,notificationSuppressed:true});
        return {duplicate:false,name};
      }
      return { duplicate: true, name };
    }
    const previousNotice = attended.exists ? await tx.get(db.doc(`opsNotices/attendance_${attendanceId}`)) : null;
    const source = reservation ? await makeupSource(tx, db, account, day, reservation.relatedDay || '', attendanceId) : undefined;
    const units = reservation ? (source?.charged ? 0 : 1) : lessonUnitsOn(account.schedule,day);
    const passRows=(await tx.get(db.collection('opsInvoices').where('studentId','==',id))).docs.map(d=>({...d.data(),id:d.id}) as Invoice);
    const passRecords=(await tx.get(db.collection('opsAttendance').where('studentId','==',id))).docs.map(d=>d.data() as Attendance);
    const cycle=nextRecordedCycle(account,passRecords,{id:attendanceId,studentId:id,day,units,status:reservation?'makeup':'present'} as Attendance);
    const activation=nextPassDue(account,day,reservation?'makeup':'present')?await tx.get(db.doc(`opsInvoices/${account.nextPass!.invoiceId}`)):null;
    if(activation){const renewalReservation=account.nextPass!;account=activateNextPass(account,activation.data() as Invoice,day,now());tx.update(activation.ref,{...passInvoice(activation.data() as Invoice,true,now()),renewalReservation,reservedPass:false,cycleStart:day,lessonDate:day,updatedAt:now()});audit(tx,db,actor,'activate-next-pass',id,{invoiceId:activation.id,day,units:account.planUnits});}
    const advance=reservation?advanceFirstMakeupPass(account,passRows,passRecords,{...reservation,status:'makeup',units},now(),invoiceId):null;
    const pass=advance||(activation?{account,passId:account.currentPassId}:lessonPass(account,passRows,day,reservation?0:units,attended.data() as Attendance|undefined,now(),invoiceId,cycle,passRecords));
    account=pass.account;
    if(pass.invoice){if(pass.created)tx.create(db.doc(`opsInvoices/${pass.invoice.id}`),pass.invoice);else tx.update(db.doc(`opsInvoices/${pass.invoice.id}`),{...pass.invoice});audit(tx,db,actor,'allocate-pass',id,{passId:pass.passId,day,units:pass.invoice.units,remaining:account.remaining});}
    const remaining = adjustBalance(account.remaining, 0, units);
    const openInvoiceId = account.ledgerVersion!==2 && remaining <= 0 && units > 0 && !account.openInvoiceId && !passRows.some(invoiceAwaitingStart) && !unresolvedReceipts(passRows).length ? newInvoice(tx, db, account, invoiceId, '수업 횟수 소진') : account.openInvoiceId;
    tx.set(attendanceRef, { ...(attended.data()?.additionalMakeups?{additionalMakeups:attended.data()!.additionalMakeups}:{}),...(pass.passId?{passId:pass.passId}:{}),id: attendanceId, studentId: id, name: account.name, day, at: now(), units, status: reservation ? 'makeup' : 'present', source: teacher ? 'teacher' : 'kiosk', ...(teacher ? {arrivalAt:teacher.arrivalAt, notificationSuppressed:true} : {}), note: reservation?.note || '', ...(reservation ? {relatedDay:reservation.relatedDay} : {}), updatedAt: now() });
    tx.update(ref, { ...account, remaining, openInvoiceId, updatedAt: now() });
    if (!teacher && !previousNotice?.exists) enqueue(tx, db, `attendance_${attendanceId}`, account, 'attendance', { student_name: String(owner.name || account.name), attendance_time: new Date().toLocaleTimeString('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hour12: false }) });
    if (teacher && previousNotice?.exists && ['queued','blocked'].includes(previousNotice.data()?.status)) tx.update(previousNotice.ref, { status:'cancelled', error:'강사가 알림 없이 출석 처리했습니다.' });
    audit(tx, db, actor, teacher ? 'teacher-check-in' : 'check-in', id, { attendanceId, units, remaining, ...(teacher ? {arrivalAt:teacher.arrivalAt, notificationSuppressed:true} : {}), ...(activation?{passCreditUnits:account.planUnits}:{}), ...(reservation ? {relatedDay:reservation.relatedDay, completedReservation:true} : {}) });
    return { duplicate: false, name, ...(!teacher ? {noticeId: `attendance_${attendanceId}`} : {}) };
  });
}
export async function correctTeacherAttendanceTime(input: Record<string, unknown>, actor: string) {
  const id = key(input.attendanceId), db = database();
  return db.runTransaction(async tx => {
    const ref = db.doc(`opsAttendance/${id}`), old = (await tx.get(ref)).data() as Attendance | undefined;
    if (!old || old.day !== seoulDay() || input.day !== old.day || !['kiosk','teacher','manual'].includes(old.source || '') || !['present','makeup'].includes(old.status || 'present')) throw new HttpError(409, '오늘의 실제 출석 기록만 수정할 수 있습니다. 새로고침해주세요.');
    const account = (await tx.get(db.doc(`opsAccounts/${old.studentId}`))).data() as Account | undefined;
    const owner = account ? (await tx.get(db.doc(`students/${account.sourceStudentId || old.studentId}`))).data() : undefined;
    if (!account || !owner || !teacherAttendanceCourse(courseSubject(account, owner))) throw new HttpError(403, '피아노·드럼 출석만 수정할 수 있습니다.');
    const arrivalAt = correctedArrival(old.day, input.time);
    if (Date.parse(arrivalAt) > Date.now()) throw new HttpError(400, '미래 시간으로 수정할 수 없습니다.');
    if (old.arrivalAt === arrivalAt) return;
    if (old.updatedAt !== input.expectedUpdatedAt) throw new HttpError(409, '다른 화면에서 변경된 기록입니다. 새로고침 후 다시 수정해주세요.');
    const noticeRef = db.doc(`opsNotices/attendance_${id}`), notice = (await tx.get(noticeRef)).data();
    tx.update(ref, {arrivalAt, notificationSuppressed:true, updatedAt:now()});
    if (notice && ['queued','blocked'].includes(notice.status)) tx.update(noticeRef,{status:'cancelled',error:'강사가 등원 시간을 정정하여 발송하지 않았습니다.'});
    audit(tx, db, actor, 'teacher-correct-arrival-time', old.studentId, {attendanceId:id,before:old.arrivalAt || old.at,after:arrivalAt,notificationSuppressed:true});
  });
}
export async function adjust(input: Record<string, unknown>, actor: string) {
  const db = database(); const id = key(input.attendanceId); const units = integer(input.units, 0, 10, '차감 횟수'); const note = text(input.note);
  const invoiceId = randomUUID();
  await db.runTransaction(async tx => {
    const attendanceRef = db.doc(`opsAttendance/${id}`); const attendance = (await tx.get(attendanceRef)).data() as Attendance | undefined;
    if (!attendance) throw new Error('출석 기록을 찾을 수 없습니다.');
    if (['paused','excused_sick'].includes(attendance.status||'') && units !== 0) throw new Error('회차를 미루는 결석은 차감할 수 없습니다. 월별 출석표에서 상태를 먼저 변경해주세요.');
    if (attendance.status === 'makeup_reserved' && units !== 0) throw new Error('보강 예약은 월별 출석표에서 보강 완료로 변경해주세요.');
    if (attendance.status === 'cancelled' && units !== 0) throw new Error('취소 기록은 월별 출석표에서 상태를 먼저 변경해주세요.');
    const ref = db.doc(`opsAccounts/${attendance.studentId}`); const account = (await tx.get(ref)).data() as Account;
    if(singleLessonOn(account.schedule,attendance.day)&&units>0&&(attendance.status||'present')!=='present')throw Error('단발 수업은 실제 출석할 때만 차감합니다. 오지 않는 경우 단발 수업 예약을 취소해주세요.');
    const currentInvoice = account.openInvoiceId ? await tx.get(db.doc(`opsInvoices/${account.openInvoiceId}`)) : null;
    const passes=(await tx.get(db.collection('opsInvoices').where('studentId','==',account.id))).docs.map(d=>d.data() as Invoice);
    const records=(await tx.get(db.collection('opsAttendance').where('studentId','==',account.id))).docs.map(d=>d.data() as Attendance);
    if(units!==attendance.units&&records.some(r=>r.additionalMakeups?.some(m=>m.status==='makeup'&&m.relatedDay===attendance.day)))throw Error('이 수업에 연결된 추가 보강을 먼저 취소한 뒤 차감 횟수를 수정해주세요.');
    const stamp=now(),edited={...attendance,units,note,updatedAt:stamp};
    const reconciliation=reconcileAttendance(account,passes,records,edited,stamp,invoiceId);
    if(reconciliation){
      for(const row of reconciliation.attendance)tx.set(db.doc(`opsAttendance/${row.id}`),row);
      for(const invoice of reconciliation.invoices){
        if(passes.some(i=>i.id===invoice.id))tx.update(db.doc(`opsInvoices/${invoice.id}`),{...invoice});
        else tx.create(db.doc(`opsInvoices/${invoice.id}`),invoice);
      }
      tx.update(ref,{...reconciliation.account});
      audit(tx,db,actor,'reconcile-attendance',account.id,{attendanceId:id,before:attendance,after:edited,remainingBefore:account.remaining,remainingAfter:reconciliation.account.remaining,invoiceChanges:reconciliation.invoices.map(i=>({id:i.id,before:passes.find(p=>p.id===i.id)||null,after:i})),attendanceChanges:reconciliation.attendance.map(r=>({id:r.id,before:records.find(p=>p.id===r.id)||null,after:r}))});
      return;
    }
    const remaining = adjustBalance(account.remaining, attendance.units, units);
    const openInvoiceId = account.ledgerVersion!==2 && remaining <= 0 && !account.openInvoiceId && !passes.some(invoiceAwaitingStart) ? newInvoice(tx, db, account, invoiceId, '횟수 수정 후 소진') : account.openInvoiceId;
    if (remaining > 0 && attendance.units !== units && currentInvoice?.data()?.status === 'open' && !currentInvoice.data()?.reservedPass) tx.update(currentInvoice.ref, invoiceReviewPatch({kind:'attendance_changed',day:attendance.day,beforeRemaining:account.remaining,afterRemaining:remaining},now()));
    tx.update(ref, { remaining, openInvoiceId, updatedAt: now() });
    tx.update(attendanceRef, { units, note, updatedAt: now() });
    audit(tx, db, actor, 'adjust', account.id, { attendanceId: id, before: attendance.units, after: units, note, remaining });
  });
}
export async function correctAttendanceTime(input: Record<string, unknown>, actor: string) {
  const id = key(input.attendanceId), db = database();
  return db.runTransaction(async tx => {
    const ref = db.doc(`opsAttendance/${id}`);
    const old = (await tx.get(ref)).data() as Attendance | undefined;
    if (!old) throw Error('출석 기록을 찾을 수 없습니다.');
    const arrivalAt = correctedArrival(old.day, input.time);
    if (old.arrivalAt === arrivalAt) return { attendance: [old] };
    if (old.updatedAt !== input.expectedUpdatedAt) throw Error('다른 화면에서 기록이 변경됐습니다. 창을 닫고 다시 확인해주세요.');
    const updatedAt = now();
    tx.update(ref, { arrivalAt, updatedAt });
    audit(tx, db, actor, 'correct-attendance-time', old.studentId, { attendanceId: id, before: old.arrivalAt || old.at, after: arrivalAt, source: old.source || 'kiosk' });
    return { attendance: [{ ...old, arrivalAt, updatedAt }] };
  });
}
export async function createInvoice(studentId: unknown, actor: string) {
  const db = database(); const id = key(studentId); const invoiceId = randomUUID();
  await db.runTransaction(async tx => {
    const ref = db.doc(`opsAccounts/${id}`); const account = (await tx.get(ref)).data() as Account | undefined;
    if (!account?.active) throw new Error('수강 설정을 먼저 저장해주세요.');
    if(account.nextPass)throw Error('다음 수강권의 예약 청구가 이미 있습니다. 청구·수납에서 확인해주세요.');
    if (account.openInvoiceId) throw new Error('아직 완료하지 않은 청구가 있습니다.');
    const all=(await tx.get(db.collection('opsInvoices').where('studentId','==',id))).docs.map(d=>({...d.data(),id:d.id}) as Invoice);requireClearPassLinks(all);
    if(all.some(invoiceAwaitingStart))throw Error('이미 다음 수강권이 있습니다. 기존 청구를 확인해주세요.');
    newInvoice(tx, db, account, invoiceId, '원장 등록');
    tx.update(ref, { openInvoiceId: invoiceId, updatedAt: now() }); audit(tx, db, actor, 'invoice', id, { invoiceId });
  });
}
export async function payment(input: Record<string, unknown>, actor: string) {
  const db = database(); const id = key(input.invoiceId); const requestId = key(input.requestId); const method = text(input.method, 30);
  if (!(METHODS as readonly string[]).includes(method)) throw new Error('결제 수단을 선택해주세요.');
  const paymentDate = paymentDateInput(input.paymentDate);
  const paymentRef = db.doc(`opsPayments/${requestId}`);
  await db.runTransaction(async tx => {
    const invoiceRef = db.doc(`opsInvoices/${id}`);
    const [existing, snap] = await Promise.all([tx.get(paymentRef), tx.get(invoiceRef)]);
    if (existing.exists) {
      if(existing.data()?.cancelledAt)throw Error('취소된 수납 요청입니다. 창을 닫고 새로 수납해주세요.');
      if (existing.data()?.invoiceId !== id || existing.data()?.amount !== input.amount || existing.data()?.method !== method || (input.paymentDate !== undefined && (existing.data()?.paymentDate || seoulDay(new Date(existing.data()?.at))) !== paymentDate)) throw new Error('중복 요청 내용이 다릅니다.');
      return;
    }
    const invoice = snap.data() as Invoice | undefined; if (!invoice) throw new Error('청구를 찾을 수 없습니다.');
    if ((invoice.updatedAt || '') !== (input.expectedInvoiceUpdatedAt || '')) throw new Error('청구 내용이 변경됐습니다. 창을 닫고 다시 수납해주세요.');
    const accountRef = db.doc(`opsAccounts/${invoice.studentId}`); const account = (await tx.get(accountRef)).data() as Account;
    const all=(await tx.get(db.collection('opsInvoices').where('studentId','==',invoice.studentId))).docs.map(d=>({...d.data(),id:d.id}) as Invoice);
    requireInvoiceContract(account,invoice,passDay(invoice)||text(input.lessonDate)||seoulDay());
    const stamp=new Date(Math.max(Date.now(),(Date.parse(invoice.updatedAt||'')||0)+1)).toISOString(),linked=paymentPass(invoice,passDay(invoice)||text(input.lessonDate),all,stamp);
    const { paid, complete } = settle(invoice, input.amount as number);
    const priorReceipts=(await tx.get(db.collection('opsPayments').where('studentId','==',invoice.studentId))).docs.map(d=>({...d.data(),id:d.id}) as Payment);
    const duplicateReceiptIds=requireDistinctReceipt(priorReceipts,invoice.studentId,input,paymentDate,method);
    tx.create(paymentRef, { id: requestId, invoiceId: id, passId:linked.passId, studentId: invoice.studentId, amount: input.amount, method, paymentDate, at: now(), note: text(input.note), actor, ...(duplicateReceiptIds.length?{duplicateReceiptIds,duplicateReceiptReason:text(input.duplicateReceiptReason)}:{}) });
    tx.update(invoiceRef, { ...linked, paid, status: complete ? 'paid' : 'open' });
    if (complete) tx.update(accountRef, { remaining: account.remaining, openInvoiceId: account.openInvoiceId === id ? null : account.openInvoiceId, updatedAt: now() });
    audit(tx, db, actor, 'payment', invoice.studentId, { invoiceId: id, passId:linked.passId,lessonDate:passDay(linked),amount: input.amount, method, paymentDate, complete,creditedUnits:0,remaining:account.remaining,duplicateReceiptIds,duplicateReceiptReason:text(input.duplicateReceiptReason) });
  });
}
export async function cancelPayment(input:Record<string,unknown>,actor:string){
 const db=database(),paymentId=key(input.paymentId),paymentRef=db.doc(`opsPayments/${paymentId}`);
 return db.runTransaction(async tx=>{
  const payment=(await tx.get(paymentRef)).data() as Payment|undefined;
  if(!payment)throw Error('수납 기록을 찾을 수 없습니다.');
  if(payment.cancelledAt)return; // Repeated confirmation must never reverse twice.
  const invoiceRef=db.doc(`opsInvoices/${payment.invoiceId}`),accountRef=db.doc(`opsAccounts/${payment.studentId}`);
  const [invoiceSnap,accountSnap]=await Promise.all([tx.get(invoiceRef),tx.get(accountRef)]);
  const invoice=invoiceSnap.data() as Invoice|undefined,account=accountSnap.data() as Account|undefined;
  if(!invoice||!account)throw Error('연결된 청구 또는 수강 정보를 찾을 수 없습니다.');
  if(invoice.paid!==input.expectedPaid||(invoice.updatedAt||'')!==input.expectedInvoiceUpdatedAt||account.updatedAt!==input.expectedAccountUpdatedAt)throw Error('수납 또는 출결 정보가 변경됐습니다. 창을 닫고 새로고침한 뒤 확인해주세요.');
  const change=paymentCancellation(payment,invoice,account),stamp=now(),reason=text(input.reason);
  tx.update(paymentRef,{cancelledAt:stamp,cancelledBy:actor,cancelReason:reason,revertedUnits:change.revertedUnits});
  tx.update(invoiceRef,{paid:change.paid,status:'open',receiptCancelledAt:stamp,updatedAt:stamp});
  tx.update(accountRef,{remaining:change.remaining,openInvoiceId:account.openInvoiceId||invoice.id,updatedAt:stamp});
  audit(tx,db,actor,'cancel-payment',account.id,{paymentId,invoiceId:invoice.id,amount:payment.amount,wasComplete:invoice.status==='paid',revertedUnits:change.revertedUnits,remaining:change.remaining,reason});
 });
}

export async function editInvoice(input: Record<string, unknown>, actor: string) {
  const id = key(input.invoiceId), db = database();
  const units = integer(input.units, 1, 200, '수강 횟수');
  const amount = integer(input.amount, 1, 100000000, '청구 금액');
  if (!['next', 'current'].includes(String(input.kind))) throw Error('횟수 반영 방법을 선택해주세요.');
  const cycleStart = input.kind === 'current' ? validDay(input.cycleStart) : '';
  await db.runTransaction(async tx => {
    const ref = db.doc(`opsInvoices/${id}`), old = (await tx.get(ref)).data() as Invoice | undefined;
    if (!old || old.status !== 'open' || old.paid !== 0) throw Error('아직 수납하지 않은 청구만 수정할 수 있습니다.');
    if (cycleStart > seoulDay() && old.id !== `first_${old.studentId}`) throw Error('재등록일은 오늘 또는 이전 날짜로 입력해주세요.');
    if ((old.updatedAt || '') !== (input.expectedUpdatedAt || '')) throw Error('청구 내용이 변경됐습니다. 창을 닫고 다시 확인해주세요.');
    const account = (await tx.get(db.doc(`opsAccounts/${old.studentId}`))).data() as Account | undefined;
    if (old.reservedPass) throw Error('예약 청구는 총 등록 현황의 수강권을 눌러 수정해주세요.');
    if (!account || account.openInvoiceId !== id) throw Error('현재 청구 연결을 확인해주세요.');
    if(units!==account.planUnits||amount!==account.planAmount)throw Error('수강 조건 변경은 수강권 관리에서 적용 시점을 선택해주세요. 청구 수정에서는 현재 등록과 다른 미사용 청구만 맞출 수 있습니다.');
    const noticeRef = db.doc(`opsNotices/billing_${id}`), notice = (await tx.get(noticeRef)).data();
    if (notice && !['queued', 'blocked', 'review', 'cancelled'].includes(notice.status)) throw Error('결제 안내 처리 기록이 있어 수정할 수 없습니다. 발송 결과를 먼저 확인해주세요.');
    if(old.units!==units||old.amount!==amount){const [history,receipts]=await Promise.all([tx.get(db.collection('opsAttendance').where('studentId','==',old.studentId)),tx.get(db.collection('opsPayments').where('studentId','==',old.studentId))]);requireUnusedInvoice(old,history.docs.map(d=>d.data() as Attendance),receipts.docs.map(d=>d.data() as Payment));}
    const creditUnits = old.passId ? 0 : input.kind === 'current' ? 0 : units;
    if(old.passId&&old.allocationState==='allocated'&&old.units!==units)throw Error('이미 시작된 수강권 횟수는 총 등록 현황에서 수강권 변경으로 조정해주세요.');
    if (cycleStart) {
      const cycles = await tx.get(db.collection('opsInvoices').where('studentId', '==', old.studentId));
      if (cycles.docs.some(d => d.id !== id && d.data().status !== 'cancelled' && d.data().cycleStart === cycleStart)) throw Error('이 재등록일의 청구가 이미 있습니다. 기존 청구를 확인해주세요.');
    }
    if (old.units === units && old.amount === amount && (old.creditUnits ?? old.units) === creditUnits && (old.cycleStart || '') === cycleStart && !old.needsReview) return;
    const updatedAt = new Date(Math.max(Date.now(), Date.parse(old.updatedAt || '') + 1 || 0)).toISOString();
    tx.update(ref, { units, amount, creditUnits, cycleStart, ...(old.passId&&input.kind==='current'?{allocationState:'allocated',allocatedUnits:units,allocationAt:old.allocationAt||updatedAt}:{}), ...(old.lessonDate && cycleStart ? {lessonDate:cycleStart} : {}), needsReview: false, updatedAt });
    if (notice && notice.status !== 'cancelled') tx.update(noticeRef, { parameters: { ...notice.parameters, amount: String(amount), lesson_count: String(units) } });
    audit(tx, db, actor, 'edit-invoice', old.studentId, {
      invoiceId: id, before: { units: old.units, amount: old.amount, creditUnits: old.creditUnits ?? old.units, cycleStart: old.cycleStart || '' },
      after: { units, amount, creditUnits, cycleStart }, remaining: account.remaining, note: text(input.note),
    });
  });
}
export async function linkInvoiceLesson(input: Record<string, unknown>, actor: string) {
  const id = key(input.invoiceId), lessonDate = validDay(input.lessonDate), db = database();
  return db.runTransaction(async tx => {
    const ref = db.doc(`opsInvoices/${id}`), invoice = (await tx.get(ref)).data() as Invoice | undefined;
    if (!invoice || invoice.status === 'cancelled') throw Error('진행 중인 청구·수납을 확인해주세요.');
    if ((invoice.updatedAt || '') !== (input.expectedUpdatedAt || '')) throw Error('청구 내용이 변경됐습니다. 창을 닫고 다시 확인해주세요.');
    if(invoice.reservedPass)throw Error('예약 청구의 날짜는 총 등록 현황에서 수강권 예약을 변경해주세요.');
    if (!input.correctBoundary && invoice.lessonDate === lessonDate && invoice.passId && !invoice.linkReview) return { invoices: [invoice] };
    const others = await tx.get(db.collection('opsInvoices').where('studentId', '==', invoice.studentId));
    if (others.docs.some(d => d.id !== id && d.data().status !== 'cancelled' && (d.data().lessonDate || d.data().cycleStart) === lessonDate)) throw Error('이 1회차 날짜에 연결된 다른 청구가 있습니다. 수납 기록을 확인해주세요.');
    const accountRef=db.doc(`opsAccounts/${invoice.studentId}`),account=(await tx.get(accountRef)).data() as Account;
    requireInvoiceContract(account,invoice,lessonDate);
    requireUniquePass(others.docs.map(d=>({...d.data(),id:d.id}) as Invoice),invoice,lessonDate);
    if(input.correctBoundary===true){
      if(account.updatedAt!==input.expectedAccountUpdatedAt)throw Error('출결 또는 수강 정보가 변경됐습니다. 창을 닫고 다시 확인해주세요.');
      const history=await tx.get(db.collection('opsAttendance').where('studentId','==',invoice.studentId));
      const records=history.docs.map(d=>({...d.data(),id:d.id}) as Attendance);
      const corrected=correctCurrentPassBoundary(account,invoice,others.docs.map(d=>({...d.data(),id:d.id}) as Invoice),records,lessonDate,seoulDay());
      const stamp=new Date(Math.max(Date.now(),(Date.parse(account.updatedAt)||0)+1,(Date.parse(invoice.updatedAt||'')||0)+1)).toISOString();
      const nextAccount={...corrected.account,updatedAt:stamp},nextInvoice={...corrected.invoice,updatedAt:stamp};
      tx.update(accountRef,nextAccount);tx.update(ref,nextInvoice);
      for(const r of corrected.attendance)tx.update(db.doc(`opsAttendance/${r.id}`),{passId:r.passId,updatedAt:stamp});
      audit(tx,db,actor,'correct-current-pass-start',invoice.studentId,{before:{account,invoice,attendance:records.filter(r=>corrected.attendance.some(v=>v.id===r.id))},after:{account:nextAccount,invoice:nextInvoice,attendance:corrected.attendance},creditedUnits:0,receiptsUnchanged:true,attendanceFactsUnchanged:true});
      return {accounts:[nextAccount],invoices:[nextInvoice],attendance:corrected.attendance.map(r=>({...r,updatedAt:stamp}))};
    }
    let linked=invoice;
    if(!invoice.passId){
      const allocated=invoice.status==='paid'||invoice.creditUnits===0;
      if(!allocated&&!['already','activate','pending'].includes(String(input.allocation)))throw Error('기존 수강권의 횟수 반영 상태를 선택해주세요.');
      linked=passInvoice(invoice,allocated||input.allocation==='already',now());
      if(!allocated&&input.allocation==='activate'){const result=allocatedPass(account,linked,lessonDate,now());linked=result.invoice;tx.update(accountRef,{...result.account});audit(tx,db,actor,'allocate-pass',invoice.studentId,{passId:linked.passId,day:lessonDate,units:invoice.units,remaining:result.account.remaining});}
    }
    const updatedAt = new Date(Math.max(Date.now(), Date.parse(invoice.updatedAt || '') + 1 || 0)).toISOString();
    // Link billing metadata only: never reset lesson chronology or alter financial credit/review state.
    tx.update(ref, { ...linked,lessonDate,linkReview:false,updatedAt });
    audit(tx, db, actor, 'invoice-lesson-date', invoice.studentId, { invoiceId: id, before: invoice.lessonDate || invoice.cycleStart || '', after: lessonDate });
    return {invoices:[{...linked,lessonDate,linkReview:false,updatedAt}],accounts:[{...account,...(!invoice.passId&&invoice.status!=='paid'&&invoice.creditUnits!==0&&input.allocation==='activate'?allocatedPass(account,passInvoice(invoice,false,updatedAt),lessonDate,updatedAt).account:{})}]};
  });
}
export async function invoiceAction(input: Record<string, unknown>, actor: string) {
  const db = database(); const id = key(input.invoiceId);
  await db.runTransaction(async tx => {
    const ref = db.doc(`opsInvoices/${id}`); const invoice = (await tx.get(ref)).data() as Invoice | undefined;
    if (!invoice || invoice.status !== 'open') throw new Error('진행 중인 청구가 아닙니다.');
    if (Object.hasOwn(input,'expectedReviewRevision') && input.expectedReviewRevision !== invoiceReviewRevision(invoice)) throw Error('청구 내용이 변경됐습니다. 창을 다시 열고 확인해주세요.');
    const accountRef = db.doc(`opsAccounts/${invoice.studentId}`); const account = (await tx.get(accountRef)).data() as Account;
    const noticeRef = db.doc(`opsNotices/billing_${id}`); const notice = await tx.get(noticeRef);
    if (input.action === 'cancelInvoice') {
      if(invoice.paid>0)throw Error('수납된 청구는 취소할 수 없습니다. 수납 내역을 먼저 확인해주세요.');
      if(invoice.reservedPass)throw Error('예약 청구는 총 등록 현황의 수강권에서 예약을 취소해주세요.');
      const [history,receipts]=await Promise.all([tx.get(db.collection('opsAttendance').where('studentId','==',invoice.studentId)),tx.get(db.collection('opsPayments').where('studentId','==',invoice.studentId))]);
      requireUnusedInvoice(invoice,history.docs.map(d=>d.data() as Attendance),receipts.docs.map(d=>d.data() as Payment));
      if (notice.data()?.status === 'processing') throw new Error('발송 처리 중입니다. 잠시 후 확인해주세요.');
      tx.update(ref, { status: 'cancelled', updatedAt: now() });
      if (account.openInvoiceId === id) tx.update(accountRef, { openInvoiceId: null });
      if (notice.exists && ['queued', 'blocked', 'failed', 'review'].includes(notice.data()?.status)) tx.update(noticeRef, { status: 'cancelled' });
    } else if (input.action === 'confirmInvoice') {
      tx.update(ref, { needsReview: false, updatedAt: now() });
      if (notice.data()?.status === 'review') tx.update(noticeRef, { status: 'queued', error: '' });
    } else {
      if (account.billingExempt) throw Error('수납 불필요로 설정된 수강권입니다.');
      if (invoice.needsReview) throw new Error('횟수 수정에 따른 청구 내용을 먼저 확인해주세요.');
      if (notice.exists) throw new Error('이미 발송 대기 또는 처리 기록이 있습니다.');
      enqueue(tx, db, `billing_${id}`, account, 'billing', { student_name: account.name, amount: String(invoice.amount - invoice.paid), lesson_count: String(invoice.units) });
    }
    audit(tx, db, actor, String(input.action), invoice.studentId, { invoiceId: id });
  });
}
export async function issuePair(actor: string) {
  const db = database(); const code = randomBytes(16).toString('hex');
  await db.doc(`opsPairing/${hash(code)}`).set({ actor, expiresAt: Date.now() + 10 * 60000, used: false });
  return { code };
}
export async function pair(code: unknown) {
  if (typeof code !== 'string' || !/^[a-f0-9]{32}$/.test(code)) throw new Error('등록 코드를 확인해주세요.');
  const db = database(); const token = randomBytes(32).toString('hex'); const id = hash(token);
  await db.runTransaction(async tx => {
    const ref = db.doc(`opsPairing/${hash(code)}`); const data = (await tx.get(ref)).data();
    if (!data || data.used || data.expiresAt < Date.now()) throw new Error('코드가 만료되었습니다. 새 코드를 만들어주세요.');
    tx.update(ref, { used: true });
    tx.create(db.doc(`opsDevices/${id}`), { id, name: '출석 아이폰', active: true, createdAt: now(), expiresAt: Date.now() + 90 * 86400000, actor: data.actor });
  });
  return token;
}
export async function revoke(id: unknown) { await database().doc(`opsDevices/${key(id)}`).update({ active: false }); }

export async function releaseBlocked(actor: string) {
  const db = database();
  const blocked = await db.collection('opsNotices').where('status', '==', 'blocked').limit(100).get();
  for (const item of blocked.docs) await db.runTransaction(async tx => {
    const fresh = await tx.get(item.ref);
    if (fresh.data()?.status !== 'blocked') return;
    tx.update(item.ref, { status: 'queued', error: '' });
    audit(tx, db, actor, 'notice-config-retry', fresh.data()!.studentId, { noticeId: item.id });
  });
}

// A whole date range is validated before any writes; marking leave never changes balances.
/** Change an already charged lesson into an absence + its completed makeup.
 * No ordinary edit is allowed to bypass the pre-migration balance guard. */
export async function correctAttendancePair(input:Record<string,unknown>,actor:string) {
  const studentId=key(input.studentId),day=validDay(input.day),target=validDay(input.makeupDay),today=seoulDay();
  const start=input.firstDay?validDay(input.firstDay):'',db=database();
  if(target<=day||target>today||start>day)throw Error('원수업 이후 실제 보강한 날짜와 수강권 시작일을 확인해주세요.');
  return db.runTransaction(async tx=>{
    const ref=db.doc('opsAccounts/'+studentId),targetId=studentId+'_'+target;
    const [snap,attendance,calendar,book,ledger,notice]=await Promise.all([
      tx.get(ref),tx.get(db.collection('opsAttendance').where('studentId','==',studentId)),readCalendar(tx,db),
      tx.get(db.doc('opsLessonReferences/'+target.slice(0,7))),tx.get(db.doc('opsCourseLedgers/'+studentId)),
      tx.get(db.doc('opsNotices/attendance_'+studentId+'_'+day)),
    ]);
    const account=snap.data() as Account|undefined;
    if(!account||!account.active)throw Error('수강 상태를 먼저 확인해주세요.');
    const rows=attendance.docs.map(d=>({...d.data(),id:d.id}) as Attendance);
    const source=rows.find(r=>r.day===day);
    const seed=ledger.data()?.seed;
    if(!source||source.id!==studentId+'_'+day||source.units!==1||(source.status||'present')!=='present'||
       source.relatedDay||source.range||source.additionalOnly||source.passAllocations?.length||
       source.additionalMakeups?.some(m=>m.status!=='cancelled')||seed?.deferredDays?.includes(day)||
       (source.updatedAt||'')!==input.expectedUpdatedAt)
      throw Error('1회 차감된 정규 출석을 다시 선택해주세요.');
    if(academyClosed(target,calendar))throw Error('휴원일에는 보강할 수 없습니다.');
    if(rows.some(r=>r.day===target||r.day===day&&r.id!==source.id||r.relatedDay===day&&r.status!=='cancelled'||
        r.additionalMakeups?.some(m=>m.relatedDay===day&&m.status!=='cancelled'))||
       book.data()?.references?.some((r:Attendance)=>r.studentId===studentId&&r.day===target)||
       seed?.history?.some((r:Attendance)=>r.day===target))
      throw Error('기존 출결이나 보강 예약이 있습니다. 중복 여부를 확인해주세요.');
    const imported=account.importId?(await tx.get(db.doc('opsImports/'+account.importId))).data():null;
    if(imported&&target<=(imported.attendanceCutoffs?.[target.slice(0,7)]||imported.asOf||'')&&
      imported.history?.some((h:{cells:Attendance[]})=>h.cells?.some(r=>r.day===target)))
      throw Error('보강일에 이전 장부 출결이 있습니다.');
    let plan:ReturnType<typeof realignPasses>|undefined;
    if(start){
      if(seed)throw Error('이관 수강권의 날짜는 수강권 관리에서 확인해주세요.');
      const [bills,payments]=await Promise.all(['opsInvoices','opsPayments'].map(c=>tx.get(db.collection(c).where('studentId','==',studentId))));
      plan=realignPasses(account,rows,bills.docs.map(d=>({...d.data(),id:d.id}) as Invoice),
        payments.docs.map(d=>({...d.data(),id:d.id}) as Payment),start,today);
      if(plan.assignments.length+plan.links.length>400)throw Error('확인할 수업이 너무 많습니다. 기간을 줄여주세요.');
    }
    const stamp=now(),passId=plan?.assignments.find(a=>a.id===source.id)?.passId||source.passId;
    const absent:Attendance={...source,status:'absent',notificationSuppressed:true,updatedAt:stamp,...(passId?{passId}:{})};
    delete absent.arrivalAt;
    const makeup:Attendance={id:targetId,studentId,name:account.name,day:target,relatedDay:day,units:0,status:'makeup',
      at:stamp,updatedAt:stamp,note:'원수업에서 1회 차감',notificationSuppressed:true,source:'manual',...(passId?{passId}:{})};
    if(seed){
      if(day<seed.from||seed.deferredDays?.includes(target))throw Error('이관 이전 수업이나 회차를 미룬 날짜는 먼저 수강권에서 확인해주세요.');
      const bills=(await tx.get(db.collection('opsInvoices').where('studentId','==',studentId))).docs.map(d=>({...d.data(),id:d.id}) as Invoice);
      const before=projectLessonLedger(account,seed,rows,bills,today);
      const after=projectLessonLedger(account,seed,[...rows.filter(r=>r.id!==source.id),absent,makeup],bills,today,day);
      const balances=(p:typeof after)=>JSON.stringify(p.passes.map(i=>[i.id,i.start,i.remaining,i.charged]));
      if(after.issues.length||after.currentRemaining!==account.remaining||balances(before)!==balances(after)||
        after.passes.some(p=>p.actual&&!p.invoiceId&&!p.id.startsWith('opening_')))
        throw Error('기존 수강권의 시작일 또는 잔여가 달라집니다. 수강권 연결을 먼저 확인해주세요.');
    }
    const preview={day,target,before:account.remaining,after:plan?.patch.remaining??account.remaining,links:plan?.links||[]};
    const token=hash(JSON.stringify([studentId,source.updatedAt,account.updatedAt,preview,plan]));
    if(input.action==='previewAttendancePair')return {preview,token};
    if(input.action!=='correctAttendancePair'||input.token!==token)throw Error('기록이 바뀌었습니다. 변경 내역을 다시 확인해주세요.');
    tx.set(db.doc('opsAttendance/'+source.id),absent);
    tx.create(db.doc('opsAttendance/'+targetId),makeup);
    if(['blocked','queued'].includes(notice.data()?.status))tx.update(notice.ref,{status:'cancelled',error:'원수업 결석으로 정정'});
    if(plan){
      for(const a of plan.assignments)if(a.id!==source.id&&a.from!==a.passId)
        tx.update(db.doc('opsAttendance/'+a.id),{passId:a.passId,updatedAt:stamp});
      for(const i of plan.links)if(i.from!==i.to)
        tx.update(db.doc('opsInvoices/'+i.id),{lessonDate:i.to,cycleStart:i.to,updatedAt:stamp});
      tx.update(ref,{...plan.patch,updatedAt:stamp});
    }
    audit(tx,db,actor,'correct-attendance-pair',studentId,{source,makeup,preview,assignments:plan?.assignments||[],
      previousStart:account.currentPassStart||'',previousHistory:account.passHistory||[],chargedBefore:1,chargedAfter:1});
    return {preview};
  });
}

export async function recordAttendanceRange(input:Record<string,unknown>,actor:string) {
 const studentId=key(input.studentId),days=attendanceDays(input.start,input.end),db=database();
 return db.runTransaction(async tx=>{
  const account=(await tx.get(db.doc(`opsAccounts/${studentId}`))).data() as Account|undefined;
  if(!account)throw Error('먼저 수강 설정을 저장해주세요.');
  if(input.status!=='cancelled'&&days.some(day=>singleLessonOn(account.schedule,day)))throw Error('선택한 기간에 단발 수업 예약이 있습니다. 해당 예약을 먼저 취소해주세요.');
  const [records,imports]=await Promise.all([
   Promise.all(days.map(day=>tx.get(db.doc(`opsAttendance/${studentId}_${day}`)))),
   tx.get(db.collection('opsImports').where('matchedStudentId','==',account.sourceStudentId || studentId)),
  ]);
  const legacyDays=new Set<string>();
  for(const doc of imports.docs){
   const source=doc.data();
   if(doc.id!==account.importId && (!account.subject || !resolveImportedSubjects([account.subject],source.subject).length))continue;
   for(const history of source.history || [])for(const cell of history.cells || []){
    if(typeof cell.day==='string' && days.includes(cell.day) && cell.day<=(source.attendanceCutoffs?.[cell.day.slice(0,7)] || source.asOf))legacyDays.add(cell.day);
   }
  }
  const previous=records.filter(d=>d.exists).map(d=>d.data() as Attendance);
  const calendar=await readCalendar(tx,db);
  const attendance=rangeAttendance(input,account,previous,legacyDays,now()).filter(r=>r.status==='cancelled'||!academyClosed(r.day,calendar));
  if(attendance.length){const all=(await tx.get(db.collection('opsAttendance').where('studentId','==',studentId))).docs.map(d=>d.data() as Attendance);if(all.some(r=>r.additionalMakeups?.some(m=>m.status==='makeup'&&attendance.some(a=>a.day===m.relatedDay&&a.status!==previous.find(p=>p.day===a.day)?.status))))throw Error('이 기간에 추가 보강과 연결된 원수업이 있습니다. 추가 보강을 먼저 취소한 뒤 수정해주세요.');}
  for(const row of attendance)tx.set(db.doc(`opsAttendance/${row.id}`),row);
  if(attendance.length)audit(tx,db,actor,'attendance-range',studentId,{start:input.start,end:input.end,status:input.status,rangeId:input.rangeId,days:attendance.map(r=>r.day),before:previous});
  return {attendance:attendance.length?attendance:previous};
 });
}

// Manual records never send an arrival notification. Absolute units and revision
// checks prevent a retry or another open tab from deducting twice.
export async function recordAttendance(input: Record<string, unknown>, actor: string, policy?: 'scheduled-close') {
  const values = attendanceInput(input); const studentId = key(input.studentId);
  const db = database(); const id = `${studentId}_${values.day}`; const invoiceId = randomUUID();
  return db.runTransaction(async tx => {
    const ref = db.doc(`opsAttendance/${id}`); const accountRef = db.doc(`opsAccounts/${studentId}`);
    const [previous, accountSnap] = await Promise.all([tx.get(ref), tx.get(accountRef)]);
    const old = previous.data() as Attendance | undefined; let account = accountSnap.data() as Account | undefined;
    const calendar = await readCalendar(tx,db);
    const closed = academyClosed(values.day, calendar);
    const quick = input.dailyCheckin === true;
    if (quick) {
      const planned = account && dailyCheckinInput(withCalendar(account, calendar), old, values.day, seoulDay());
      if (!planned || planned.status !== values.status || planned.units !== values.units ||
          planned.relatedDay !== values.relatedDay || planned.expectedUpdatedAt !== input.expectedUpdatedAt) {
        throw new HttpError(409, '출결 또는 수업 일정이 변경됐습니다. 새로고침 후 확인해주세요.');
      }
      const owner = await tx.get(db.doc(`students/${account!.sourceStudentId || studentId}`));
      if (!owner.exists || enrollmentState(courseLifecycle(owner.data()!, studentId), values.day) !== 'active') {
        throw new HttpError(409, '재원 상태를 확인해주세요.');
      }
    }
    if (closed && !policy && values.status!=='cancelled' && values.day>=seoulDay()) throw Error('학원 휴원일에는 출결을 등록할 수 없습니다.');
    // This trusted server-only policy is checked inside the same transaction as
    // the write, so a concurrent check-in or schedule/lifecycle edit wins safely.
    if (policy === 'scheduled-close') {
      const skipped = { attendance: [] as Attendance[], accounts: [] as Account[], invoices: [] as Invoice[] };
      if (closed || singleLessonOn(account?.schedule,values.day) || (previous.exists&&!old?.additionalOnly) || old?.additionalMakeups?.some(m=>m.status==='makeup') || !account?.active || values.day !== seoulDay() || !plannedLesson(account.schedule, values.day)) return skipped;
      const owner = await tx.get(db.doc(`students/${account.sourceStudentId || studentId}`));
      if (!owner.exists || enrollmentState(courseLifecycle(owner.data()!, studentId), values.day) !== 'active') return skipped;
      if (account.importId) {
        const source = await tx.get(db.doc(`opsImports/${account.importId}`));
        if ((source.data()?.asOf || '') >= values.day) return skipped;
      }
    }
    if (!account) throw new Error('먼저 수강 설정을 저장해주세요.');
    if(singleLessonOn(account.schedule,values.day)&&!['present','cancelled'].includes(values.status))throw Error('단발 수업은 실제 출석할 때만 차감합니다. 오지 않는 경우 단발 수업 예약을 취소해주세요.');
    const currentInvoice = account.openInvoiceId ? await tx.get(db.doc(`opsInvoices/${account.openInvoiceId}`)) : null;
    if (old && Object.entries(values).every(([k,v]) => (old as unknown as Record<string, unknown>)[k] === v)) return { attendance:[old], accounts:[account], invoices: currentInvoice?.exists ? [{...currentInvoice.data(),id:currentInvoice.id} as Invoice] : [] };
    if (policy!=='scheduled-close' && (old?.updatedAt || '') !== (input.expectedUpdatedAt || '')) throw new Error('다른 화면에서 기록이 변경됐습니다. 새로고침 후 다시 확인해주세요.');

    if (values.status === 'makeup_reserved' || (values.status === 'makeup' && Boolean(values.relatedDay))) {
      if (values.status === 'makeup_reserved' && old && (old.units > 0 || ['present','makeup'].includes(old.status || 'present'))) throw Error('이미 출석한 날짜입니다. 출석 기록을 먼저 취소해주세요.');
      const original = await makeupSource(tx, db, account, values.day, values.relatedDay, id);
      if (values.status === 'makeup' && original.charged) values.units = 0;
    }
    const stamp=now();
    const passRows=(await tx.get(db.collection('opsInvoices').where('studentId','==',studentId))).docs.map(d=>({...d.data(),id:d.id}) as Invoice);
    const passRecords=(await tx.get(db.collection('opsAttendance').where('studentId','==',studentId))).docs.map(d=>d.data() as Attendance);
    if(old?.additionalMakeups?.some(m=>m.status==='makeup')&&!['present','makeup'].includes(values.status))throw Error('같은 날 추가 보강이 있습니다. 추가 보강을 먼저 취소한 뒤 출결 상태를 바꿔주세요.');
    if(old&&(old.status!==values.status||old.units!==values.units)&&passRecords.some(r=>r.additionalMakeups?.some(m=>m.status==='makeup'&&m.relatedDay===values.day)))throw Error('이 수업에 연결된 추가 보강이 있습니다. 추가 보강을 먼저 취소한 뒤 원수업을 수정해주세요.');
    const edited:Attendance={...old,...values,id,studentId,name:account.name,source:old?.source||'manual',at:old?.at||stamp,updatedAt:stamp,
      ...(quick ? {source:'manual' as const, arrivalAt:stamp, at:stamp} : {})};
    delete edited.range; delete edited.additionalOnly;
    const advance=advanceFirstMakeupPass(account,passRows,passRecords,edited,stamp,invoiceId);
    const reconciliation=advance?null:reconcileAttendance(account,passRows,passRecords,edited,stamp,invoiceId);
    if(reconciliation){
      for(const row of reconciliation.attendance)tx.set(db.doc(`opsAttendance/${row.id}`),row);
      for(const invoice of reconciliation.invoices){
        if(passRows.some(i=>i.id===invoice.id))tx.update(db.doc(`opsInvoices/${invoice.id}`),{...invoice});
        else tx.create(db.doc(`opsInvoices/${invoice.id}`),invoice);
      }
      tx.update(accountRef,{...reconciliation.account});
      audit(tx,db,actor,'reconcile-attendance',studentId,{attendanceId:id,before:old||null,after:edited,remainingBefore:account.remaining,remainingAfter:reconciliation.account.remaining,invoiceChanges:reconciliation.invoices.map(i=>({id:i.id,before:passRows.find(p=>p.id===i.id)||null,after:i})),attendanceChanges:reconciliation.attendance.map(r=>({id:r.id,before:passRecords.find(p=>p.id===r.id)||null,after:r}))});
      return; // Reload sequence anchors, invoice dates and all affected attendance together.
    }
    const latest=passRecords.map(r=>r.day).sort().at(-1)||'';
    const cycle=nextRecordedCycle(account,passRecords,{...values,id,studentId} as Attendance);
    const activation=nextPassDue(account,values.day,values.status,old?.status || (old?'present':undefined))?await tx.get(db.doc(`opsInvoices/${account.nextPass!.invoiceId}`)):null;
    if(activation){const renewalReservation=account.nextPass!;account=activateNextPass(account,activation.data() as Invoice,values.day,stamp);tx.update(activation.ref,{...passInvoice(activation.data() as Invoice,true,stamp),renewalReservation,reservedPass:false,cycleStart:values.day,lessonDate:values.day,updatedAt:stamp});audit(tx,db,actor,'activate-next-pass',studentId,{invoiceId:activation.id,day:values.day,units:account.planUnits});}
    const pass=advance||(activation?{account,passId:account.currentPassId}:lessonPass({...account,lastPassLessonDay:account.lastPassLessonDay||latest},passRows,values.day,values.relatedDay?0:values.units,old,stamp,invoiceId,cycle,passRecords));
    account=pass.account;
    if(pass.invoice){if(pass.created)tx.create(db.doc(`opsInvoices/${pass.invoice.id}`),pass.invoice);else tx.update(db.doc(`opsInvoices/${pass.invoice.id}`),{...pass.invoice});audit(tx,db,actor,'allocate-pass',studentId,{passId:pass.passId,day:values.day,units:pass.invoice.units,remaining:account.remaining});}
    const remaining = adjustBalance(account.remaining, old?.units || 0, values.units);
    const openInvoiceId = account.ledgerVersion!==2 && remaining <= 0 && values.units > (old?.units || 0) && !account.openInvoiceId && !passRows.some(invoiceAwaitingStart) && !unresolvedReceipts(passRows).length ? newInvoice(tx, db, policy === 'scheduled-close' ? {...account, autoBilling:false} : account, invoiceId, policy === 'scheduled-close' ? '자동 당일 취소 후 소진' : '수동 출결 기록 후 소진', stamp) : account.openInvoiceId;
    const review = account.ledgerVersion!==2 && remaining > 0 && values.units < (old?.units || 0);
    const reviewPatch = review && currentInvoice?.data()?.status === 'open' && !currentInvoice.data()?.reservedPass ? invoiceReviewPatch({kind:values.status==='cancelled'?'attendance_cancelled':'attendance_changed',day:values.day,beforeRemaining:accountSnap.data()!.remaining,afterRemaining:remaining},stamp) : undefined;
    if (reviewPatch) tx.update(currentInvoice!.ref, reviewPatch);
    const attendance:Attendance={ ...edited, ...(pass.passId?{passId:pass.passId}:{}) };
    const updatedAccount={...account,remaining,openInvoiceId,updatedAt:stamp};
    tx.set(ref, attendance);
    tx.update(accountRef, { ...account, remaining, openInvoiceId, updatedAt: stamp });
    audit(tx, db, actor, 'record-attendance', studentId, { attendanceId: id, before: old?.units || 0, ...values, remaining, ...(activation?{passCreditUnits:account.planUnits}:{}) });
    if(account.nextPass)return;
    const invoices:Invoice[]=openInvoiceId && openInvoiceId!==account.openInvoiceId ? [passInvoice({id:openInvoiceId,studentId:account.id,name:account.name,units:account.planUnits,amount:account.planAmount,paid:0,status:'open',needsReview:false,createdAt:stamp},false,stamp)] : currentInvoice?.exists ? [{...currentInvoice.data(),id:currentInvoice.id,...(reviewPatch||{})} as Invoice] : [];
    if(activation||pass.invoice)return; // Full refresh also loads the new cycle boundary and invoice date.
    return { attendance:[attendance], accounts:[updatedAccount], invoices };
  });
}

/** Extra bookings and completions are independent of the day's regular lesson. */
export async function saveAdditionalMakeups(input:Record<string,unknown>,actor:string){
 const studentId=key(input.studentId),day=validDay(input.day),requestId=key(input.requestId);
 const cancelId=input.cancelId?key(input.cancelId):'',completeId=input.completeId?key(input.completeId):'';
 if(cancelId&&completeId)throw Error('취소와 완료를 동시에 처리할 수 없습니다.');
 if(input.status!==undefined&&!['makeup','makeup_reserved'].includes(String(input.status)))throw Error('보강 예약 또는 완료를 선택해주세요.');
 const status=input.status==='makeup_reserved'?'makeup_reserved':'makeup';
 const relatedDays=cancelId||completeId?[]:(Array.isArray(input.relatedDays)?input.relatedDays.map(validDay):[]);
 if(!cancelId&&!completeId&&(!relatedDays.length||relatedDays.length>10||new Set(relatedDays).size!==relatedDays.length))throw Error('추가 보강 횟수와 서로 다른 원수업 날짜를 확인해주세요.');
 if(!cancelId&&(completeId||status==='makeup')&&day>seoulDay())throw Error('추가 보강 완료는 실제 수업한 날짜에만 기록해주세요.');
 const db=database(),id=`${studentId}_${day}`,ref=db.doc(`opsAttendance/${id}`),accountRef=db.doc(`opsAccounts/${studentId}`);
 const auditRef=db.doc(`opsAudit/additional_makeup_${requestId}`),digest=hash(JSON.stringify([studentId,day,relatedDays,cancelId,completeId,status]));
 await db.runTransaction(async tx=>{
  const [a,r,prior]=await Promise.all([tx.get(accountRef),tx.get(ref),tx.get(auditRef)]);
  if(prior.exists){if(prior.data()?.digest!==digest)throw Error('이미 처리한 요청과 내용이 다릅니다.');return;}
  if(!cancelId && academyClosed(day,await readCalendar(tx,db))) throw Error('학원 휴원일에는 보강을 등록할 수 없습니다.');
  const account=a.data() as Account|undefined,old=r.data() as Attendance|undefined;
  if(!account)throw Error('먼저 수강 등록을 해주세요.');
  if((old?.updatedAt||'')!==(input.expectedUpdatedAt||''))throw Error('다른 화면에서 출결이 변경됐습니다. 새로고침 후 다시 확인해주세요.');
  const stamp=new Date(Math.max(Date.now(),(Date.parse(old?.updatedAt||'')||0)+1)).toISOString();
  const extras=structuredClone(old?.additionalMakeups||[]);let balanceDelta=0;
  const completionUnits=async(relatedDay:string,extraId='')=>{
   const source=await makeupSource(tx,db,account,day,relatedDay,'',extraId);
   const units=source.charged?0:1;
   const balanceUnits=account.ledgerVersion===2?0:account.currentPassStart&&relatedDay<account.currentPassStart?0:units;
   return {units,balanceUnits};
  };
  if(cancelId){
   const extra=extras.find(m=>m.id===cancelId&&m.status!=='cancelled');
   if(!extra)throw Error('취소할 추가 보강을 다시 확인해주세요.');
   balanceDelta=extra.status==='makeup'?extra.balanceUnits:0;extra.status='cancelled';extra.updatedAt=stamp;
  }else if(completeId){
   const extra=extras.find(m=>m.id===completeId&&m.status==='makeup_reserved');
   if(!extra)throw Error('완료할 보강 예약을 다시 확인해주세요.');
   Object.assign(extra,await completionUnits(extra.relatedDay,extra.id),{status:'makeup',at:stamp,updatedAt:stamp});
   balanceDelta-=extra.balanceUnits;
  }else{
   if(status==='makeup'&&(!old||!['present','makeup'].includes(old.status||'present')))throw Error('정규 출석 또는 보강 완료가 있는 날짜에 추가해주세요.');
   if(!old){
    const ledger=(await tx.get(db.doc(`opsCourseLedgers/${studentId}`))).data();
    if(ledger?.seed?.history?.some((r:Attendance)=>r.day===day))throw Error('이 날짜에 이전 장부 출결이 있습니다. 출결을 먼저 확인해주세요.');
   }
   if(extras.filter(m=>m.status!=='cancelled').length+relatedDays.length>10)throw Error('하루 추가 보강은 최대 10회까지 기록할 수 있습니다.');
   for(const [index,relatedDay] of relatedDays.entries()){
    const allocation=await completionUnits(relatedDay);
    const {units,balanceUnits}=status==='makeup'?allocation:{units:0,balanceUnits:0};
    extras.push({id:hash(`${requestId}_${index}`),relatedDay,units,balanceUnits,status,at:stamp,updatedAt:stamp});balanceDelta-=balanceUnits;
   }
  }
  // A reservation container is not regular attendance and must not hide its forecast.
  const parent:Attendance=old||{id,studentId,name:account.name,day,status:'cancelled',units:0,note:'',source:'manual',at:stamp,updatedAt:stamp,additionalOnly:true};
  tx.set(ref,{...parent,additionalMakeups:extras,updatedAt:stamp});
  tx.update(accountRef,{remaining:account.remaining+balanceDelta,updatedAt:stamp});
  tx.create(auditRef,{actor,action:'additional-makeups',studentId,digest,at:stamp,detail:{attendanceId:id,before:old?.additionalMakeups||[],after:extras,balanceDelta}});
 });
}

// Absolute balance correction, separate from attendance and payment records.
export async function correctRemaining(input: Record<string, unknown>, actor: string) {
  const studentId=key(input.studentId), requestId=key(input.requestId);
  const remaining=integer(input.remaining,-1000,1000,'남은 횟수'), note=text(input.note);
  const db=database(), ref=db.doc(`opsAccounts/${studentId}`);
  const auditRef=db.doc(`opsAudit/balance_${requestId}`);
  const digest=hash(JSON.stringify([studentId,remaining,note]));
  return db.runTransaction(async tx=>{
    const [accountSnap, previous]=await Promise.all([tx.get(ref),tx.get(auditRef)]);
    const account=accountSnap.data() as Account|undefined;
    if(!account)throw Error('먼저 수강 등록을 해주세요.');
    const invoiceSnap=account.openInvoiceId?await tx.get(db.doc(`opsInvoices/${account.openInvoiceId}`)):null;
    if(previous.exists){
      if(previous.data()?.digest!==digest)throw Error('이미 처리한 요청과 내용이 다릅니다.');
      return {accounts:[account],invoices:invoiceSnap?.exists?[invoiceSnap.data() as Invoice]:[]};
    }
    if(account.updatedAt!==input.expectedUpdatedAt || account.remaining!==input.expectedRemaining)throw Error('다른 화면에서 잔여 횟수가 변경됐습니다. 새로고침 후 다시 수정해주세요.');
    if(input.reconciliationFingerprint){
      const [source,original,events,records,invoices]=await Promise.all([
        account.importId?tx.get(db.doc(`opsImports/${account.importId}`)):Promise.resolve(null),
        account.importId?tx.get(db.doc(`opsImports/${account.importId}/revisions/1`)):Promise.resolve(null),
        tx.get(db.collection('opsAudit').where('studentId','==',studentId)),
        tx.get(db.collection('opsAttendance').where('studentId','==',studentId)),
        tx.get(db.collection('opsInvoices').where('studentId','==',studentId)),
      ]);
      const report=reviewBalance(account,source?.exists?{...source.data(),id:source.id,...(original?.exists?{openingHistory:original.data()?.history}:{})} as BalanceSource:undefined,events.docs.map(d=>({...d.data(),id:d.id}) as BalanceAudit),records.docs.map(d=>({...d.data(),id:d.id}) as Attendance),invoices.docs.map(d=>({...d.data(),id:d.id}) as Invoice));
      if(report.fingerprint!==input.reconciliationFingerprint || report.status!=='correct' || report.expected!==remaining)throw Error('점검 이후 근거가 변경됐습니다. 다시 점검해주세요.');
    }

    const at=new Date(Math.max(Date.now(),Date.parse(account.updatedAt)+1)).toISOString();
    let invoice=invoiceSnap?.data() as Invoice|undefined;
    let openInvoiceId=account.openInvoiceId;
    const passes=(await tx.get(db.collection('opsInvoices').where('studentId','==',studentId))).docs.map(d=>d.data() as Invoice);
    if(remaining<=0 && !openInvoiceId&&!passes.some(invoiceAwaitingStart)){
      openInvoiceId=newInvoice(tx,db,{...account,autoBilling:false},randomUUID(),'잔여 횟수 정정 후 소진',at);
      invoice={id:openInvoiceId,studentId,name:account.name,units:account.planUnits,amount:account.planAmount,paid:0,status:'open',needsReview:false,createdAt:at};
    }else if(remaining!==account.remaining && invoice?.status==='open' && !invoice.reservedPass){
      const patch=invoiceReviewPatch({kind:'balance_changed',beforeRemaining:account.remaining,afterRemaining:remaining},at);
      invoice={...invoice,...patch};tx.update(invoiceSnap!.ref,patch);
    }
    const updated={...account,remaining,openInvoiceId,updatedAt:at};
    tx.update(ref,{remaining,openInvoiceId,updatedAt:at});
    tx.create(auditRef,{actor,action:'correct-remaining',studentId,digest,detail:{before:account.remaining,after:remaining,note},at});
    if(account.nextPass)return;
    return {accounts:[updated],invoices:invoice?[invoice]:[]};
  });
}

export async function createCurrentCycleInvoice(input:Record<string,unknown>,actor:string){
 const first=input.kind==='first';
 const id=key(input.studentId),cycleStart=first&&!input.cycleStart?'':validDay(input.cycleStart);
 if(cycleStart>seoulDay()&&!first)throw Error('재등록일은 오늘 또는 이전 날짜로 입력해주세요.');
 const db=database(),invoiceId=first?`first_${id}`:`cycle_${hash(JSON.stringify([id,cycleStart]))}`;
 return db.runTransaction(async tx=>{
  const ref=db.doc(`opsAccounts/${id}`),invoiceRef=db.doc(`opsInvoices/${invoiceId}`);
  const [a,old]=await Promise.all([tx.get(ref),tx.get(invoiceRef)]);const account=a.data() as Account|undefined;
  if(!account?.active)throw Error('수강 설정을 먼저 저장해주세요.');
  if(old.exists)throw Error('이 재등록일의 청구가 이미 있습니다. 기존 청구를 확인해주세요.');
  const cycles=await tx.get(db.collection('opsInvoices').where('studentId','==',id));
  if(cycles.docs.some(d=>d.data().status!=='cancelled' && (d.data().lessonDate||d.data().cycleStart)===cycleStart))throw Error('이 재등록일의 청구가 이미 있습니다. 기존 청구를 확인해주세요.');
  if(account.openInvoiceId)throw Error('진행 중인 청구가 있습니다. 기존 청구를 확인해주세요.');
  if(account.updatedAt!==input.expectedUpdatedAt)throw Error('수강 정보가 변경됐습니다. 창을 닫고 다시 확인해주세요.');
  requireClearPassLinks(cycles.docs.map(d=>({...d.data(),id:d.id}) as Invoice));
  if(cycles.docs.some(d=>invoiceAwaitingStart(d.data() as Invoice)))throw Error('이미 미사용 청구·선납 수강권이 있습니다. 기존 수강권을 먼저 확인해주세요.');
  const at=now();const invoice:Invoice=passInvoice({id:invoiceId,studentId:id,name:account.name,units:account.planUnits,amount:account.planAmount,paid:0,status:'open',needsReview:false,createdAt:at,creditUnits:0,...(cycleStart?{cycleStart}:{})},true,at);
  tx.create(invoiceRef,invoice);tx.update(ref,{openInvoiceId:invoiceId,updatedAt:at});
  audit(tx,db,actor,'current-cycle-invoice',id,{invoiceId,cycleStart,amount:invoice.amount,remaining:account.remaining,creditUnits:0});
  return {accounts:[{...account,openInvoiceId:invoiceId,updatedAt:at}],invoices:[invoice]};
 });
}

// One transaction prevents a failed course edit from leaving a half-saved profile.
export async function saveStudentInfo(input: Record<string, unknown>, actor: string) {
 const sourceStudentId = key(input.sourceStudentId), id = key(input.studentId), db = database();
 const name = Object.hasOwn(input, 'name') ? (typeof input.name === 'string' ? input.name.trim() : '') : undefined;
 if (name !== undefined && (!name || name.length > 100 || /[\r\n\u0000]/.test(name))) throw Error('학생 이름을 1~100자로 입력해주세요.');
 const phone = Object.hasOwn(input, 'phone') ? guardianPhone(input.phone) : undefined;
 const changeCourse = Object.hasOwn(input, 'group'), group = text(input.group, 80), subject = text(input.subject, 80);
 if (changeCourse && (!REGISTRATION_SUBJECTS.includes(group) || !['add','change'].includes(String(input.mode)))) throw Error('과목과 변경 방법을 선택해주세요.');
 await db.runTransaction(async tx => {
  const studentRef = db.doc(`students/${sourceStudentId}`);
  const [person, courses, legacy] = await Promise.all([tx.get(studentRef), tx.get(db.collection('opsAccounts').where('sourceStudentId', '==', sourceStudentId)), tx.get(db.doc(`opsAccounts/${sourceStudentId}`))]);
  const student = person.data(); if (!student) throw Error('학생을 찾을 수 없습니다.');
  const subjects = studentSubjects(student), groups = student.operationsCourseGroups || {};
  if (id !== sourceStudentId && !subjects.some(s => enrollmentId(sourceStudentId, s) === id) && !courses.docs.some(d => d.id === id)) throw Error('해당 학생의 수강 정보를 찾을 수 없습니다.');
  const documents = new Map<string, FirebaseFirestore.DocumentSnapshot>(courses.docs.map(d => [d.id, d]));
  if (legacy.exists) documents.set(legacy.id, legacy);
  const accounts = [...documents.values()].map(d => ({ ...d.data(), id: d.id }) as Account);
  const rename = name !== undefined && name !== student.name;
  const updatePhone = phone !== undefined && (phone !== student.phone || student.phoneLast4 !== phone.slice(-4) || accounts.some(a => a.phone !== phone || !a.checkinSuffixes.includes(phone.slice(-4))));
  if ((rename || changeCourse) && (student.name !== input.expectedName || (student.courseUpdatedAt || '') !== (input.expectedCourseUpdatedAt || ''))) throw Error('학생 정보가 다른 화면에서 변경됐습니다. 창을 닫고 다시 확인해주세요.');
  if (updatePhone && (String(student.phone || '').replace(/\D/g, '') !== String(input.expectedPhone ?? '').replace(/\D/g, '') || (student.phoneUpdatedAt || '') !== (input.expectedPhoneUpdatedAt || ''))) throw Error('보호자 번호가 다른 화면에서 변경됐습니다. 창을 닫고 다시 확인해주세요.');
  const canonical = (v: string) => v.includes('피아노') ? '피아노' : v, displaySubject = canonical(group);
  if (changeCourse) {
   if (legacy.exists) throw Error('통합 수강권은 과목별 분리 확인이 필요합니다.');
   if (id !== enrollmentId(sourceStudentId, subject) || !subjects.includes(subject)) throw Error('학생의 과목 정보를 확인해주세요.');
   if (subjects.some(s => (input.mode === 'add' || s !== subject) && canonical(groups[s] || s) === displaySubject)) throw Error('이미 등록된 과목입니다. 해당 과목에서 반을 변경해주세요.');
   if (input.mode === 'add' && subjects.includes(displaySubject)) throw Error('기존 과목 기록이 있어 같은 과목을 추가할 수 없습니다.');
  }
  if (!rename && !updatePhone && !changeCourse) return;
  const at = new Date(Math.max(Date.now(), ...[student.courseUpdatedAt, student.phoneUpdatedAt, ...accounts.map(a => a.updatedAt)].map(v => (Date.parse(v || '') || 0) + 1))).toISOString();
  const patch: Record<string, unknown> = {};
  if (rename) patch.name = name;
  if (rename || changeCourse) patch.courseUpdatedAt = at;
  if (updatePhone) Object.assign(patch, { phone, phoneLast4: phone!.slice(-4), phoneUpdatedAt: at });
  if (changeCourse) {
   patch.operationsCourseGroups = { ...groups, [input.mode === 'add' ? displaySubject : subject]: group };
   if (input.mode === 'add') patch.instruments = [...subjects, displaySubject];
  }
  // Validate every account before scheduling any write.
  const updates = accounts.filter(a => rename || updatePhone || (changeCourse && input.mode === 'change' && a.id === id)).map(a => {
   const updated = updatePhone ? contactAccount(a, String(student.phone || ''), phone!, at) : { ...a, updatedAt: at };
   if (rename) updated.name = [name!, ...a.name.split(' · ').slice(1)].join(' · ');
   if (changeCourse && input.mode === 'change' && a.id === id) Object.assign(updated, { attendanceGroup: group, displaySubject, name: `${name ?? student.name} · ${displaySubject}` });
   return updated;
  });
  tx.update(studentRef, patch);
  for (const a of updates) tx.update(documents.get(a.id)!.ref, { name: a.name, phone: a.phone, checkinSuffixes: a.checkinSuffixes, updatedAt: at, ...(changeCourse && input.mode === 'change' && a.id === id ? { attendanceGroup: group, displaySubject } : {}) });
  audit(tx, db, actor, 'save-student-info', sourceStudentId, { studentId: id, ...(rename ? { name: { before: student.name, after: name } } : {}), ...(updatePhone ? { phone: { before: student.phone || '', after: phone } } : {}), ...(changeCourse ? { course: { mode: input.mode, subject, before: groups[subject] || subject, group } } : {}) });
 });
}

export async function updateStudentPhone(input: Record<string, unknown>, actor: string) {
 const sourceStudentId = key(input.sourceStudentId), id = key(input.studentId), phone = guardianPhone(input.phone), db = database();
 return db.runTransaction(async tx => {
  const studentRef = db.doc(`students/${sourceStudentId}`);
  const [studentSnap, courses, legacy] = await Promise.all([
   tx.get(studentRef), tx.get(db.collection('opsAccounts').where('sourceStudentId', '==', sourceStudentId)), tx.get(db.doc(`opsAccounts/${sourceStudentId}`)),
  ]);
  const student = studentSnap.data();
  if (!student) throw Error('학생을 찾을 수 없습니다.');
  if (id !== sourceStudentId && !studentSubjects(student).some(s => enrollmentId(sourceStudentId, s) === id) && !courses.docs.some(d => d.id === id)) throw Error('해당 학생의 수강 정보를 찾을 수 없습니다.');
  const documents = new Map<string, FirebaseFirestore.DocumentSnapshot>(courses.docs.map(d => [d.id, d]));
  if (legacy.exists) documents.set(legacy.id, legacy);
  const accounts = [...documents.values()].map(d => ({ ...d.data(), id: d.id }) as Account);
  const previousPhone = String(student.phone || ''), before = previousPhone.replace(/\D/g, '');
  if (before === phone && student.phoneLast4 === phone.slice(-4) && accounts.every(a => a.phone === phone && a.checkinSuffixes.includes(phone.slice(-4)))) {
   return { contact: { sourceStudentId, phone, phoneUpdatedAt: student.phoneUpdatedAt || '' }, accounts };
  }
  if (before !== String(input.expectedPhone ?? '').replace(/\D/g, '') || (student.phoneUpdatedAt || '') !== (input.expectedUpdatedAt || '')) throw Error('보호자 번호가 다른 화면에서 변경됐습니다. 창을 닫고 다시 확인해주세요.');
  const at = new Date(Math.max(Date.now(), ...[student.phoneUpdatedAt, ...accounts.map(a => a.updatedAt)].map(v => (Date.parse(v || '') || 0) + 1))).toISOString();
  const updated = accounts.map(a => contactAccount(a, previousPhone, phone, at));
  tx.update(studentRef, { phone, phoneLast4: phone.slice(-4), phoneUpdatedAt: at });
  for (const account of updated) tx.update(documents.get(account.id)!.ref, { phone, checkinSuffixes: account.checkinSuffixes, updatedAt: at });
  audit(tx, db, actor, 'update-student-phone', sourceStudentId, { before: previousPhone, after: phone, accountIds: updated.map(a => a.id) });
  return { contact: { sourceStudentId, phone, phoneUpdatedAt: at }, accounts: updated };
 });
}

// Keep enrollment IDs stable so past attendance, payments and balances stay linked.
export async function renameStudent(input:Record<string,unknown>,actor:string){
 const sourceStudentId=key(input.sourceStudentId),id=key(input.studentId),db=database();
 const name=typeof input.name==='string'?input.name.trim():'';
 if(!name||name.length>100||/[\r\n\u0000]/.test(name))throw Error('학생 이름을 1~100자로 입력해주세요.');
 await db.runTransaction(async tx=>{
  const studentRef=db.doc(`students/${sourceStudentId}`);
  const [studentSnap,accounts,legacy]=await Promise.all([
   tx.get(studentRef),tx.get(db.collection('opsAccounts').where('sourceStudentId','==',sourceStudentId)),tx.get(db.doc(`opsAccounts/${sourceStudentId}`)),
  ]);
  const student=studentSnap.data();if(!student)throw Error('학생을 찾을 수 없습니다.');
  if(id!==sourceStudentId&&!studentSubjects(student).some(s=>enrollmentId(sourceStudentId,s)===id)&&!accounts.docs.some(d=>d.id===id))throw Error('해당 학생의 수강 정보를 찾을 수 없습니다.');
  if(student.name===name)return;
  if(student.name!==input.expectedName||(student.courseUpdatedAt||'')!==(input.expectedUpdatedAt||''))throw Error('학생 정보가 변경됐습니다. 창을 닫고 다시 확인해주세요.');
  const at=now();
  tx.update(studentRef,{name,courseUpdatedAt:at});
  const accountDocs=new Map<string,FirebaseFirestore.DocumentSnapshot>(accounts.docs.map(d=>[d.id,d]));if(legacy.exists)accountDocs.set(legacy.id,legacy);
  for(const account of accountDocs.values()){
   const suffix=String(account.data()?.name||'').split(' · ').slice(1).join(' · ');
   tx.update(account.ref,{name:suffix?`${name} · ${suffix}`:name,updatedAt:at});
  }
  audit(tx,db,actor,'rename-student',sourceStudentId,{before:student.name,after:name,accountIds:[...accountDocs.keys()]});
 });
}

export async function manageCourse(input:Record<string,unknown>,actor:string){
 const sourceStudentId=key(input.sourceStudentId),id=key(input.studentId),group=text(input.group,80),subject=text(input.subject,80);
 if(!REGISTRATION_SUBJECTS.includes(group)||!['add','change'].includes(String(input.mode)))throw Error('과목과 변경 방법을 선택해주세요.');
 const canonical=(v:string)=>v.includes('피아노')?'피아노':v;
 const displaySubject=canonical(group),db=database();
 await db.runTransaction(async tx=>{
  const studentRef=db.doc(`students/${sourceStudentId}`),ref=db.doc(`opsAccounts/${id}`);
  const [studentSnap,accountSnap,legacy]=await Promise.all([tx.get(studentRef),tx.get(ref),tx.get(db.doc(`opsAccounts/${sourceStudentId}`))]);
  const student=studentSnap.data(),account=accountSnap.data();if(!student)throw Error('학생을 찾을 수 없습니다.');
  const subjects=studentSubjects(student),groups=student.operationsCourseGroups||{};
  if(legacy.exists)throw Error('통합 수강권은 과목별 분리 확인이 필요합니다.');
  if(id!==enrollmentId(sourceStudentId,subject)||!subjects.includes(subject))throw Error('학생의 과목 정보를 확인해주세요.');
  if((student.courseUpdatedAt||'')!==(input.expectedUpdatedAt||''))throw Error('과목 정보가 변경됐습니다. 창을 닫고 다시 확인해주세요.');
  if(subjects.some(s=>(input.mode==='add'||s!==subject)&&canonical(groups[s]||s)===displaySubject))throw Error('이미 등록된 과목입니다. 해당 과목에서 반을 변경해주세요.');
  const at=now();
  if(input.mode==='add'){
   if(subjects.includes(displaySubject))throw Error('기존 과목 기록이 있어 같은 과목을 추가할 수 없습니다.');
   tx.update(studentRef,{instruments:[...subjects,displaySubject],operationsCourseGroups:{...groups,[displaySubject]:group},courseUpdatedAt:at});
  }else{
   tx.update(studentRef,{operationsCourseGroups:{...groups,[subject]:group},courseUpdatedAt:at});
   if(account)tx.update(ref,{attendanceGroup:group,displaySubject,name:`${student.name} · ${displaySubject}`,updatedAt:at});
  }
  audit(tx,db,actor,'manage-course',id,{mode:input.mode,subject,before:groups[subject]||subject,group});
 });
}

// Schedule edits never change attendance, balances, invoices or notifications.
export async function saveSchedule(input: Record<string, unknown>, actor: string) {
 const id=key(input.studentId),db=database(),ref=db.doc(`opsAccounts/${id}`);
 return db.runTransaction(async tx=>{
  const account=(await tx.get(ref)).data() as Account|undefined;
  if(!account)throw Error('먼저 수강 등록을 완료해주세요.');
  const stamp=new Date(Math.max(Date.now(),Date.parse(account.schedule?.updatedAt||'')+1||0)).toISOString();
  let schedule;
  const calendar = await readCalendar(tx,db);
  if (input.action==='moveLesson' || input.action==='placeTimetableLesson') {
   if (academyClosed(validDay(input.to),calendar) || (input.from && academyClosed(validDay(input.from),calendar)))
    throw Error('학원 휴원일에는 수업을 이동할 수 없습니다.');
  }
  if(input.action==='saveSingleLesson'){
   const source=(await tx.get(db.doc(`students/${account.sourceStudentId||id}`))).data(),day=validDay(input.day);
   if(!source||!account.active||enrollmentState(courseLifecycle(source,id),day)!=='active')throw Error('수강 중인 학생만 단발 수업을 예약할 수 있습니다.');
   const row=(await tx.get(db.doc(`opsAttendance/${id}_${day}`))).data() as Attendance|undefined;
   schedule=saveSingleLesson({...account.schedule,rules:account.schedule?.rules||[],moves:account.schedule?.moves||[],updatedAt:account.schedule?.updatedAt||'',calendar},input,row?[row]:[],stamp);
  }else if(input.action==='placeRegularTimetableLesson'){
   const source=(await tx.get(db.doc(`students/${account.sourceStudentId||id}`))).data();
   if(!source || !account.active || enrollmentState(courseLifecycle(source,id))!=='active')throw Error('휴원·퇴원 또는 중지된 과목은 시간표에 배치할 수 없습니다.');
   schedule=placeRegularTimetableLesson(account.schedule,input,stamp);
  }else if(input.action==='placeTimetableLesson'){
   const source=(await tx.get(db.doc(`students/${account.sourceStudentId||id}`))).data();
   const to=validDay(input.to),from=input.from?validDay(input.from):undefined;
   if(!source || !account.active || enrollmentState(courseLifecycle(source,id),to)!=='active')throw Error('휴원·퇴원 또는 중지된 과목은 시간표에 배치할 수 없습니다.');
   const records=(await Promise.all([...new Set([to,...(from?[from]:[])])].map(day=>tx.get(db.doc(`opsAttendance/${id}_${day}`))))).filter(d=>d.exists).map(d=>d.data() as Attendance);
   schedule=placeTimetableLesson(withCalendar(account,calendar).schedule,input,records,stamp);
  }else if(input.action==='moveLesson'){
   const from=validDay(input.from),to=validDay(input.to);
   const records=(await Promise.all([from,to].map(day=>tx.get(db.doc(`opsAttendance/${id}_${day}`))))).filter(d=>d.exists).map(d=>d.data() as Attendance);
   const imports=await tx.get(db.collection('opsImports').where('matchedStudentId','==',account.sourceStudentId||id));
   for(const doc of imports.docs){const source=doc.data();
    if(doc.id!==account.importId && (!account.subject || !resolveImportedSubjects([account.subject],source.subject).length))continue;
    for(const history of source.history||[])for(const cell of history.cells||[]){
     if([from,to].includes(cell.day) && cell.day<=(source.attendanceCutoffs?.[cell.day.slice(0,7)]||source.asOf) && !records.some(r=>r.day===cell.day && r.status==='cancelled'))throw Error('이전 장부 기록이 있는 날짜는 옮길 수 없습니다.');
    }
   }
   schedule=moveLesson(withCalendar(account,calendar).schedule,input,records,stamp);
  }else schedule=changeSchedule(account.schedule,input,stamp);
  delete schedule.calendar;
  tx.update(ref,{schedule});
  audit(tx,db,actor,input.action==='moveLesson'?'move-lesson':'lesson-schedule',id,{before:account.schedule||null,after:schedule});
  return {accounts:[{...account,id,schedule}]};
 });
}

export async function savePassHistory(input:Record<string,unknown>,actor:string){
 const id=key(input.studentId),db=database(),ref=db.doc(`opsAccounts/${id}`);
 return db.runTransaction(async tx=>{
  const account=(await tx.get(ref)).data() as Account|undefined;
  if(!account)throw Error('수강권을 찾을 수 없습니다.');
  if(account.updatedAt!==input.expectedUpdatedAt)throw Error('수강 정보가 변경됐습니다. 창을 닫고 다시 확인해주세요.');
  const passHistory=passHistoryInput(input.history,account.planUnits);
  const updatedAt=new Date(Math.max(Date.now(),Date.parse(account.updatedAt)+1)).toISOString();
  tx.update(ref,{passHistory,updatedAt});
  audit(tx,db,actor,'pass-history',id,{before:account.passHistory||[],after:passHistory});
 });
}

export async function saveNextPass(input:Record<string,unknown>,actor:string){
 const id=key(input.studentId),db=database(),ref=db.doc(`opsAccounts/${id}`),newId=randomUUID();
 return db.runTransaction(async tx=>{
  const account=(await tx.get(ref)).data() as Account|undefined;
  if(!account?.active)throw Error('수강 등록을 먼저 확인해주세요.');
  if(account.updatedAt!==input.expectedUpdatedAt)throw Error('수강 정보가 변경됐습니다. 창을 닫고 다시 확인해주세요.');
  const previous=account.nextPass;
  const cycles=await tx.get(db.collection('opsInvoices').where('studentId','==',id));
  const invoices = cycles.docs.map(d => ({...d.data(), id:d.id}) as Invoice);
  const history=(await tx.get(db.collection('opsAttendance').where('studentId','==',id))).docs.map(d=>d.data() as Attendance);
  const receipts=(await tx.get(db.collection('opsPayments').where('studentId','==',id))).docs.map(d=>d.data() as Payment);
  const today = seoulDay();
  const sameDay = invoices.filter(i => i.status !== 'cancelled' && (i.lessonDate || i.cycleStart) === input.start);
  if (!input.cancel && input.mode === 'date' && typeof input.start === 'string' && input.start === account.currentPassStart && sameDay.length === 1) {
   const bill = sameDay[0];
   const passId = bill.passId || bill.id;
   const beforeStart = input.start > today;
   if (beforeStart && (input.amendCurrent!==true || input.expectedInvoiceId!==bill.id))
    throw Error('이 날짜에 이미 등록한 수강권이 있습니다. 수강권 관리에서 시작 전 수강권 변경을 선택해주세요.');
   if (input.expectedInvoiceId!==undefined && (input.expectedInvoiceId!==bill.id ||
       input.expectedInvoiceUpdatedAt!==(bill.updatedAt||'')))
    throw Error('청구가 변경됐습니다. 수강권 관리를 다시 열어주세요.');
   if (currentPassInvoice(account,invoices)?.id!==bill.id) {
    throw Error('현재 사용 중인 수강권과 청구 연결을 확인해주세요.');
   }
   const terms = nextPassInput(input,bill.id,today);
   if (terms.amount !== bill.amount) {
    if (bill.status==='paid'||bill.paid || receipts.some(p => p.invoiceId === bill.id)) throw Error('수납 기록이 있는 수강권은 수강료를 유지하고 횟수만 변경할 수 있습니다.');
    const notice = (await tx.get(db.doc('opsNotices/billing_'+bill.id))).data();
    if (notice && !['cancelled','failed','blocked'].includes(notice.status)) throw Error('이미 요청한 결제 안내 금액을 먼저 확인해주세요.');
   }
   const stamp = new Date(Math.max(Date.now(),(Date.parse(account.updatedAt)||0)+1)).toISOString();
   const remaining = account.remaining + terms.units - bill.units;
   if (remaining < 0) throw Error('사용한 횟수와 잔여 횟수를 확인해주세요.');
   const highestOrdinal = Math.max(0,...history.flatMap(row => (row.passAllocations || [])
    .filter(allocation => allocation.passId === passId)
    .map(allocation => allocation.firstOrdinal + allocation.units - 1)));
   if (terms.units < highestOrdinal) throw Error('이미 배정된 회차보다 등록 횟수를 줄일 수 없습니다.');

   tx.update(db.doc('opsInvoices/'+bill.id),{units:terms.units, amount:terms.amount, allocatedUnits:terms.units, updatedAt:stamp,
    ...(bill.renewalReservation ? {renewalReservation:{...bill.renewalReservation,units:terms.units,amount:terms.amount}} : {})});
   tx.update(ref,{planUnits:terms.units,planAmount:terms.amount,remaining,updatedAt:stamp,
    initialPlanUnits:account.initialPlanUnits||account.planUnits,
    passHistory:[...(account.passHistory||[]).filter(p=>p.start!==terms.start),{start:terms.start,units:terms.units}].sort((a,b)=>a.start.localeCompare(b.start))});
   audit(tx,db,actor,'amend-current-pass',id,{invoiceId:bill.id,day:terms.start,beforeStart,before:{units:bill.units,amount:bill.amount},after:{units:terms.units,amount:terms.amount},note:terms.note});
   return;
  }
  if(!input.cancel&&account.currentPassStart&&account.currentPassStart>today&&!previous&&
    (input.mode==='depleted'||(input.mode==='date'&&String(input.start)<=account.currentPassStart)))
   throw Error('첫 수업 전입니다. 기존 수강권을 변경하거나, 다음 수강권의 시작일을 첫 수업일 이후로 지정해주세요.');
  if(input.amendCurrent===true||input.amendToday===true)throw Error('현재 수강권이 변경됐습니다. 다시 확인해주세요.');
  if(input.cancel!==true&&input.mode==='date'&&sameDay.some(i=>i.id!==previous?.invoiceId))throw Error('해당 날짜에 다른 수강권 청구가 있습니다. 1회차 날짜를 확인해주세요.');
  if(input.cancel!==true)requireClearPassLinks(invoices);
  const pending=cycles.docs.filter(d=>d.id!==previous?.invoiceId&&d.data().status!=='cancelled'&&(d.data().allocationState==='pending'||!d.data().lessonDate&&!d.data().cycleStart&&!d.data().reservedPass));
  if(!previous&&pending.length>1)throw Error('다음 수강권이 여러 건 있습니다. 청구·수납에서 먼저 확인해주세요.');
  const reusable=!previous?pending[0]:undefined;
  const invoiceRef=db.doc(`opsInvoices/${previous?.invoiceId||reusable?.id||newId}`);
  const old=previous?(await tx.get(invoiceRef)).data() as Invoice:reusable?.data() as Invoice|undefined;
  const noticeRef=db.doc(`opsNotices/billing_${invoiceRef.id}`),notice=old?await tx.get(noticeRef):null;
  if(old)requireUnusedInvoice(old,history,receipts);
  if(old?.paid)throw Error('예약 수강권에 수납 내역이 있습니다. 수납 내역을 확인한 뒤 변경해주세요.');
  if(notice?.exists&&!['cancelled','failed','blocked'].includes(notice.data()?.status))throw Error('결제 안내가 발송 요청된 예약입니다. 안내 상태를 먼저 확인해주세요.');
  const stamp=new Date(Math.max(Date.now(),Date.parse(account.updatedAt)+1)).toISOString();
  if(input.cancel===true){
   if(!previous)throw Error('취소할 예약이 없습니다.');
   tx.update(invoiceRef,{status:'cancelled',updatedAt:stamp});
   tx.update(ref,{nextPass:null,openInvoiceId:account.openInvoiceId===previous.invoiceId?null:account.openInvoiceId,updatedAt:stamp});
  }else{
   const nextPass=nextPassInput(input,invoiceRef.id);
   const invoice:Invoice={passId:invoiceRef.id,allocationState:'pending',allocatedUnits:0,id:invoiceRef.id,studentId:id,name:account.name,units:nextPass.units,amount:nextPass.amount,paid:0,status:'open',needsReview:false,createdAt:old?.createdAt||stamp,updatedAt:stamp,creditUnits:0,reservedPass:true,lessonDate:nextPass.start};
   const records=nextPass.mode==='date'&&nextPass.start<=seoulDay()
    ? (await tx.get(db.collection('opsAttendance').where('studentId','==',id))).docs.map(d=>({...d.data(),id:d.id}) as Attendance) : [];
   const first=recordedPassStart(account,nextPass,records,cycles.docs.map(d=>({...d.data(),id:d.id}) as Invoice));
   if(first){
    const updated=activateNextPass({...account,nextPass},invoice,first,stamp);
    // The operator's dated change supersedes spreadsheet ordinal anchors from this cycle onward.
    updated.referenceResetFrom=account.referenceResetFrom&&account.referenceResetFrom<first?account.referenceResetFrom:first;
    tx.set(invoiceRef,{...passInvoice(invoice,true,stamp),renewalReservation:nextPass,reservedPass:false,cycleStart:first,lessonDate:first});
    tx.update(ref,{...updated});
    audit(tx,db,actor,'apply-past-pass',id,{invoiceId:invoice.id,requestedStart:nextPass.start,day:first,passCreditUnits:nextPass.units,remaining:updated.remaining});
   }else{
    tx.set(invoiceRef,invoice);tx.update(ref,{nextPass,updatedAt:stamp});
   }
  }
  if(notice?.exists)tx.update(noticeRef,{status:'cancelled'});
  audit(tx,db,actor,input.cancel?'cancel-next-pass':'reserve-next-pass',id,{before:previous||null,invoiceId:invoiceRef.id,...(input.cancel?{}:{after:nextPassInput(input,invoiceRef.id)})});
 });
}

// Recheck ownership inside the write transaction: an already-open browser may
// still offer an obsolete projection for a first lesson that has been prepaid.
async function requireUnpaidLedgerFirst(tx:Transaction,db:Firestore,account:Account,invoices:Invoice[],day:string){
 if(account.ledgerVersion!==2){
  const history=await tx.get(db.collection('opsAttendance').where('studentId','==',account.id));
  if(currentPassInvoiceForDay(account,invoices,history.docs.map(d=>d.data() as Attendance),day,seoulDay()))throw Error('이 수업에 연결된 기존 수강권이 있습니다. 새 청구를 만들지 않고 기존 청구의 시작일과 회차를 먼저 확인해주세요.');
  return;
 }
 const ledger=(await tx.get(db.doc('opsCourseLedgers/'+account.id))).data();
 if(!ledger?.seed||day<ledger.seed.from)return;
 const history=await tx.get(db.collection('opsAttendance').where('studentId','==',account.id));
 const records=history.docs.map(d=>({...d.data(),id:d.id}) as Attendance),today=seoulDay();
 const context={positions:{},cycleStarts:[],canonical:{[account.id]:{seed:ledger.seed,records,invoices,today}}};
 const {sequence}=attendanceForecastSequence([account],records,[],context,[day],today);
 if(sequence.paidFirstSlots.has(account.id+'_'+day))throw Error('이미 선납된 수강권의 1회차입니다. 기존 수납 내역을 확인해주세요.');
 if(sequence.firstSlotInvoices.has(account.id+'_'+day))throw Error('이 수강권에 연결된 청구가 이미 있습니다. 기존 청구의 시작일을 확인해주세요.');
}

export async function prepareUpcomingInvoice(input:Record<string,unknown>,actor:string){
 const id=key(input.studentId),day=validDay(input.lessonDate),today=seoulDay();
 if(day<`${today.slice(0,7)}-01`||Date.parse(day)>Date.parse(today)+32*86400000)throw Error('현재 월 또는 가까운 예정 수업일을 확인해주세요.');
 const db=database(),ref=db.doc(`opsAccounts/${id}`),invoiceId=`upcoming_${hash(JSON.stringify([id,day]))}`,invoiceRef=db.doc(`opsInvoices/${invoiceId}`);
 return db.runTransaction(async tx=>{
  const account=(await tx.get(ref)).data() as Account|undefined;
  if(!account?.active)throw Error('수강 등록 상태를 확인해주세요.');
  const [owner,all]=await Promise.all([tx.get(db.doc(`students/${account.sourceStudentId||id}`)),tx.get(db.collection('opsInvoices').where('studentId','==',id))]);
  if(enrollmentState(courseLifecycle(owner.data()||{},id),today)!=='active')throw Error('휴원·퇴원 중인 과목입니다.');
  const linked=all.docs.find(d=>d.data().status!=='cancelled'&&(d.data().lessonDate||d.data().cycleStart)===day);
  if(linked)return {...linked.data(),id:linked.id} as Invoice;
  const lesson=(await tx.get(db.doc(`opsAttendance/${id}_${day}`))).data();
  if(lesson?.passId){const existing=all.docs.find(d=>(d.data().passId||d.id)===lesson.passId);if(existing)return {...existing.data(),id:existing.id} as Invoice;throw Error('출석에 연결된 수강권을 먼저 확인해주세요.');}
  const calendar = await readCalendar(tx,db);
  if(academyClosed(day,calendar))throw Error('휴원일에는 예정 수업을 청구할 수 없습니다.');
  const scheduledAccount=withCalendar(account,calendar);
  await requireUnpaidLedgerFirst(tx,db,scheduledAccount,all.docs.map(d=>({...d.data(),id:d.id}) as Invoice),day);
  if(all.docs.some(d=>d.id===invoiceId))throw Error('취소한 청구가 있는 날짜입니다. 기존 청구 내역을 확인해주세요.');
  if(account.updatedAt!==input.expectedUpdatedAt||(account.schedule?.updatedAt||'')!==(input.expectedScheduleUpdatedAt||''))throw Error('출결 또는 수강 정보가 변경됐습니다. 다시 확인해주세요.');
  if(account.nextPass)throw Error('다음 수강권의 예약 청구를 확인해주세요.');
  if(day>today&&!plannedLesson(scheduledAccount.schedule,day))throw Error('수업 예정일이 변경됐습니다. 출석표를 확인해주세요.');
  requireClearPassLinks(all.docs.map(d=>({...d.data(),id:d.id}) as Invoice));
  if(all.docs.some(d=>d.data().status==='open'&&!d.data().lessonDate&&!d.data().cycleStart))throw Error('날짜 미확인 청구를 먼저 확인해주세요.');
  const stamp=now();const invoice:Invoice=passInvoice({id:invoiceId,studentId:id,name:account.name,units:account.planUnits,amount:account.planAmount,paid:0,status:'open',needsReview:false,createdAt:stamp,lessonDate:day},false,stamp);
  tx.create(invoiceRef,invoice);tx.update(ref,{openInvoiceId:account.openInvoiceId||invoiceId,updatedAt:stamp});
  audit(tx,db,actor,'invoice',id,{invoiceId,lessonDate:day,reason:'출석표 1회차 청구 확정'});return invoice;
 });
}

// Confirm the selected monthly cycle and its receipt in one transaction.
// Merely opening the dialog never creates invoices, credits, or notices.
export async function monthlyPayment(input:Record<string,unknown>,actor:string){
 const studentId=key(input.studentId),day=validDay(input.lessonDate),requestId=key(input.requestId),db=database();
 const selectedId=input.invoiceId?key(input.invoiceId):'',invoiceId=selectedId||`monthly_${hash(JSON.stringify([studentId,day]))}`;
 const ref=db.doc(`opsInvoices/${invoiceId}`),accountRef=db.doc(`opsAccounts/${studentId}`),paymentRef=db.doc(`opsPayments/${requestId}`);
 const linkOnly=input.linkOnly===true;
 const paymentDate=linkOnly?'':paymentDateInput(input.paymentDate),method=text(input.method,30);
 if(!linkOnly&&!(METHODS as readonly string[]).includes(method))throw Error('결제 수단을 선택해주세요.');
 return db.runTransaction(async tx=>{
  const [accountSnap,invoiceSnap,receipt,all]=await Promise.all([tx.get(accountRef),tx.get(ref),tx.get(paymentRef),tx.get(db.collection('opsInvoices').where('studentId','==',studentId))]);
  if(receipt.exists){const previous=receipt.data()!;if(previous.cancelledAt)throw Error('취소된 수납 요청입니다. 창을 닫고 새로 수납해주세요.');if(previous.invoiceId!==invoiceId||previous.studentId!==studentId||previous.amount!==input.amount||previous.method!==method||previous.paymentDate!==paymentDate||previous.lessonDate!==day)throw Error('중복 요청 내용이 다릅니다.');return;}
  const account=accountSnap.data() as Account|undefined,old=invoiceSnap.data() as Invoice|undefined;
  const lesson=(await tx.get(db.doc(`opsAttendance/${studentId}_${day}`))).data();
  const makeupHistory=lesson?.passId&&lesson.passId!==(old?.passId||invoiceId)?(await tx.get(db.collection('opsAttendance').where('studentId','==',studentId))).docs.map(d=>({...d.data(),id:d.id}) as Attendance):[];
  const resolved=firstMakeupLinks(all.docs.map(d=>({...d.data(),id:d.id}) as Invoice),makeupHistory).find(link=>link.row.day===day);
  if(lesson?.passId&&lesson.passId!==(old?.passId||invoiceId)&&resolved?.passId!==(old?.passId||invoiceId))throw Error('이 출석에 연결된 기존 수강권을 선택해주세요.');
  if(!account)throw Error('수강 정보를 찾을 수 없습니다.');
  if(old&&old.studentId!==studentId)throw Error('다른 과목의 청구입니다.');
  if(selectedId&&!old)throw Error('청구를 찾을 수 없습니다.');
  if(all.docs.some(d=>d.id!==invoiceId&&d.data().status!=='cancelled'&&(d.data().lessonDate||d.data().cycleStart)===day))throw Error('이 1회차에 연결된 다른 청구가 있습니다. 창을 닫고 다시 확인해주세요.');
  if(old&&(old.lessonDate||old.cycleStart)&&(old.lessonDate||old.cycleStart)!==day)throw Error('다른 수강권 날짜에 연결된 청구입니다.');
  if(old)requireInvoiceContract(account,old,day);
  if(linkOnly){
   if(!old||old.status!=='paid'||old.paid<old.amount||old.needsReview)throw Error('수납 완료된 내역을 확인해주세요.');
   if(old.lessonDate===day&&old.passId&&!old.linkReview)return;
   if((old.updatedAt||'')!==(input.expectedInvoiceUpdatedAt||''))throw Error('청구가 변경됐습니다. 다시 확인해주세요.');
   requireUniquePass(all.docs.map(d=>({...d.data(),id:d.id}) as Invoice),old,day);
   tx.update(ref,{...(old.passId?old:passInvoice(old,true,now())),lessonDate:day,linkReview:false,updatedAt:now()});audit(tx,db,actor,'invoice-lesson-date',studentId,{invoiceId,before:passDay(old),after:day,linkedExistingPayment:true});return;
  }
  if(account.updatedAt!==input.expectedUpdatedAt)throw Error('수강 정보가 변경됐습니다. 창을 닫고 다시 확인해주세요.');
  if(old&&(!selectedId||(old.updatedAt||'')!==(input.expectedInvoiceUpdatedAt||'')))throw Error('청구가 변경됐습니다. 창을 닫고 다시 확인해주세요.');
  if(!old){
   const calendar=await readCalendar(tx,db);
   if(day>=seoulDay() && academyClosed(day,calendar))throw Error('휴원일에는 예정 수업을 청구할 수 없습니다.');
   await requireUnpaidLedgerFirst(tx,db,withCalendar(account,calendar),all.docs.map(d=>({...d.data(),id:d.id}) as Invoice),day);
  }
  if(!old){requireClearPassLinks(all.docs.map(d=>({...d.data(),id:d.id}) as Invoice));if(all.docs.some(d=>d.data().status!=='cancelled'&&(!d.data().lessonDate&&!d.data().cycleStart||d.data().allocationState==='pending'||d.data().reservedPass)))throw Error('미사용 청구 또는 선납 수강권이 이미 있습니다. 기존 청구를 확인한 뒤 연결해주세요.');}
  const stamp=new Date(Math.max(Date.now(),(Date.parse(old?.updatedAt||'')||0)+1)).toISOString();let invoice=old||monthlyInvoice(account,invoiceId,day,input,stamp);
  let remaining=account.remaining;
  if(!old||!invoice.passId){invoice=passInvoice(invoice,input.passAllocation==='already'||(!!old&&old.creditUnits===0),stamp);if(invoice.allocationState!=='allocated'&&!['activate','already','pending'].includes(String(input.passAllocation)))throw Error('이 수강권의 횟수가 잔여에 포함됐는지 선택해주세요. 포함됐다면 횟수 유지, 아직 포함되지 않았다면 횟수 추가를 선택하세요.');}
  // Explicitly resolving this invoice and collecting its receipt is one transaction.
  // Allocation state is authoritative even when a stale client asks to activate again.
  if(invoice.allocationState!=='allocated'&&!invoice.reservedPass){
   const history=(await tx.get(db.collection('opsAttendance').where('studentId','==',studentId))).docs.map(d=>d.data() as Attendance);
   if(!['activate','already'].includes(String(input.passAllocation))&&history.some(r=>r.day>=day&&r.day<=seoulDay()&&r.units>0&&['present','late_cancel'].includes(r.status||'present')))throw Error('이미 수업 기록이 있는 수강권입니다. 횟수가 잔여에 반영됐다면 ‘이미 포함됨’, 아직 반영하지 않았다면 ‘아직 포함 안 됨’을 선택해주세요. 과거 수납을 선납으로 처리할 수 없습니다.');
   if(input.passAllocation==='activate'){const activated=allocatedPass(account,invoice,day,stamp);invoice=activated.invoice;remaining=activated.account.remaining;}
   else if(input.passAllocation==='already')invoice=passInvoice(invoice,true,stamp);
   else if(invoice.linkReview&&input.passAllocation!=='pending')throw Error('이 수강권의 횟수 반영 상태를 선택해주세요.');
  }
  const linked=!!old&&(!old.passId||!old.lessonDate||old.linkReview===true);
  if(selectedId)invoice={...invoice,linkReview:false};
  invoice=paymentPass(invoice,day,all.docs.map(d=>({...d.data(),id:d.id}) as Invoice),stamp);
  if(invoice.reservedPass&&!invoice.lessonDate)throw Error('예약 수강권의 시작일을 먼저 확인해주세요.');
  const {paid,complete}=settle(invoice,input.amount as number);
  const priorReceipts=(await tx.get(db.collection('opsPayments').where('studentId','==',studentId))).docs.map(d=>({...d.data(),id:d.id}) as Payment);
  const duplicateReceiptIds=requireDistinctReceipt(priorReceipts,studentId,input,paymentDate,method);
  const saved={...invoice,lessonDate:day,paid,status:complete?'paid':'open',updatedAt:stamp};
  if(old)tx.update(ref,saved);else tx.create(ref,saved);
  if(linked)audit(tx,db,actor,'invoice-lesson-date',studentId,{invoiceId,before:passDay(old!),after:day,withPayment:true,passId:invoice.passId});
  if(remaining!==account.remaining)audit(tx,db,actor,'allocate-pass',studentId,{passId:invoice.passId,day,units:remaining-account.remaining,remaining});
  tx.create(paymentRef,{id:requestId,invoiceId,passId:invoice.passId,studentId,amount:input.amount,method,paymentDate,lessonDate:day,at:stamp,note:text(input.note),actor,...(duplicateReceiptIds.length?{duplicateReceiptIds,duplicateReceiptReason:text(input.duplicateReceiptReason)}:{})});
  tx.update(accountRef,{remaining,...((!old||!old.passId||old.allocationState!=='allocated')&&invoice.allocationState==='allocated'&&(!account.currentPassStart||account.currentPassStart<=day)?{currentPassId:invoice.passId,currentPassStart:day}:{}),openInvoiceId:complete?(account.openInvoiceId===invoiceId?null:account.openInvoiceId):(account.openInvoiceId||invoiceId),updatedAt:stamp});
  audit(tx,db,actor,'payment',studentId,{invoiceId,amount:input.amount,method,paymentDate,complete,creditedUnits:0,source:'monthly',lessonDate:day,duplicateReceiptIds,duplicateReceiptReason:text(input.duplicateReceiptReason)});
 });
}


