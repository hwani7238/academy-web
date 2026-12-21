import {hasCompletedAttendance} from '@/lib/operations/additional-makeups';
import { validAttendanceDay } from '@/lib/attendance-date';
import { calendarPath, withCalendar, type AcademyCalendar } from '@/lib/operations/academy-calendar';
import { dailyExpectedLessons } from '@/lib/operations/daily-roster';
import type { Account, Attendance } from '@/lib/operations/model';
import {after} from 'next/server';
import {reviewChangedOperation} from '@/lib/operations/integrity-review-service';
import { adminAuth, adminDb } from '@/lib/firebase-admin';
import { canViewTeacherAttendance, koreaDay, teacherArrival, type TeacherArrival, type TeacherStudent, type TeacherWaiting } from '@/lib/teacher-attendance';
import { teacherCheckIn, correctTeacherAttendanceTime } from '@/lib/operations/service';
import { HttpError, sameOrigin } from '@/lib/operations/auth';
import { courseLifecycle, enrollmentState } from '@/lib/operations/lifecycle';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'private, no-store', Vary: 'Authorization' };
async function authorize(request: Request) {
  if (!adminAuth || !adminDb) throw new HttpError(503, '서버 연결 설정을 확인해주세요.');
  const token = request.headers.get('authorization')?.match(/^Bearer (.+)$/)?.[1];
  if (!token) throw new HttpError(401, '로그인이 필요합니다.');
  let uid: string;
  try { uid = (await adminAuth.verifyIdToken(token, true)).uid; }
  catch { throw new HttpError(401, '다시 로그인해주세요.'); }
  const profile = (await adminDb.doc(`users/${uid}`).get()).data();
  if (!canViewTeacherAttendance(profile)) throw new HttpError(403, '승인된 피아노·드럼 강사와 관리자만 사용할 수 있습니다.');
  return uid;
}
function failed(error: unknown) {
  return Response.json({ error: error instanceof HttpError ? error.message : '처리하지 못했습니다. 새로고침 후 다시 확인해주세요.' }, { status: error instanceof HttpError ? error.status : 500, headers });
}
export async function GET(request: Request) {
  try {
    await authorize(request); const db = adminDb!, today = koreaDay();
    const params = new URL(request.url).searchParams, roster = params.get('roster') === '1';
    let day = today;
    if (!roster && params.has('day')) { try { day = validAttendanceDay(params.get('day')); } catch { throw new HttpError(400,'조회 날짜를 확인해주세요.'); } }
    const records = await db.collection('opsAttendance').where('day', '==', day)
      .select('studentId','day','source','status','arrivalAt','at','updatedAt','additionalMakeups').get();
    const candidates = day > today ? [] : records.docs.filter(doc => { const row = doc.data(); return ['kiosk','teacher','manual'].includes(row.source) && hasCompletedAttendance(row as Attendance); });
    const ids = [...new Set(candidates.map(doc=>doc.data().studentId).filter((id): id is string=>typeof id==='string' && /^[A-Za-z0-9_-]{1,160}$/.test(id)))];
    const fields = ['name','sourceStudentId','subject','displaySubject','attendanceGroup','active','schedule'];
    const activeAccounts = (await db.collection('opsAccounts').where('active','==',true).select(...fields).get()).docs;
    const activeIds = new Set(activeAccounts.map(d=>d.id));
    const extraIds = ids.filter(id=>!activeIds.has(id));
    const extraAccounts = !roster && extraIds.length ? await db.getAll(...extraIds.map(id=>db.doc(`opsAccounts/${id}`)), {fieldMask:fields}) : [];
    const accounts = [...activeAccounts,...extraAccounts];
    const accountById = new Map(accounts.map(doc=>[doc.id,doc.data()]));
    const ownerIds = [...new Set(accounts.filter(doc=>doc.exists).map(doc=>String(doc.data()?.sourceStudentId || doc.id)))].filter(id=>/^[A-Za-z0-9_-]{1,160}$/.test(id));
    const owners = ownerIds.length ? await db.getAll(...ownerIds.map(id=>db.doc(`students/${id}`)), {fieldMask:['name','instrument','instruments','operationsCourseGroups','lifecycle','courseLifecycles']}) : [];
    const ownerById = new Map(owners.map(doc=>[doc.id,doc.data()]));
    if (roster) {
      const arrived = new Set(candidates.map(doc=>doc.data().studentId));
      const students: TeacherStudent[] = [];
      for (const doc of accounts) {
        const account = doc.data(), owner = ownerById.get(String(account?.sourceStudentId || doc.id));
        if (!account || !owner || enrollmentState(courseLifecycle(owner,doc.id),day) !== 'active') continue;
        const row = teacherArrival(doc.id,{day,source:'teacher',studentId:doc.id,status:'present'},account,owner,day);
        if (row) students.push({id:doc.id,name:row.name,course:row.course,attended:arrived.has(doc.id)});
      }
      students.sort((a,b)=>a.name.localeCompare(b.name,'ko') || a.course.localeCompare(b.course,'ko'));
      return Response.json({day,students},{headers});
    }
    const arrivals = candidates.map(doc=>{const row=doc.data(),account=accountById.get(row.studentId);return teacherArrival(doc.id,row,account,ownerById.get(String(account?.sourceStudentId || row.studentId)),day);})
      .filter((row): row is TeacherArrival=>row!==null).sort((a,b)=>(a.arrivalAt || 'z').localeCompare(b.arrivalAt || 'z') || a.name.localeCompare(b.name,'ko'));
    const arrived = new Set(arrivals.map(r=>r.studentId));
    const calendar = (await db.doc(calendarPath).get()).data() as AcademyCalendar | undefined;
    const expected = dailyExpectedLessons({accounts:activeAccounts.map(d=>withCalendar({...d.data(),id:d.id} as Account,calendar)),students:activeAccounts.map(d=>({id:d.id,lifecycle:courseLifecycle(ownerById.get(String(d.data()?.sourceStudentId||d.id))||{},d.id)})),attendance:records.docs.map(d=>d.data() as Attendance)},day);
    const waiting:TeacherWaiting[] = [];
    for(const lesson of expected){
      if(arrived.has(lesson.studentId))continue;
      const account=accountById.get(lesson.studentId),owner=ownerById.get(String(account?.sourceStudentId||lesson.studentId));
      const student=teacherArrival(lesson.studentId,{day,source:'teacher',studentId:lesson.studentId,status:'present'},account,owner,day);
      if(student)waiting.push({studentId:lesson.studentId,name:student.name,course:student.course,lessonTime:lesson.lessonTime,status:lesson.status});
    }
    waiting.sort((a,b)=>a.name.localeCompare(b.name,'ko'));
    return Response.json({day,checkedAt:new Date().toISOString(),arrivals,waiting},{headers});
  } catch (error) { return failed(error); }
}
export async function POST(request: Request) {
  try {
    sameOrigin(request);
    const uid = await authorize(request), input = await request.json();
    if (input.action === 'checkIn') {
      const result = await teacherCheckIn(input, `teacher:${uid}`);
      after(async()=>{try{await reviewChangedOperation({action:'recordAttendance',studentId:input.studentId},result,`teacher:${uid}`);}catch{console.error('Billing integrity check failed; administrator panel will retry.');}});
      return Response.json({ok:true,duplicate:result.duplicate},{headers});
    }
    if (input.action === 'correctTime') {
      await correctTeacherAttendanceTime(input, `teacher:${uid}`);
      return Response.json({ok:true},{headers});
    }
    throw new HttpError(400,'지원하지 않는 작업입니다.');
  } catch (error) { return failed(error); }
}


