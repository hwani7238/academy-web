import { academyClosed, type AcademyCalendar } from './academy-calendar';
import { validDay, seoulDay } from './model';
import { REGISTRATION_SUBJECTS } from './registration';
import { validLessonTime } from './schedule';

export const TRIAL_STATUS = { booked:'예약', attended:'출석 완료', missed:'미출석', cancelled:'취소' } as const;
export type TrialLesson = {
  id:string; name:string; group:string; phone:string; day:string; time:string; note:string;
  status:keyof typeof TRIAL_STATUS; createdAt:string; updatedAt:string;
};
const field = (value:unknown) => typeof value==='string' ? value.trim() : '';
const normalized = (name:string) => name.normalize('NFC').replace(/\s/g,'').toLowerCase();

export function checkTrialClosure(lessons:TrialLesson[],day:string) {
  if(lessons.some(r=>r.day===day && r.status!=='cancelled'))
    throw Error('시범 레슨이 있는 날짜입니다. 단발 수업 예약에서 일정을 먼저 변경하거나 취소해주세요.');
}

// A trial never creates a student, a pass, a deduction, a bill or a notification.
export function trialChange(input:Record<string,unknown>, previous:TrialLesson|undefined,
                            calendar:AcademyCalendar|undefined, stamp:string, today=seoulDay()):TrialLesson {
  const id=field(input.id), op=input.operation;
  if(!/^[a-zA-Z0-9_-]{1,100}$/.test(id))throw Error('예약 번호를 확인해주세요.');
  if(op==='create' ? !!previous : !previous||previous.id!==id||previous.updatedAt!==input.expectedUpdatedAt)
    throw Error('예약 내역이 바뀌었습니다. 목록에서 다시 확인해주세요.');
  const updatedAt=previous && previous.updatedAt>=stamp ? new Date(Date.parse(previous.updatedAt)+1).toISOString() : stamp;
  if(op==='create'||op==='edit'){
    if(previous&&previous.status!=='booked')throw Error('예약 상태에서만 수정할 수 있습니다.');
    const name=field(input.name),group=field(input.group),day=validDay(input.day);
    const time=field(input.time),note=field(input.note),raw=field(input.phone),phone=raw.replace(/[\s-]/g,'');
    if(!name||name.length>60)throw Error('학생 이름을 확인해주세요.');
    if(!REGISTRATION_SUBJECTS.includes(group))throw Error('과목을 선택해주세요.');
    if(raw&&!/^0\d{8,10}$/.test(phone))throw Error('연락처를 확인해주세요.');
    if(day<today&&day!==previous?.day)throw Error('오늘 또는 이후 날짜로 예약해주세요.');
    if(academyClosed(day,calendar))throw Error('학원 휴원일에는 예약할 수 없습니다.');
    if(time&&!validLessonTime({start:time,end:''}))throw Error('시작 시간은 10:00 이상 22:00 미만으로 입력해주세요.');
    if(note.length>500)throw Error('메모는 500자까지 입력할 수 있습니다.');
    return {id,name,group,phone,day,time,note,status:'booked',createdAt:previous?.createdAt||stamp,updatedAt};
  }
  if(!previous)throw Error('예약을 찾을 수 없습니다.');
  if(op==='reopen'&&previous.status!=='booked'){
    if(academyClosed(previous.day,calendar))throw Error('휴원일에는 예약을 복구할 수 없습니다.');
    return {...previous,status:'booked',updatedAt};
  }
  if(previous.status!=='booked')throw Error('이미 처리된 예약입니다.');
  if(op==='cancel')return {...previous,status:'cancelled',updatedAt};
  if(op!=='attend'&&op!=='miss')throw Error('처리할 상태를 확인해주세요.');
  if(previous.day>today||academyClosed(previous.day,calendar))throw Error('미래 날짜나 휴원일에는 출결을 기록할 수 없습니다.');
  return {...previous,status:op==='attend'?'attended':'missed',updatedAt};
}
export function checkTrialDuplicate(row:TrialLesson, others:TrialLesson[]) {
  if(row.status==='booked'&&others.some(r=>r.id!==row.id&&r.status!=='cancelled'&&r.day===row.day&&
    r.group===row.group&&normalized(r.name)===normalized(row.name)&&(!r.phone||!row.phone||r.phone===row.phone)))
    throw Error('같은 날짜에 같은 이름과 과목의 시범 레슨이 있습니다. 동명이인은 서로 다른 연락처를 입력해주세요.');
}
