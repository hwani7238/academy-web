import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { adminAuth, adminDb } from "@/lib/firebase-admin";
import { FeedbackError, feedbackStaff, feedbackViewed } from "@/lib/feedback/policy";
import { checkDelivery, sendFeedback, type Delivery } from "@/lib/feedback/notification";

export const preferredRegion = "icn1";
export const maxDuration = 60;

function identifyLog(input: Record<string, unknown>) {
    if (typeof input.studentId === "string" && typeof input.logId === "string") {
        return { studentId: input.studentId, logId: input.logId, legacy: false };
    }
    // An already-open teacher page sends the report link instead of the two IDs.
    const params = input.templateParameter as {link?: string} | undefined;
    const match = params?.link?.match(/^[^/]+\/report\/([^/]+)\/([^/?]+)\?t=([^&]+)$/);
    if (input.templateId !== "FEEDBACK_LOG_V2" || !match) throw new FeedbackError("피드백을 확인해 주세요.");
    return { studentId: match[1], logId: match[2], legacy: true, token: match[3] };
}

function reply(state: Delivery["state"]) {
    const success = state === "delivered" || state === "accepted";
    return Response.json({ success, state }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
    const db = adminDb;
    if (!adminAuth || !db || !process.env.NHN_APP_KEY || !process.env.NHN_SECRET_KEY || !process.env.NHN_SENDER_KEY) {
        return Response.json({ error: "발송 설정을 확인해 주세요." }, { status: 503 });
    }
    const bearer = request.headers.get("authorization")?.match(/^Bearer (.+)$/)?.[1];
    if (!bearer) return Response.json({ error: "로그인이 필요합니다." }, { status: 401 });
    const actor = await adminAuth.verifyIdToken(bearer, true).catch(() => null);
    if (!actor) return Response.json({ error: "다시 로그인해 주세요." }, { status: 401 });
    try {
        const input = await request.json();
        const { studentId, logId, legacy, token } = identifyLog(input);
        if (![studentId, logId].every(id => id && !id.includes("/") && id.length <= 160)) {
            throw new FeedbackError("피드백 주소를 확인해 주세요.");
        }
        const studentRef = db.doc(`students/${studentId}`);
        const ref = studentRef.collection("logs").doc(logId);
        const attempt = randomUUID().replaceAll("-", "");
        const job = await db.runTransaction(async tx => {
            const [user, student, snapshot] = await tx.getAll(db.doc(`users/${actor.uid}`), studentRef, ref);
            const profile = user.data(), log = snapshot.data();
            if (!feedbackStaff({uid: actor.uid, role: profile?.role, status: profile?.status}) ||
                (profile?.role === "teacher" && log?.authorId !== actor.uid)) {
                throw new FeedbackError("발송 권한이 없습니다.", 403);
            }
            if (!student.exists || !log?.reportToken || (legacy && token !== log.reportToken)) {
                throw new FeedbackError("피드백을 찾을 수 없습니다.", 404);
            }
            const prior: Delivery | undefined = log.notification;
            if (prior?.state === "accepted" || prior?.state === "delivered") return { existing: prior };
            const initial = prior?.state === "queued" || (!prior && legacy);
            const retry = prior?.state === "failed" && input.action === "retry" && input.attempt === prior.attempt;
            if (input.action === "check" || feedbackViewed(log) || (!initial && !retry)) {
                throw new FeedbackError("학습 기록에서 발송 상태를 확인해 주세요.", 409);
            }
            const phone = String(student.get("phone") || "").replace(/[\s-]/g, "");
            const name = student.get("name");
            if (!/^01[016789]\d{7,8}$/.test(phone) || !name) {
                throw new FeedbackError("학생 이름과 보호자 번호를 확인해 주세요.");
            }
            tx.update(ref, { notification: { state: "sending", attempt } });
            const link = `wheemusic.com/report/${studentId}/${logId}?t=${encodeURIComponent(log.reportToken)}`;
            return { phone, name, link };
        });
        let delivery: Delivery;
        if (job.existing) {
            delivery = job.existing;
        } else {
            delivery = await sendFeedback(job.phone, job.name, job.link, attempt);
            await ref.update({notification: delivery});
            if (delivery.state === "accepted") await delay(1000);
        }
        if (delivery.state === "accepted") {
            const checked = await checkDelivery(delivery);
            if (checked.state !== "accepted") {
                await db.runTransaction(async tx => {
                    const current = (await tx.get(ref)).data()?.notification;
                    if (current?.state === "accepted" && current.attempt === checked.attempt) {
                        tx.update(ref, { notification: checked });
                    }
                });
            }
            delivery = checked;
        }
        return reply(delivery.state);
    } catch (error) {
        if (error instanceof FeedbackError) return Response.json({ error: error.message }, { status: error.status });
        console.error("Feedback notification processing failed");
        return Response.json({ error: "학습 기록에서 발송 상태를 확인해 주세요." }, { status: 500 });
    }
}
