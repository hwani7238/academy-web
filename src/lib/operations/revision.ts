import { hash } from './auth';
import {seoulDay} from './model';

// Read before the snapshot so changes made during loading are seen by the next poll.
// A schedule edit does not create an attendance record; include it independently.
export async function operationsRevision(db: FirebaseFirestore.Firestore, calendarStamp = '') {
  const snapshots = await Promise.all([
    db.collection('opsInvoices').orderBy('updatedAt','desc').limit(1).select('updatedAt').get(),
    db.collection('opsAccounts').orderBy('updatedAt','desc').limit(1).select('updatedAt').get(),
    db.collection('opsLessonReferences').orderBy('updatedAt', 'desc').limit(1).select('updatedAt').get(),
    db.collection('opsAttendance').orderBy('updatedAt', 'desc').limit(1).select('updatedAt').get(),
    db.collection('opsAccounts').orderBy('schedule.updatedAt', 'desc').limit(1).select('schedule.updatedAt').get(),
    db.collection('opsTrialLessons').orderBy('updatedAt', 'desc').limit(1).select('updatedAt').get(),
    db.collection('opsLegacyCorrections').orderBy('updatedAt', 'desc').limit(1).select('updatedAt').get(),
  ]);
  return hash(JSON.stringify([seoulDay(),calendarStamp,...snapshots.map(snap => snap.docs.map(d => [d.id, d.data(), d.updateTime]))]));
}
