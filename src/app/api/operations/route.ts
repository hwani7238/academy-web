import {reconcileInvoiceContracts} from '@/lib/operations/invoice-contract-service';
import {migrateLessonLedger,saveLedgerSheetSource} from '@/lib/operations/ledger-migration-service';
import {projectLessonLedger} from '@/lib/operations/lesson-ledger';
import { correctLedgerLink } from '@/lib/operations/ledger-correction';
import { reconcileCourseLedger } from '@/lib/operations/course-ledger-service';
import {reviewChangedOperation} from '@/lib/operations/integrity-review-service';
import { reconcileLessonReferences, correctLessonReferences } from '@/lib/operations/lesson-reference-service';
import type { LessonReference } from '@/lib/operations/lesson-reference';
import {billingHorizon} from '@/lib/operations/upcoming-billing';
import {passCycleStarts} from '@/lib/operations/pass-history';
import { courseGroup, type Imported } from '@/lib/operations/course-label';
import { correctedLegacy, type LegacyCorrection } from '@/lib/operations/legacy-correction';
import { calendarPath, type AcademyCalendar } from '@/lib/operations/academy-calendar';
import { attendanceSequence } from '@/lib/operations/attendance-sequence';
import { forecastHistory } from '@/lib/operations/attendance-forecast';
import type { Account, Attendance } from '@/lib/operations/model';
import { courseLifecycle } from '@/lib/operations/lifecycle';
import { importSources } from '@/lib/operations/import-cache';
import { database, manager, sameOrigin, failure } from '@/lib/operations/auth';
import * as service from '@/lib/operations/service';
import { noticeConfigured, processNotices } from '@/lib/operations/notices';
import { seoulDay, validDay, type Snapshot } from '@/lib/operations/model';
import { after } from 'next/server';
import { operationsRevision } from '@/lib/operations/revision';
import { serverTiming } from '@/lib/operations/server-timing';
export const runtime = 'nodejs';
export const maxDuration = 60;
export async function GET(request: Request) {
  try {
    const timing = serverTiming();
    await timing.measure('auth', () => manager(request)); const db = database();
    const day = new URL(request.url).searchParams.get('day') || seoulDay();
    validDay(day);
    const params = new URL(request.url).searchParams;
    // Older clients can still request an unconditional snapshot.
    const calendar = await timing.measure('calendar', () => db.doc(calendarPath).get());
    let revision: string | undefined;
    if (params.get('sync') === '1') {
      revision = await timing.measure('revision', () => operationsRevision(db,calendar.data()?.updatedAt));
      if (params.get('since') === revision) return Response.json({ unchanged: true, revision }, { headers: { 'Cache-Control': 'no-store', 'Server-Timing': timing.header() } });
    }
    const month = day.slice(0, 7); const end = new Date(`${month}-01T00:00:00Z`); end.setUTCMonth(end.getUTCMonth() + 1);
    const forecastEnd=billingHorizon()>end.toISOString().slice(0,10)?billingHorizon():end.toISOString().slice(0,10);
    const recent=seoulDay(new Date(Date.now()-30*86400000));
    const trialFrom=month+'-01'<recent?month+'-01':recent;
    const [students, accounts, attendance, invoices, payments, notices, devices, imports, priorAttendance, cycleInvoices, lessonReferences, legacyCorrections, trialLessons, canonicalLedgers] = await Promise.all([
      timing.measure('students', () => db.collection('students').select('name', 'phone', 'instruments', 'instrument', 'lifecycle', 'courseLifecycles', 'operationsCourseGroups', 'courseUpdatedAt', 'phoneUpdatedAt').get()),
      timing.measure('accounts', () => db.collection('opsAccounts').get()),
      timing.measure('attendance', () => db.collection('opsAttendance').where('day', '>=', `${month}-01`).get()),
      timing.measure('invoices', () => db.collection('opsInvoices').where('status', 'in', ['open', 'paid', 'cancelled']).get()),
      timing.measure('payments', () => db.collection('opsPayments').orderBy('at', 'desc').limit(100).get()),
      timing.measure('notices', () => db.collection('opsNotices').orderBy('createdAt', 'desc').limit(50).get()),
      timing.measure('devices', () => db.collection('opsDevices').get()),
      timing.measure('imports', importSources),
      timing.measure('history', () => db.collection('opsAttendance').where('day', '<', `${month}-01`).select('studentId', 'day', 'units', 'status', 'relatedDay', 'range', 'unpaidCycleStart', 'at', 'passAllocations', 'additionalMakeups', 'additionalOnly').get()),
      timing.measure('cycles', () => db.collection('opsInvoices').where('creditUnits', '==', 0).select('studentId', 'cycleStart', 'status').get()),
      timing.measure('lessonReferences', () => db.collection('opsLessonReferences').get()),
      timing.measure('legacyCorrections', () => db.collection('opsLegacyCorrections').get()),
      timing.measure('trialLessons',()=>db.collection('opsTrialLessons').where('day','>=',trialFrom).get()),
      timing.measure('canonicalLedgers',()=>db.collection('opsCourseLedgers').where('version','==',2).get()),
    ]);
    const studentById = new Map(students.docs.map(d => [d.id, d]));
    const accountById = new Map(accounts.docs.map(d => [d.id, d.data()]));
    const subjectsByStudent = new Map<string, string[]>();
    for (const a of accounts.docs) { const v = a.data(); if (v.sourceStudentId && v.subject) subjectsByStudent.set(v.sourceStudentId, [...(subjectsByStudent.get(v.sourceStudentId) || []), v.subject]); }
    const sourcesByStudent = new Map<string, Imported[]>();
    for (const doc of imports.docs) {
      const source = doc.data();
      sourcesByStudent.set(source.matchedStudentId, [...(sourcesByStudent.get(source.matchedStudentId) || []), source]);
    }
    const legacyCells = new Map<string, { studentId: string; day: string; value: string; color: string } | null>();
    for (const doc of imports.docs) {
      const source = doc.data();
      const person = studentById.get(source.matchedStudentId);
      if (!person || !Array.isArray(source.history)) continue;
      const subjects = service.studentSubjects(person.data());
      const matching = service.resolveImportedSubjects(subjects, source.subject);
      if (matching.length !== 1) continue;
      const studentId = service.enrollmentId(person.id, matching[0]);
      for (const history of source.history) {
        for (const cell of history.cells || []) {
          if (typeof cell.day !== 'string' || cell.day >= end.toISOString().slice(0, 10) || cell.day > (source.attendanceCutoffs?.[cell.day.slice(0, 7)] || source.asOf)) continue;
          const key = `${studentId}_${cell.day}`;
          if (legacyCells.has(key)) { legacyCells.set(key, null); continue; }
          legacyCells.set(key, { studentId, day: cell.day, value: String(cell.value), color: String(cell.color || '') });
        }
      }
    }
    const rows = (snap: FirebaseFirestore.QuerySnapshot) => snap.docs.map(d => ({ ...d.data(), id: d.id }));
    const namedRows = (snap: FirebaseFirestore.QuerySnapshot) => snap.docs.map(d => { const value=d.data(); return {...value,id:d.id,name:accountById.get(value.studentId)?.name||value.name}; });
    const invoiceRows = namedRows(invoices) as Snapshot['invoices'];
    const attendanceRows=(namedRows(attendance) as Attendance[]).map(r=>canonicalLedgers.docs.find(d=>d.id===r.studentId)?.data().seed?.deferredDays?.includes(r.day)?{...r,status:'paused' as const,units:0}:r);
    const correctionsById = new Map(legacyCorrections.docs.map(d => [d.id, d.data() as LegacyCorrection]));
    const allLegacy = [...legacyCells.values()].filter((v): v is NonNullable<typeof v> => Boolean(v)).map(row => correctedLegacy(row, correctionsById.get(`${row.studentId}_${row.day}`)));
    for(const doc of canonicalLedgers.docs){const seed=doc.data().seed;for(const r of seed?.history||[]){if(r.day>=end.toISOString().slice(0,10)||attendanceRows.some(a=>a.studentId===doc.id&&a.day===r.day)||allLegacy.some(a=>a.studentId===doc.id&&a.day===r.day))continue;const value=String(r.sheetSource?.value||'');allLegacy.push(correctedLegacy({studentId:doc.id,day:r.day,value,color:r.sheetSource?.color||'',status:r.status},correctionsById.get(`${doc.id}_${r.day}`)));}}
    for(const doc of canonicalLedgers.docs)for(const day of doc.data().seed?.deferredDays||[]){const r=allLegacy.find(r=>r.studentId===doc.id&&r.day===day);if(r)Object.assign(r,{status:'paused',value:'일시 정지',color:''});}
    const cycleStarts = [...passCycleStarts(accounts.docs.map(d=>({...d.data(),id:d.id}) as Account)), ...cycleInvoices.docs.map(d=>d.data()).filter(v=>v.status!=='cancelled' && typeof v.cycleStart==='string').map(v=>({studentId:String(v.studentId),day:String(v.cycleStart)}))];
    const beforeMonth = `${month}-01`;
    const references = lessonReferences.docs.flatMap(d => (d.data().references || []) as LessonReference[]);
    const referenceRevision = lessonReferences.docs.find(d => d.id === month)?.data().revision || '';
    const canonical=Object.fromEntries(canonicalLedgers.docs.map(d=>[d.id,{seed:d.data().seed,records:[...priorAttendance.docs,...attendance.docs].filter(r=>r.data().studentId===d.id).map(r=>({...r.data(),id:r.id}) as Attendance),invoices:invoiceRows.filter(i=>i.studentId===d.id),today:seoulDay()}]));
    const canonicalAccounts=rows(accounts).map(value=>{const a=value as Account,c=canonical[a.id];if(!c)return a;const p=projectLessonLedger(a,c.seed,c.records,c.invoices,seoulDay());return {...a,remaining:p.currentRemaining,previousMakeups:p.previousMakeups,currentMakeups:p.currentMakeups,upcomingPasses:p.passes.filter(v=>v.id!==p.currentPassId&&v.invoiceId&&v.start>seoulDay()).map(v=>({start:v.start,remaining:v.remaining}))};});
    const priorRows = priorAttendance.docs.map(d => ({...d.data(), id:d.id}) as Attendance);
    const priorSequence = attendanceSequence(canonicalAccounts, priorRows, allLegacy.filter(r=>r.day<beforeMonth), {canonical,positions:{},references:references.filter(r=>r.day<beforeMonth),cycleStarts:cycleStarts.filter(r=>r.day<beforeMonth)});
    const today = seoulDay();
    const history = beforeMonth > today
      ? forecastHistory(canonicalAccounts, priorRows, allLegacy, {canonical, references, cycleStarts}, today, beforeMonth)
      : undefined;
    const sequenceContext = { forecastHistory:history, canonical, references:references.filter(r=>r.day>=beforeMonth && r.day<forecastEnd), referenceRevision, positions: priorSequence.positions, missedLessons: priorSequence.missedLessons, cycleFirstDays: priorSequence.cycleFirstDays, firstLessonTimes: priorSequence.firstLessonTimes, cycleStarts:cycleStarts.filter(r=>r.day>=beforeMonth && r.day<end.toISOString().slice(0,10)) };
    const makeupBookings = [...priorAttendance.docs, ...attendance.docs].flatMap(d => {const r=d.data() as Attendance;return [...(['makeup','makeup_reserved'].includes(r.status||'')&&r.relatedDay?[{studentId:r.studentId,day:r.day,relatedDay:r.relatedDay}]:[]),...(r.additionalMakeups||[]).filter(m=>m.status!=='cancelled').map(m=>({studentId:r.studentId,day:r.day,relatedDay:m.relatedDay,additionalId:m.id}))];});
    const unpaidCycleKeys = [...new Set(priorAttendance.docs.map(d=>d.data()).filter(r=>r.status==='present' && r.unpaidCycleStart).map(r=>`${r.studentId}_${r.unpaidCycleStart}`))];
    return Response.json({ trialLessons:rows(trialLessons), academyCalendar:calendar.data() as AcademyCalendar | undefined, makeupBookings, cancelledInvoiceKeys:invoiceRows.filter(i=>i.status==='cancelled'&&(i.lessonDate||i.cycleStart)).map(i=>`${i.studentId}_${i.lessonDate||i.cycleStart}`), unpaidCycleKeys, ...(revision ? { revision } : {}), day, sequenceContext, legacyAttendance: allLegacy.filter(r=>r.day.startsWith(`${month}-`)), configured: noticeConfigured(), students: students.docs.flatMap<Snapshot['students'][number]>(d => {
      const raw = d.data(); const base = { phoneUpdatedAt:raw.phoneUpdatedAt || '', courseUpdatedAt:raw.courseUpdatedAt || '', name: raw.name || '학생', phone: raw.phone || '', ...(raw.lifecycle ? { lifecycle: raw.lifecycle } : {}) };
      // Preserve existing single-account balances; do not silently duplicate them.
      if (accountById.has(d.id)) { const account = accountById.get(d.id)!; const attendanceGroup = courseGroup({ ...account, name: account.name || base.name }, raw, sourcesByStudent.get(d.id)); return [{ ...base, id: d.id, lifecycle:courseLifecycle(raw,d.id), instruments: service.studentSubjects(raw), ...(attendanceGroup ? { attendanceGroup } : {}) }]; }
      const subjects = service.studentSubjects(raw);
      if (!subjects.length) return [{ ...base, id: d.id, lifecycle:courseLifecycle(raw,d.id), instruments: [] }];
      const known = (subjectsByStudent.get(d.id) || []);
      return [...new Set([...subjects, ...known])].map(subject => { const id = service.enrollmentId(d.id, subject); const overrideGroup=raw.operationsCourseGroups?.[subject]; const display = overrideGroup ? (overrideGroup.includes('피아노')?'피아노':overrideGroup) : accountById.get(id)?.displaySubject || subject; const attendanceGroup = courseGroup({ ...accountById.get(id), subject, name: base.name }, raw, sourcesByStudent.get(d.id)); return { ...base, id, lifecycle:courseLifecycle(raw,id), sourceStudentId: d.id, subject, ...(attendanceGroup ? { attendanceGroup } : {}), name: `${base.name} · ${display}`, instruments: [display] }; });
    }), accounts: canonicalAccounts, attendance: attendanceRows.filter(r=>String(r.day).startsWith(`${month}-`)), forecastAttendance: attendanceRows.filter(r=>!String(r.day).startsWith(`${month}-`)), invoices: invoiceRows.filter(i=>i.status==='open'), settledInvoices: invoiceRows.filter(i=>i.status==='paid'), payments: rows(payments), notices: notices.docs.map(d => { const n = d.data(); return { id: d.id, studentId: n.studentId, name: n.name, kind: n.kind, status: n.status, createdAt: n.createdAt, requestId: n.requestId || '', error: n.error || '' }; }), devices: devices.docs.map(d => { const v = d.data(); return { id: d.id, name: v.name, active: v.active && v.expiresAt > Date.now(), createdAt: v.createdAt }; }) }, { headers: { 'Cache-Control': 'no-store', 'Server-Timing': timing.header() } });
  } catch (error) { return failure(error); }
}
export async function POST(request: Request) {
  try {
    sameOrigin(request); const actor = await manager(request); const input = await request.json();
    if(input.action==='previewAttendancePair')return Response.json(await service.correctAttendancePair(input,actor));
    if(input.action==='saveTrialLesson')return Response.json(await service.saveTrialLesson(input,actor));
    const apply=async()=>{
    switch (input.action) {
      case 'setAcademyClosure': return Response.json({ok:true, ...await service.setAcademyClosure(input,actor)});
      case 'reconcileInvoiceContracts': return Response.json(await reconcileInvoiceContracts(input,actor));
      case 'saveLedgerSheetSource': return Response.json(await saveLedgerSheetSource(input,actor));
      case 'migrateLessonLedger': return Response.json(await migrateLessonLedger(input,actor));
      case 'correctLedgerLink': return Response.json(await correctLedgerLink(input,actor));
      case 'reconcileCourseLedger': return Response.json(await reconcileCourseLedger(input,actor));
      case 'correctLessonReferences': return Response.json(await correctLessonReferences(input,actor));
      case 'reconcileLessonReferences': {
        const url = new URL(request.url); url.search = '';
        url.searchParams.set('day', String(input.month) + '-01');
        const snapshot = await GET(new Request(url, { headers: request.headers }));
        if (!snapshot.ok) return snapshot;
        const data = await snapshot.json() as Snapshot;
        return Response.json(await reconcileLessonReferences(input, actor, data.students));
      }
      case 'correctLegacyAttendance': return Response.json(await service.correctLegacyAttendance(input,actor));
      case 'deleteEnrollment': case 'restoreEnrollment': return Response.json({ok:true,changes:await service.deleteEnrollment(input,actor)});
      case 'prepareUpcomingInvoice': return Response.json({ok:true,invoice:await service.prepareUpcomingInvoice(input,actor)});
      case 'saveNextPass': await service.saveNextPass(input,actor); return Response.json({ok:true});
      case 'savePassHistory': await service.savePassHistory(input,actor); return Response.json({ok:true});
      case 'saveSingleLesson': case 'saveSchedule': case 'moveLesson': case 'placeTimetableLesson': case 'placeRegularTimetableLesson': return Response.json({ok:true,changes:await service.saveSchedule(input,actor)});
      case 'saveStudentInfo': await service.saveStudentInfo(input,actor); return Response.json({ok:true});
      case 'updateStudentPhone': return Response.json({ok:true,changes:await service.updateStudentPhone(input,actor)});
      case 'renameStudent': await service.renameStudent(input,actor); return Response.json({ok:true});
      case 'correctAttendanceTime': return Response.json({ok:true,changes:await service.correctAttendanceTime(input,actor)});
      case 'changeLifecycle': return Response.json({ok:true,changes:await service.changeLifecycle(input, actor)});
      case 'registerStudent': return Response.json(await service.registerStudent(input, actor));
      case 'linkInvoiceLesson': return Response.json({ok:true,changes:await service.linkInvoiceLesson(input,actor)});
      case 'correctRemaining': return Response.json({ok:true,changes:await service.correctRemaining(input,actor)});
      case 'manageCourse': await service.manageCourse(input,actor); return Response.json({ok:true});
      case 'configure': return Response.json({ok:true,changes:await service.configure(input, actor)});
      case 'correctAttendancePair': return Response.json({ok:true,...await service.correctAttendancePair(input,actor)});
      case 'recordAttendanceRange': return Response.json({ok:true,changes:await service.recordAttendanceRange(input,actor)});
      case 'saveAdditionalMakeups': await service.saveAdditionalMakeups(input,actor); return Response.json({ok:true});
      case 'recordAttendance': {
        const changes=await service.recordAttendance(input, actor);
        after(async()=>{try{await processNotices();}catch{console.error('Notification worker failed');}});
        return Response.json({ok:true,changes});
      }
      case 'adjust': await service.adjust(input, actor); break;
      case 'currentCycleInvoice': return Response.json({ok:true,changes:await service.createCurrentCycleInvoice(input,actor)});
      case 'invoice': await service.createInvoice(input.studentId, actor); break;
      case 'editInvoice': await service.editInvoice(input, actor); return Response.json({ok:true});
      case 'monthlyPayment': await service.monthlyPayment(input,actor); return Response.json({ok:true});
      case 'payment': await service.payment(input, actor); break;
      case 'cancelPayment': await service.cancelPayment(input,actor); return Response.json({ok:true});
      case 'repairHistoricalPass': await service.repairHistoricalPass(input,actor); return Response.json({ok:true});
      case 'sendInvoice': case 'cancelInvoice': case 'confirmInvoice': await service.invoiceAction(input, actor); break;
      case 'pair': return Response.json(await service.issuePair(actor));
      case 'revoke': await service.revoke(input.deviceId); break;
      case 'releaseBlocked': await service.releaseBlocked(actor); break;
      case 'process': return Response.json(await processNotices());
      default: throw new Error('지원하지 않는 작업입니다.');
    }
    after(async () => { try { await processNotices(); } catch { console.error('Notification worker failed; pending records retained.'); } });
    return Response.json({ ok: true });
    };
    const response=await apply();
    if(response.ok){const payload=await response.clone().json();after(async()=>{try{await reviewChangedOperation(input,payload,actor);}catch{console.error('Changed course integrity review failed; saved warning retained.');}});}
    return response;
  } catch (error) { return failure(error); }
}

