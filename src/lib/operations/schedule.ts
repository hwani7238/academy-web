import { seoulDay, validDay, integer, type Attendance } from './model';
import { academyClosed } from './academy-calendar';
export type LessonTime = { start: string; end: string };
export type ScheduleRule = { start: string; weekdays: number[]; unitsByWeekday?: Record<string, number>; times?: Record<string, LessonTime> };
export type SingleLesson = {day:string;units:number;time?:LessonTime;note?:string};
export type LessonSchedule = { singleLessons?: SingleLesson[]; calendar?: import('./academy-calendar').AcademyCalendar; rules: ScheduleRule[]; moves: { from: string; to: string; time?: LessonTime }[]; updatedAt: string };
export const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];
export function ruleOn(schedule: LessonSchedule | undefined, day: string) {
  return schedule?.rules.filter(r => r.start <= day).sort((a,b) => b.start.localeCompare(a.start))[0];
}
export function scheduleLabel(schedule: LessonSchedule | undefined, day: string) {
  const rule = ruleOn(schedule, day);
  return rule ? rule.weekdays.length ? `주 ${rule.weekdays.reduce((sum,n)=>sum+(rule.unitsByWeekday?.[n]||1),0)}회 · ${WEEK_ORDER.filter(n=>rule.weekdays.includes(n)).map(n=>WEEKDAYS[n]+((rule.unitsByWeekday?.[n]||1)>1?` ${rule.unitsByWeekday![n]}회`:"")).join('·')}` : '정규 수업 없음' : '요일 설정';
}
export function scheduleSummary(schedule: LessonSchedule | undefined, today: string) {
  const upcoming = (schedule?.rules || []).filter(r => r.start > today)
    .sort((a, b) => a.start.localeCompare(b.start))
    .map(r => ({ start: r.start, label: scheduleLabel(schedule, r.start) }));
  return { label: ruleOn(schedule, today) ? scheduleLabel(schedule, today) : upcoming.length ? '적용 예정' : '요일 설정', upcoming };
}
export function plannedLesson(schedule: LessonSchedule | undefined, day: string): { origin: string; moved: boolean; single?:boolean } | null {
  if (!schedule || academyClosed(day, schedule.calendar)) return null;
  if(schedule.singleLessons?.some(r=>r.day===day))return {origin:day,moved:false,single:true};
  const moved = schedule.moves.find(m=>m.to===day);
  if (moved) return { origin: moved.from, moved: true };
  if (schedule.moves.some(m=>m.from===day)) return null;
  return ruleOn(schedule, day)?.weekdays.includes(new Date(`${day}T00:00:00Z`).getUTCDay()) ? { origin: day, moved: false } : null;
}
// Effective-dated rules preserve earlier schedules. One-off moves take priority over recurring rules.
export function changeSchedule(old: LessonSchedule | undefined, input: Record<string,unknown>, stamp: string, _today=seoulDay()): LessonSchedule {
  if ((old?.updatedAt || '') !== (input.expectedUpdatedAt || '')) throw Error('수업 일정이 변경됐습니다. 창을 닫고 다시 열어주세요.');
  const start=validDay(input.start);
  let rules=(old?.rules || []).filter(r=>r.start!==start);
  if (input.remove !== true) {
    if (!Array.isArray(input.weekdays) || input.weekdays.length>7 || input.weekdays.some(n=>!Number.isInteger(n)||n<0||n>6)) throw Error('수업 요일을 확인해주세요.');
    const weekdays=WEEK_ORDER.filter(n=>(input.weekdays as number[]).includes(n));
    // Older clients may save weekdays only; retain times for weekdays still selected.
    const source=input.times===undefined ? ruleOn(old,start)?.times || {} : input.times;
    if (!source || typeof source!=='object' || Array.isArray(source)) throw Error('수업 시간을 확인해주세요.');
    const times: Record<string,LessonTime>={};
    for(const day of weekdays){
      const value=(source as Record<string,unknown>)[day];
      if(value===undefined)continue;
      if(!value || typeof value!=='object')throw Error('수업 시간을 확인해주세요.');
      const time=value as LessonTime;
      if(!time.start && !time.end)continue;
      if(!validLessonTime(time))throw Error('수업 시간은 10:00~22:00 사이로, 종료는 시작보다 늦게 입력해주세요.');
      times[day]={start:time.start,end:time.end};
    }
    const unitSource=input.unitsByWeekday===undefined?ruleOn(old,start)?.unitsByWeekday||{}:input.unitsByWeekday;
    if(!unitSource||typeof unitSource!=='object'||Array.isArray(unitSource))throw Error('요일별 수업 횟수를 확인해주세요.');
    const unitsByWeekday:Record<string,number>={};
    for(const d of weekdays){const n=(unitSource as Record<string,unknown>)[d]??1;if(typeof n!=='number'||!Number.isInteger(n)||n<1||n>10)throw Error('하루 수업 횟수는 1~10회로 입력해주세요.');unitsByWeekday[d]=n;}
    rules=[...rules,{start,weekdays,unitsByWeekday,...(Object.keys(times).length?{times}:{})}];
  } else if (!old?.rules.some(r=>r.start===start)) throw Error('변경할 일정이 없습니다.');
  return {...(old?.singleLessons?{singleLessons:old.singleLessons}:{}),rules:rules.sort((a,b)=>a.start.localeCompare(b.start)),moves:old?.moves || [],updatedAt:stamp};
}
export function moveLesson(old: LessonSchedule | undefined, input: Record<string,unknown>, records: Attendance[], stamp: string, today=seoulDay()): LessonSchedule {
  if (!old || old.updatedAt!==input.expectedUpdatedAt) throw Error('수업 일정이 변경됐습니다. 창을 닫고 다시 열어주세요.');
  const from=validDay(input.from),to=validDay(input.to);
  if (from<today || to<today) throw Error('오늘 이후 수업만 옮길 수 있습니다.');
  if (from===to) throw Error('옮길 날짜를 다르게 선택해주세요.');
  if (academyClosed(to, old?.calendar)) throw Error('학원 휴원일에는 수업을 옮길 수 없습니다. 다른 날짜를 선택해주세요.');
  const lesson=plannedLesson(old,from);
  if (!lesson) throw Error('옮길 수업이 없습니다.');
  if (plannedLesson(old,to)) throw Error('그 날짜에는 이미 수업이 예정되어 있습니다. 다른 날짜를 선택해주세요.');
  if (records.some(r=>r.day===from && (r.units>0 || ['present','makeup','makeup_reserved'].includes(r.status||'present')))) throw Error('출석·보강 예약·차감 기록이 있는 수업은 옮길 수 없습니다.');
  if (records.some(r=>r.day===to && r.status!=='cancelled')) throw Error('옮길 날짜에 출결·여행 기록이 있습니다. 다른 날짜를 선택하거나 해당 기록을 먼저 취소해주세요.');
  if(lesson.single)return {...old,singleLessons:old.singleLessons!.map(r=>r.day===from?{...r,day:to}:r).sort((a,b)=>a.day.localeCompare(b.day)),updatedAt:stamp};
  const moves=old.moves.filter(m=>m.from!==lesson.origin);
  const originIsRegular=ruleOn(old,lesson.origin)?.weekdays.includes(new Date(`${lesson.origin}T00:00:00Z`).getUTCDay());
  const time=old.moves.find(m=>m.to===from)?.time;
  if (to!==lesson.origin || !originIsRegular || time) moves.push({from:lesson.origin,to,...(time?{time}:{})});
  return {...old,moves,updatedAt:stamp};
}

export function validLessonTime(time: LessonTime): boolean {
  return typeof time.start==='string' && typeof time.end==='string' &&
     /^([01]\d|2[0-3]):[0-5]\d$/.test(time.start) && time.start>='10:00' && time.start<'22:00' &&
    (!time.end || (/^([01]\d|2[0-3]):[0-5]\d$/.test(time.end) && time.end<='22:00' && time.start<time.end));
}
export function lessonTimeOn(schedule: LessonSchedule | undefined, day: string): LessonTime | undefined {
  const lesson=plannedLesson(schedule,day);
  if(!lesson)return;
  if(lesson.single)return schedule?.singleLessons?.find(r=>r.day===day)?.time;
  const override=schedule?.moves.find(m=>m.to===day)?.time;
  if(override)return override;
  // A one-off date move retains the original lesson's time.
  const weekday=new Date(`${lesson.origin}T00:00:00Z`).getUTCDay();
  return ruleOn(schedule,lesson.origin)?.times?.[weekday];
}

/** The source date owns the count when a lesson is moved. Missing settings mean one lesson. */
export function lessonUnitsOn(schedule:LessonSchedule|undefined,day:string):number {
 const lesson=plannedLesson(schedule,day);if(!lesson)return 1;
 if(lesson.single)return schedule!.singleLessons!.find(r=>r.day===day)!.units;
 const weekday=new Date(`${lesson.origin}T00:00:00Z`).getUTCDay();
 return ruleOn(schedule,lesson.origin)?.unitsByWeekday?.[weekday]||1;
}


/** A one-day booking is a schedule entry, never attendance or a lesson credit. */
export function singleLessonOn(schedule:LessonSchedule|undefined,day:string){
 return schedule?.singleLessons?.find(r=>r.day===day);
}
export function saveSingleLesson(old:LessonSchedule|undefined,input:Record<string,unknown>,records:Attendance[],stamp:string,today=seoulDay()):LessonSchedule{
 if((old?.updatedAt||'')!==(input.expectedUpdatedAt||''))throw Error('수업 일정이 변경됐습니다. 창을 닫고 다시 열어주세요.');
 const day=validDay(input.day),existing=singleLessonOn(old,day);
 if(day<today)throw Error('오늘 이후 날짜에 단발 수업을 예약해주세요.');
 if(records.some(r=>r.day===day&&(r.status!=='cancelled'||r.units>0||r.additionalMakeups?.some(m=>m.status!=='cancelled'))))throw Error('이미 출결·보강 기록이 있는 날짜입니다. 해당 기록을 먼저 확인해주세요.');
 const singleLessons=(old?.singleLessons||[]).filter(r=>r.day!==day);
 if(input.cancel===true){if(!existing)throw Error('취소할 단발 수업 예약이 없습니다.');}
 else{
  if(academyClosed(day,old?.calendar))throw Error('학원 휴원일에는 예약할 수 없습니다. 다른 날짜를 선택해주세요.');
  if(existing||plannedLesson(old,day))throw Error('이미 수업이 예정된 날짜입니다. 기존 수업을 확인해주세요.');
  const units=integer(input.units,1,10,'예약 횟수');
  const time={start:typeof input.startTime==='string'?input.startTime:'',end:typeof input.endTime==='string'?input.endTime:''};
  if((time.start||time.end)&&!validLessonTime(time))throw Error('수업 시간은 10:00~22:00 사이로 입력해주세요.');
  const note=typeof input.note==='string'?input.note.trim().slice(0,500):'';
  singleLessons.push({day,units,...(time.start?{time}:{}),...(note?{note}:{})});
 }
 return {...old,rules:old?.rules||[],moves:old?.moves||[],singleLessons:singleLessons.sort((a,b)=>a.day.localeCompare(b.day)),updatedAt:stamp};
}
