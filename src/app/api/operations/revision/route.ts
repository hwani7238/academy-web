import { database, manager, failure } from '@/lib/operations/auth';

import { calendarPath } from '@/lib/operations/academy-calendar';
import { operationsRevision } from '@/lib/operations/revision';

export const runtime = 'nodejs';
export async function GET(request: Request) {
  try {
    await manager(request);
    const db = database();
    const revision = await operationsRevision(db,(await db.doc(calendarPath).get()).data()?.updatedAt);
    return Response.json({ revision }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return failure(error); }
}
