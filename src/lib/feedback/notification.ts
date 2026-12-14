import { setTimeout as delay } from "node:timers/promises";

export type Delivery = {
    state: "queued" | "disabled" | "sending" | "accepted" | "delivered" | "failed" | "unknown";
    attempt?: string;
    requestId?: string;
    recipientSeq?: number;
};

const connectionFailures = new Set(["UND_ERR_CONNECT_TIMEOUT", "ECONNREFUSED", "EAI_AGAIN", "ENETUNREACH"]);

function endpoint() {
    return `https://kakaotalk-bizmessage.api.nhncloudservice.com/alimtalk/v2.3/appkeys/${process.env.NHN_APP_KEY}/messages`;
}

export async function sendFeedback(phone: string, name: string, link: string, attempt: string): Promise<Delivery> {
    const body = JSON.stringify({
        senderKey: process.env.NHN_SENDER_KEY,
        templateCode: "FEEDBACK_LOG_V2",
        recipientList: [{ recipientNo: phone, templateParameter: { student_name: name, link } }],
    });
    // Reuse one NHN idempotency key across retries. Only retry connection failures
    // where no request body could have reached the provider.
    for (const wait of [0, 500, 1500]) {
        if (wait) await delay(wait);
        let response: Response;
        try {
            response = await fetch(endpoint(), {
                method: "POST", body, redirect: "error", cache: "no-store",
                headers: {
                    "Content-Type": "application/json;charset=UTF-8",
                    "X-Secret-Key": process.env.NHN_SECRET_KEY!,
                    "X-NC-API-IDEMPOTENCY-KEY": attempt,
                },
                signal: AbortSignal.timeout(13000),
            });
        } catch (error) {
            const code = (error as { cause?: {code?: string} })?.cause?.code;
            if (!code || !connectionFailures.has(code)) return { state: "unknown", attempt };
            console.warn("Feedback AlimTalk connection failed", code);
            continue;
        }
        const data = await response.json().catch(() => null);
        const result = data?.message?.sendResults?.[0];
        if (response.status >= 500 || !data?.header) return { state: "unknown", attempt };
        if (data.header.isSuccessful === false || (result?.resultCode != null && result.resultCode !== 0)) {
            return { state: "failed", attempt };
        }
        if (!response.ok || !data.header.isSuccessful || result?.resultCode !== 0 ||
            !data.message.requestId || !Number.isInteger(result.recipientSeq)) {
            return { state: "unknown", attempt };
        }
        return { state: "accepted", attempt, requestId: data.message.requestId, recipientSeq: result.recipientSeq };
    }
    return { state: "failed", attempt };
}

export async function checkDelivery(delivery: Delivery): Promise<Delivery> {
    if (delivery.state !== "accepted" || !delivery.requestId || !Number.isInteger(delivery.recipientSeq)) return delivery;
    const path = `/${encodeURIComponent(delivery.requestId)}/${delivery.recipientSeq}`;
    try {
        const response = await fetch(endpoint() + path, {
            headers: { "X-Secret-Key": process.env.NHN_SECRET_KEY! },
            cache: "no-store", redirect: "error", signal: AbortSignal.timeout(4000),
        });
        if (!response.ok) return delivery;
        const data = await response.json();
        const message = data.message;
        if (!data.header?.isSuccessful || !message) return delivery;
        if (message.messageStatus === "COMPLETED" && String(message.resultCode) === "1000") {
            return { ...delivery, state: "delivered" };
        }
        if (["FAILED", "CANCEL"].includes(message.messageStatus) &&
            !["RSC02", "RSC03", "RSC04"].includes(message.resendStatus)) {
            return { ...delivery, state: "failed" };
        }
    } catch {
        // A failed status lookup must never cause another send.
    }
    return delivery;
}
